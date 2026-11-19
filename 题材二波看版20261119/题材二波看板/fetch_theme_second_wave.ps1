# 题材二波形态看板 - 取数与计算脚本
# 数据源: Wind MCP (index_data)，指标口径见 SKILL.md
# 用法: powershell -ExecutionPolicy Bypass -File fetch_theme_second_wave.ps1
param(
  [int]$Window = 25,
  [int]$Limit = 0,
  [switch]$NoHtml,
  [switch]$HtmlOnly
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$dataDir   = Join-Path $scriptDir 'data'
$histDir   = Join-Path $dataDir 'history'
$template  = Join-Path $scriptDir 'template.html'
$logFile   = Join-Path $dataDir 'refresh.log'
New-Item -ItemType Directory -Force -Path $histDir | Out-Null

$UTF8 = New-Object System.Text.UTF8Encoding($false)
function Write-Log([string]$msg) {
  $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $msg
  Add-Content -Path $logFile -Value $line -Encoding UTF8
  # 用 Write-Host 输出，避免日志混入函数返回值（管道）
  Write-Host $line
}

# ───────────── 配置 ─────────────
$BenchmarkName = '万得全A'
$BenchmarkCode = '881001.WI'
# 固定概念指数池：来自 narrative-radar 的热门概念指数新闻热度表（名称 + 代码）
$UniversePath = Join-Path $dataDir 'universe.json'
if (-not (Test-Path $UniversePath)) { throw "缺少概念指数池文件：$UniversePath" }
# 阈值（SKILL.md 固化值）
$ShrinkThreshold     = 0.40
$ObserveShrink       = 0.60
$ResilienceFloor     = -0.05
$ObserveResilience   = -0.15
$IgnitionRatio       = 0.60
$IgnitionReturn      = 2.0

# 仅重渲染看板：直接用现有 latest.json 生成 HTML，不重新取数
if ($HtmlOnly) {
  if (-not (Test-Path $template)) { throw "缺少模板文件 $template" }
  $latestPath = Join-Path $dataDir 'latest.json'
  if (-not (Test-Path $latestPath)) { throw "缺少数据文件 $latestPath" }
  $json = [System.IO.File]::ReadAllText($latestPath, [System.Text.Encoding]::UTF8)
  $tpl = [System.IO.File]::ReadAllText($template, [System.Text.Encoding]::UTF8)
  $outPath = Join-Path $scriptDir '题材二波看板.html'
  [System.IO.File]::WriteAllText($outPath, $tpl.Replace('__DASHBOARD_DATA__', $json), $UTF8)
  Write-Log "看板已按现有 latest.json 重新生成 $outPath"
  Write-Output 'DONE'
  return
}

# ───────────── Wind MCP 调用 ─────────────
function Get-WindKeys {
  $keys = @()
  $globalCfg = Join-Path $env:USERPROFILE '.wind-aifinmarket\config'
  if (Test-Path $globalCfg) {
    foreach ($l in (Get-Content $globalCfg -Encoding UTF8)) {
      if ($l -match '^\s*WIND_API_KEY(_LFJ|_HF|_ZZY|_XX|_YYH)?\s*=\s*(\S+)') {
        $keys += $Matches[2].Trim()
      }
    }
  }
  foreach ($n in @('WIND_API_KEY_LFJ','WIND_API_KEY','WIND_API_KEY_HF')) {
    $v = [Environment]::GetEnvironmentVariable($n)
    if ($v) { $keys += $v }
  }
  return ($keys | Select-Object -Unique)
}

$Global:WindKeys = Get-WindKeys
if (-not $Global:WindKeys -or $Global:WindKeys.Count -eq 0) { throw '未找到 Wind API Key（~/.wind-aifinmarket/config 或环境变量）' }

function Invoke-WindMcp {
  param([string]$Server, [string]$Tool, [hashtable]$Arguments, [int]$Retry = 2)
  $body = @{ jsonrpc = '2.0'; id = 1; method = 'tools/call'; params = @{ name = $Tool; arguments = $Arguments } } | ConvertTo-Json -Depth 10 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
  $lastErr = $null
  for ($attempt = 0; $attempt -le $Retry; $attempt++) {
    $key = $Global:WindKeys[($script:callSeq++ % $Global:WindKeys.Count)]
    try {
      $req = [System.Net.HttpWebRequest]::Create("https://mcp.wind.com.cn/$Server/mcp/")
      $req.Method = 'POST'; $req.Timeout = 120000; $req.ReadWriteTimeout = 120000
      $req.ContentType = 'application/json'; $req.Accept = 'application/json, text/event-stream'
      $req.ContentLength = $bytes.Length
      $req.Headers.Add('Authorization', "Bearer $key")
      $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
      $resp = $req.GetResponse()
      $ms = New-Object System.IO.MemoryStream
      $resp.GetResponseStream().CopyTo($ms)
      $text = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())
      $resp.Close()
      $line = ($text -split "`n" | Where-Object { $_ -like 'data: *' } | Select-Object -Last 1)
      if (-not $line) { throw '响应中没有 data 行' }
      $payload = $line.Substring(6) | ConvertFrom-Json
      if ($payload.error) { throw $payload.error.message }
      if ($payload.result.isError) { throw ($payload.result.content[0].text) }
      $innerText = [string]$payload.result.content[0].text
      try { $inner = $innerText | ConvertFrom-Json }
      catch { throw "工具返回非 JSON：$($innerText.Substring(0, [math]::Min(80, $innerText.Length)))" }
      if ($inner.error) { throw $inner.error.message }
      return $inner
    } catch {
      $lastErr = $_.Exception.Message
      Start-Sleep -Milliseconds (500 * ($attempt + 1))
    }
  }
  throw "Wind 调用失败 [$Server/$Tool]: $lastErr"
}

function Get-Rows($inner) {
  $rows = @()
  if ($inner.data -and $inner.data.rows) { foreach ($r in $inner.data.rows) { $rows += ,$r } }
  elseif ($inner.data -and $inner.data.data) { foreach ($blk in $inner.data.data) { foreach ($r in $blk.rows) { $rows += ,$r } } }
  return $rows
}

# 把第一行按列名映射为哈希表，避免字段顺序变化导致取值错位
function Get-Snap($inner) {
  $h = @{}
  $cols = @($inner.data.columns | ForEach-Object { [string]$_.name })
  $row = @(@($inner.data.rows)[0])
  for ($i = 0; $i -lt $cols.Count -and $i -lt $row.Count; $i++) { $h[$cols[$i]] = $row[$i] }
  return $h
}

$script:callSeq = 0

# 拉取日线并按日期合并多次返回：数据源对最近交易日偶发缺日（同一请求时有时无）
function Get-KlineRows {
  param([string]$Code, [int]$Attempts = 3, [string[]]$RequireDates)
  $map = @{}
  for ($a = 0; $a -lt $Attempts; $a++) {
    $k = Invoke-WindMcp -Server 'vserver_index_data' -Tool 'get_index_kline' -Arguments @{
      windcode = $Code; begin_date = $beginDate; end_date = $endDate
    }
    foreach ($r in (Get-Rows $k)) { $map[([datetime]$r[0]).ToString('yyyy-MM-dd')] = $r }
    $missing = 0
    if ($RequireDates) { foreach ($d in $RequireDates) { if (-not $map.ContainsKey($d)) { $missing++ } } }
    if ($missing -eq 0) { break }
    if ($a -lt $Attempts - 1) { Start-Sleep -Milliseconds 1200 }
  }
  # 逐行输出并禁止展开，避免行数组被拆成标量
  foreach ($d in @($map.Keys | Sort-Object)) { Write-Output -NoEnumerate $map[$d] }
}

# ───────────── 取数 ─────────────
$today = Get-Date
$beginDate = $today.AddDays(-75).ToString('yyyyMMdd')
$endDate = $today.ToString('yyyyMMdd')

Write-Log "开始取数：窗口 N=$Window，区间 $beginDate ~ $endDate"

# 基准
$benchSnap = Invoke-WindMcp -Server 'vserver_index_data' -Tool 'get_index_price_indicators' -Arguments @{
  windcode = $BenchmarkName; indexes = '中文简称,涨跌幅,成交额,换手率,上涨家数,下跌家数'
}
$benchMap = Get-Snap $benchSnap
$benchChg = [double]$benchMap['涨跌幅']; $benchAmt = [double]$benchMap['成交额']
$benchTurn = if ($benchMap['换手率']) { [double]$benchMap['换手率'] } else { $null }
$benchUp = if ($benchMap['上涨家数']) { [int]$benchMap['上涨家数'] } else { $null }
$benchDown = if ($benchMap['下跌家数']) { [int]$benchMap['下跌家数'] } else { $null }

$benchRows = Get-KlineRows -Code $BenchmarkCode -Attempts 3
$benchSeries = @()
foreach ($r in $benchRows) {
  $benchSeries += [pscustomobject]@{ d = ([datetime]$r[0]).ToString('yyyy-MM-dd'); close = [double]$r[2]; amt = [double]$r[5] / 1e8 }
}
if ($benchSeries.Count -lt $Window + 2) { throw "基准指数交易日不足：$($benchSeries.Count)" }
$tradeDate = $benchSeries[$benchSeries.Count - 1].d
# 窗口起点按日历锚定（约 25 个交易日），避免日线缺日时按行数取点导致起点漂移
$winStartDate = ([datetime]$tradeDate).AddDays(-35).ToString('yyyy-MM-dd')
$benchWin = @($benchSeries | Where-Object { $_.d -gt $winStartDate })
$benchMax = ($benchWin | Measure-Object -Property amt -Maximum).Maximum
$benchPeak = ($benchWin | Sort-Object amt -Descending | Select-Object -First 1)
$benchBase = $benchSeries[0]
foreach ($row in $benchSeries) { if ($row.d -le $winStartDate) { $benchBase = $row } }
$retMkt = $benchSeries[$benchSeries.Count - 1].close / $benchBase.close - 1
$benchShrink = $benchAmt / 1e8 / $benchMax

Write-Log "基准 $BenchmarkName $tradeDate 涨跌幅 $benchChg% 成交额 $([math]::Round($benchAmt/1e8,1))亿 缩量比 $([math]::Round($benchShrink,3))"

# ── 第一段：读取固定概念指数池，逐个取日线 ──
# 先赋值再加 @()：PS5.1 的 ConvertFrom-Json 直接接在 @() 里会把整个数组当单元素
$universeJson = Get-Content $UniversePath -Raw -Encoding UTF8 | ConvertFrom-Json
$universe = @($universeJson)
if ($Limit -gt 0) { $universe = @($universe | Select-Object -First $Limit) }
if ($universe.Count -eq 0) { throw '概念指数池为空' }
Write-Log "概念池：$($universe.Count) 个指数待计算"

$rawList = @()
$skipped = @()
$step = 0
foreach ($u in $universe) {
  $step++
  try {
    $name = $u.name; $code = $u.code
    $rows = Get-KlineRows -Code $code -Attempts 1
    if ($rows.Count -lt 11) { throw "交易日不足 $($rows.Count)" }
    $map = @{}
    foreach ($r in $rows) {
      $map[([datetime]$r[0]).ToString('yyyy-MM-dd')] = [pscustomobject]@{
        c = [math]::Round([double]$r[2], 2)
        amt = [math]::Round([double]$r[5] / 1e8, 2)
        turn = if ($r[7]) { [math]::Round([double]$r[7], 2) } else { $null }
      }
    }
    $rawList += [pscustomobject]@{
      name = $name; code = $code
      chgToday = $null; amtToday = $null
      turn = $null; mainNet = $null; mainNet5 = $null
      map = $map
    }
  } catch {
    $skipped += "$($u.name)($($u.code)): $($_.Exception.Message)"
    Write-Log "跳过 $($u.name)：$($_.Exception.Message)"
  }
  if ($step % 25 -eq 0) { Write-Log "  已取 $step / $($universe.Count) 个指数" }
}

# ── 统一交易日历：数据源对最近交易日偶发缺日，取基准与全部指数的日期并集，缺日按前一日补 ──
$calSet = @{}
foreach ($b in $benchSeries) { $calSet[$b.d] = $true }
foreach ($x in $rawList) { foreach ($d in $x.map.Keys) { $calSet[$d] = $true } }
$calendar = @($calSet.Keys | Sort-Object | Where-Object { $_ -le $tradeDate })

# ── 第二段：逐指数计算 ──
$indices = @()
foreach ($x in $rawList) {
  try {
    $name = $x.name; $code = $x.code
    $chgToday = $x.chgToday; $amtToday = $x.amtToday
    $turn = $x.turn; $mainNet = $x.mainNet; $mainNet5 = $x.mainNet5

    $series = @()
    $lastC = $null; $lastAmt = $null; $lastTurn = $null
    foreach ($d in $calendar) {
      if ($x.map.ContainsKey($d)) {
        $bar = $x.map[$d]
        $lastC = $bar.c; $lastAmt = $bar.amt; $lastTurn = $bar.turn
        $series += [pscustomobject]@{ d = $d; c = $bar.c; amt = $bar.amt; turn = $bar.turn; chg = 0; filled = $false }
      } elseif ($null -ne $lastAmt) {
        $series += [pscustomobject]@{ d = $d; c = $lastC; amt = $lastAmt; turn = $lastTurn; chg = 0; filled = $true }
      }
    }
    if ($series.Count -lt 11) { throw "对齐后交易日不足 $($series.Count)" }

    # 最新交易日以快照为准：日线对最近交易日偶发缺日，收盘价相减会变成两日累计涨幅
    try {
      $snap = Invoke-WindMcp -Server 'vserver_index_data' -Tool 'get_index_price_indicators' -Arguments @{
        windcode = $code; indexes = '涨跌幅,成交额,换手率,当日主力净流入额,近5日主力净流入额'
      }
      $h = Get-Snap $snap
      if ($null -ne $h['涨跌幅']) { $chgToday = [double]$h['涨跌幅'] }
      if ($null -ne $h['成交额'] -and [double]$h['成交额'] -gt 0) { $amtToday = [math]::Round([double]$h['成交额'] / 1e8, 2) }
      if ($null -ne $h['换手率']) { $turn = [double]$h['换手率'] }
      if ($null -ne $h['当日主力净流入额']) { $mainNet = [math]::Round([double]$h['当日主力净流入额'] / 1e8, 2) }
      if ($null -ne $h['近5日主力净流入额']) { $mainNet5 = [math]::Round([double]$h['近5日主力净流入额'] / 1e8, 2) }
    } catch { Write-Log "  $name 快照取数失败：$($_.Exception.Message)" }

    # 当日日线缺失时用快照还原收盘价与成交额
    $lastBar = $series[$series.Count - 1]
    if ($lastBar.filled -and $lastBar.d -eq $tradeDate) {
      if ($null -ne $chgToday) {
        $prevClose = if ($series.Count -ge 2) { $series[$series.Count - 2].c } else { $lastBar.c }
        $lastBar.c = [math]::Round($prevClose * (1 + $chgToday / 100), 2)
        if ($lastBar.c -le 0) { $lastBar.c = $prevClose }
      }
      if ($null -ne $amtToday -and $amtToday -gt 0) { $lastBar.amt = [math]::Round($amtToday, 2) }
      $lastBar.filled = $false
    }

    for ($i = 1; $i -lt $series.Count; $i++) {
      if ($series[$i].filled -or $series[$i - 1].c -le 0) { $series[$i].chg = 0 }
      else { $series[$i].chg = [math]::Round(($series[$i].c / $series[$i - 1].c - 1) * 100, 2) }
    }
    if ($null -ne $chgToday) { $series[$series.Count - 1].chg = [math]::Round($chgToday, 2) }
    # 换手率直接取日线末根
    if ($null -eq $turn) { $turn = $series[$series.Count - 1].turn }

    $fillN = @($series | Where-Object { $_.filled }).Count
    if ($fillN -gt 0) {
      $fillDates = ($series | Where-Object { $_.filled } | ForEach-Object { $_.d.Substring(5) }) -join ','
      Write-Log "  $name 日线缺 $fillDates，按前一日量价补"
    }

    # 窗口按日期锚定：只取 winStartDate 之后的交易日，缺日不会让起点前移
    $win = @($series | Where-Object { $_.d -gt $winStartDate })
    if ($win.Count -lt 5) {
      $skipped += "$name($code): 锚定窗口内交易日不足 $($win.Count)"
      Write-Log "跳过 $name：锚定窗口内交易日不足"
      continue
    }
    $baseRow = $series[0]
    foreach ($row in $series) { if ($row.d -le $winStartDate) { $baseRow = $row } }

    $amtMax = ($win | Measure-Object -Property amt -Maximum).Maximum
    $peak = $win | Sort-Object amt -Descending | Select-Object -First 1
    $peakIdx = [array]::IndexOf(@($win | ForEach-Object { $_.d }), $peak.d)
    $amtNow = $series[$series.Count - 1].amt
    if ($amtMax -le 0) { throw '窗口峰值成交额为 0' }

    # 缩量质量 = 水位(5日均/峰值) + 趋势(5日均/前5日均) + 连续性(地量+连缩天数)
    $n = $series.Count
    $last5 = $series[($n - 5)..($n - 1)]
    $prev5 = $series[($n - 10)..($n - 6)]
    $amtAvg5 = ($last5 | Measure-Object -Property amt -Average).Average
    $amtPrev5 = ($prev5 | Measure-Object -Property amt -Average).Average
    $water = $amtAvg5 / $amtMax
    $trend = if ($amtPrev5 -gt 0) { $amtAvg5 / $amtPrev5 } else { 1 }
    $low10 = (($series[($n - 10)..($n - 1)] | Measure-Object -Property amt -Minimum).Minimum) / $amtMax
    $streak = 0
    for ($si = $n - 1; $si -gt 0 -and $streak -lt 10; $si--) {
      if ($series[$si].amt -lt $series[$si - 1].amt) { $streak++ } else { break }
    }
    $launch2 = (($series[$n - 2].amt + $series[$n - 1].amt) / 2) / $amtMax

    $closeNow = $series[$n - 1].c
    $closeBase = $baseRow.c
    $retCum = $closeNow / $closeBase - 1
    $resil = (1 + $retCum) / (1 + $retMkt) - 1
    $ignition = $amtNow / $amtMax
    # 当日涨跌幅以快照为准（个别指数日线偶尔缺交易日，按序列相减会变成两日累计）
    $retToday = if ($null -ne $chgToday) { $chgToday } else { $series[$n - 1].chg }
    $drawdown = $closeNow / $peak.c - 1
    $maxDayDrop = ($win | Measure-Object -Property chg -Minimum).Minimum / 100

    $sWater  = [math]::Max(0, [math]::Min(100, (0.70 - $water) / 0.45 * 100))
    $sTrend  = [math]::Max(0, [math]::Min(100, (1.00 - $trend) / 0.30 * 100))
    $sLow    = [math]::Max(0, [math]::Min(100, (0.50 - $low10) / 0.30 * 100))
    $sStreak = [math]::Max(0, [math]::Min(100, $streak / 5 * 100))
    $sCont   = 0.5 * $sLow + 0.5 * $sStreak
    $sShrinkQ = 0.40 * $sWater + 0.35 * $sTrend + 0.25 * $sCont

    $sResil = [math]::Max(0, [math]::Min(100, ($resil + 0.15) / 0.25 * 100))
    $sIgn = [math]::Max(0, [math]::Min(100, ($ignition - 0.30) / 0.40 * 100))
    if ($retToday -ge $IgnitionReturn) { $sIgn = [math]::Min(100, $sIgn + 10) }
    $score = 0.40 * $sShrinkQ + 0.35 * $sResil + 0.25 * $sIgn

    # 分档（按顺序命中即止）；启动需 2 日量能确认
    $peakRecent = ($win.Count - 1 - $peakIdx) -lt 2
    $band = ''
    $note = ''
    $dryUp = ($water -le $ShrinkThreshold -and $trend -le 0.90) -or $sShrinkQ -ge 65
    if ($ignition -ge $IgnitionRatio -and $retToday -ge $IgnitionReturn) {
      if ($launch2 -ge 0.55) { $band = '已启动' }
      else { $band = '观察'; $note += '当日放量但近2日均量未确认，按单日假突破观察；' }
    }
    elseif ($dryUp -and $resil -ge $ResilienceFloor -and -not $peakRecent) { $band = '待确认' }
    elseif (($sShrinkQ -ge 50 -or $water -le $ObserveShrink) -and $resil -ge $ObserveResilience) { $band = '观察' }
    elseif (($launch2 -ge $ObserveShrink -and $retToday -lt 0) -or $resil -lt $ObserveResilience) { $band = '退潮' }
    else { $band = '观察' }

    if ($peakRecent) { $note += '峰值落在窗口末端2个交易日内，属顶部放量阶段；' }
    if ($maxDayDrop -lt -0.05) { $note += ('窗口内最大单日跌幅 ' + [math]::Round($maxDayDrop*100,1) + '%；') }
    if ($dryUp -and $resil -lt $ResilienceFloor -and $resil -ge $ObserveResilience) {
      $note += "缩量到位但抗跌 $([math]::Round($resil*100,1))% 未达 -5% 门槛；"
    }
    if ($band -eq '待确认' -and $null -ne $mainNet -and $mainNet -lt 0) {
      $band = '观察'; $note += '缩量到位但主力净流出，降档观察；'
    }
    if ($streak -ge 4) { $note += "量能已连续 $streak 个交易日递减；" }

    $launchAmt = [math]::Round($amtMax * $IgnitionRatio, 1)

    $indices += [pscustomobject]@{
      name = $name; code = $code; band = $band
      score = [math]::Round($score, 1)
      chg = [math]::Round($retToday, 2)
      amt = [math]::Round($amtNow, 1)
      amtAvg5 = [math]::Round($amtAvg5, 1)
      amtMax = [math]::Round($amtMax, 1)
      peakDate = $peak.d
      peakClose = $peak.c
      shrink = [math]::Round($water, 3)
      trend = [math]::Round($trend, 3)
      low10 = [math]::Round($low10, 3)
      streak = $streak
      shrinkScore = [math]::Round($sShrinkQ, 1)
      water = [math]::Round($water, 3)
      resilience = [math]::Round($resil * 100, 2)
      ignition = [math]::Round($ignition, 3)
      launch2 = [math]::Round($launch2, 3)
      retCum = [math]::Round($retCum * 100, 2)
      retMkt = [math]::Round($retMkt * 100, 2)
      drawdown = [math]::Round($drawdown * 100, 2)
      maxDayDrop = [math]::Round($maxDayDrop * 100, 2)
      mainNet = if ($null -ne $mainNet) { [math]::Round($mainNet, 2) } else { $null }
      mainNet5 = if ($null -ne $mainNet5) { [math]::Round($mainNet5, 2) } else { $null }
      turn = if ($null -ne $turn) { [math]::Round($turn, 2) } else { $null }
      close = $closeNow
      sShrink = [math]::Round($sShrinkQ, 1)
      sWater = [math]::Round($sWater, 1)
      sTrend = [math]::Round($sTrend, 1)
      sCont = [math]::Round($sCont, 1)
      sResil = [math]::Round($sResil, 1)
      sIgn = [math]::Round($sIgn, 1)
      launchAmt = $launchAmt
      note = $note.TrimEnd('；')
      series = @($win | ForEach-Object { [pscustomobject]@{ d = $_.d; chg = $_.chg; amt = $_.amt } })
    }
    Write-Log ("{0,-12} {1,-12} 质量{2,4} 水位{3,4:P0} 趋势{4,5:P0} 抗跌{5,7}% 放量{6,5:P0} 分{7,5}" -f $name, $code, [math]::Round($sShrinkQ,0), $water, $trend, [math]::Round($resil*100,2), $ignition, [math]::Round($score,1))
  } catch {
    $skipped += "$name($code): $($_.Exception.Message)"
    Write-Log "跳过 $name：$($_.Exception.Message)"
  }
}

if ($indices.Count -eq 0) { throw '所有指数取数失败，未生成看板' }

# 去重：不同名称可能解析到同一 Wind 代码
$seen = @{}
$indices = @($indices | Where-Object { if ($seen.ContainsKey($_.code)) { $false } else { $seen[$_.code] = $true; $true } })

$indices = @($indices | Sort-Object -Property @{Expression='score';Descending=$true})

$stats = @{
  total   = $indices.Count
  started = @($indices | Where-Object { $_.band -eq '已启动' }).Count
  watch   = @($indices | Where-Object { $_.band -eq '待确认' }).Count
  observe = @($indices | Where-Object { $_.band -eq '观察' }).Count
  fade    = @($indices | Where-Object { $_.band -eq '退潮' }).Count
  avgScore = [math]::Round((($indices | Measure-Object -Property score -Average).Average), 1)
}

$marketNote = ''
if ($benchShrink -le 0.40) { $marketNote = '基准成交额同步缩至峰值40%以下，当前缩量含系统性因素，板块缩量独立性需降权。' }

$payload = @{
  meta = @{
    generatedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    tradeDate = $tradeDate
    source = 'Wind 万得金融数据服务'
    window = $Window
    universe = $universe.Count
    benchmark = @{
      name = $BenchmarkName; code = $BenchmarkCode
      chg = $benchChg; amt = [math]::Round($benchAmt / 1e8, 1)
      shrink = [math]::Round($benchShrink, 3)
      peakAmt = [math]::Round($benchMax, 1); peakDate = $benchPeak.d
      turn = $benchTurn; up = $benchUp; down = $benchDown
      retWindow = [math]::Round($retMkt * 100, 2)
    }
    thresholds = @{
      shrink = $ShrinkThreshold; observeShrink = $ObserveShrink
      resilience = $ResilienceFloor * 100; observeResilience = $ObserveResilience * 100
      ignition = $IgnitionRatio; ignitionReturn = $IgnitionReturn
    }
    marketNote = $marketNote
    skipped = $skipped
  }
  stats = $stats
  indices = $indices
}

$json = $payload | ConvertTo-Json -Depth 12
$latestPath = Join-Path $dataDir 'latest.json'
[System.IO.File]::WriteAllText($latestPath, $json, $UTF8)
[System.IO.File]::WriteAllText((Join-Path $histDir ($tradeDate.Replace('-','') + '.json')), $json, $UTF8)
Write-Log "数据已写入 $latestPath（$($indices.Count) 个指数）"

if (-not $NoHtml) {
  if (-not (Test-Path $template)) { throw "缺少模板文件 $template" }
  $tpl = [System.IO.File]::ReadAllText($template, [System.Text.Encoding]::UTF8)
  $html = $tpl.Replace('__DASHBOARD_DATA__', $json)
  $outPath = Join-Path $scriptDir '题材二波看板.html'
  [System.IO.File]::WriteAllText($outPath, $html, $UTF8)
  Write-Log "看板已生成 $outPath"
}

Write-Output 'DONE'
