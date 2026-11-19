# 题材二波看板 - 本地服务
# 用法: 双击 启动看板.cmd，或 powershell -NoProfile -ExecutionPolicy Bypass -File refresh_server.ps1
# 打开 http://127.0.0.1:8765/ 即可使用看板上的「刷新数据」按钮重新取数
param([int]$Port = 8765, [switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$scriptDir   = Split-Path -Parent $MyInvocation.MyCommand.Path
$root        = $scriptDir
$indexName   = '题材二波看板.html'
$fetchScript = Join-Path $scriptDir 'fetch_theme_second_wave.ps1'
$logFile     = Join-Path $scriptDir 'data\refresh.log'
$latestPath  = Join-Path $scriptDir 'data\latest.json'

$script:proc       = $null
$script:startTime  = $null
$script:lastResult = ''
$script:lastError  = ''

function Get-ProgressText {
  if (-not (Test-Path $logFile)) { return '取数中' }
  try {
    $lines = Get-Content $logFile -Encoding UTF8 -Tail 60
  } catch { return '取数中' }
  $hit = $lines | Where-Object { $_ -match '已取 (\d+) / (\d+)' } | Select-Object -Last 1
  if ($hit -and $hit -match '已取 (\d+) / (\d+)') { return "已取 $($Matches[1])/$($Matches[2])" }
  return '取数中'
}

function Test-ProcRunning {
  if (-not $script:proc) { return $false }
  try { $script:proc.Refresh() } catch { return $false }
  return (-not $script:proc.HasExited)
}

# 子进程结束后判断结果（只在第一次判定时写）
function Test-FinishedResult {
  if ($script:lastResult -ne '') { return }
  $since = $script:startTime.ToString('yyyy-MM-dd HH:mm:ss')
  $recent = @()
  if (Test-Path $logFile) {
    try { $recent = @(Get-Content $logFile -Encoding UTF8 | Where-Object { $_ -ge $since }) } catch { }
  }
  if (($recent | Where-Object { $_ -like '*看板已生成*' }).Count -gt 0) {
    $script:lastResult = 'ok'
  } else {
    $script:lastResult = 'error'
    $hit = $recent | Where-Object { $_ -match '失败|错误|异常|Exception|跳过所有' } | Select-Object -Last 1
    if ($hit) { $script:lastError = ($hit -replace '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\s+', '') }
    else { $script:lastError = '脚本异常退出，详见 data\refresh.log' }
  }
}

function Get-StatusObject {
  $running = Test-ProcRunning
  if ($script:proc -and -not $running) { Test-FinishedResult }
  $meta = $null
  if (Test-Path $latestPath) {
    try {
      $obj = [System.IO.File]::ReadAllText($latestPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
      $meta = @{ tradeDate = $obj.meta.tradeDate; generatedAt = $obj.meta.generatedAt; total = $obj.stats.total }
    } catch { }
  }
  $progress = ''
  $elapsed = $null
  if ($running) {
    $progress = Get-ProgressText
    if ($script:startTime) { $elapsed = [int]((Get-Date) - $script:startTime).TotalSeconds }
  }
  return @{
    running    = $running
    started    = $false
    progress   = $progress
    elapsed    = $elapsed
    lastResult = $script:lastResult
    error      = $script:lastError
    meta       = $meta
  }
}

function Start-RefreshJob {
  if (Test-ProcRunning) { return $false }
  $script:startTime  = Get-Date
  $script:lastResult = ''
  $script:lastError  = ''
  $script:proc = Start-Process -FilePath 'powershell.exe' `
    -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$fetchScript`"") `
    -WindowStyle Hidden -PassThru
  return $true
}

# ───────────── HTTP ─────────────
function Send-Bytes {
  param($Stream, [string]$Status, [string]$ContentType, [byte[]]$Body)
  $head = "HTTP/1.1 $Status`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`n" +
          "Cache-Control: no-store`r`nAccess-Control-Allow-Origin: *`r`n" +
          "Access-Control-Allow-Methods: GET, POST, OPTIONS`r`nAccess-Control-Allow-Headers: Content-Type`r`n" +
          "Connection: close`r`n`r`n"
  $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
  $Stream.Write($hb, 0, $hb.Length)
  if ($Body.Length -gt 0) { $Stream.Write($Body, 0, $Body.Length) }
  $Stream.Flush()
}

function Send-Text {
  param($Stream, [string]$Status, [string]$ContentType, [string]$Text)
  Send-Bytes -Stream $Stream -Status $Status -ContentType $ContentType -Body ([System.Text.Encoding]::UTF8.GetBytes($Text))
}

function Send-Json {
  param($Stream, [string]$Status, $Object)
  Send-Text -Stream $Stream -Status $Status -ContentType 'application/json; charset=utf-8' -Text ($Object | ConvertTo-Json -Depth 6 -Compress)
}

function Get-ContentType([string]$Path) {
  switch ([System.IO.Path]::GetExtension($Path).ToLower()) {
    '.html' { 'text/html; charset=utf-8' }
    '.htm'  { 'text/html; charset=utf-8' }
    '.json' { 'application/json; charset=utf-8' }
    '.css'  { 'text/css; charset=utf-8' }
    '.js'   { 'application/javascript; charset=utf-8' }
    '.png'  { 'image/png' }
    '.jpg'  { 'image/jpeg' }
    '.svg'  { 'image/svg+xml' }
    '.ico'  { 'image/x-icon' }
    default { 'application/octet-stream' }
  }
}

function Send-File {
  param($Stream, [string]$RelPath)
  if ([string]::IsNullOrWhiteSpace($RelPath) -or $RelPath -eq '/') { $RelPath = '/' + $indexName }
  $rel = $RelPath.TrimStart('/')
  $full = [System.IO.Path]::GetFullPath((Join-Path $root $rel))
  if (-not $full.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
    Send-Text -Stream $Stream -Status '403 Forbidden' -ContentType 'text/plain; charset=utf-8' -Text 'Forbidden'
    return
  }
  if (-not (Test-Path $full) -or (Get-Item $full).PSIsContainer) {
    Send-Text -Stream $Stream -Status '404 Not Found' -ContentType 'text/plain; charset=utf-8' -Text 'Not Found'
    return
  }
  Send-Bytes -Stream $Stream -Status '200 OK' -ContentType (Get-ContentType $full) -Body ([System.IO.File]::ReadAllBytes($full))
}

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
try { $listener.Start() }
catch {
  Write-Host "端口 $Port 已被占用（可能看板服务已在运行）：$($_.Exception.Message)" -ForegroundColor Yellow
  Write-Host "直接访问 http://127.0.0.1:$Port/$indexName"
  exit 1
}

$url = "http://127.0.0.1:$Port/$indexName"
Write-Host ''
Write-Host "题材二波看板服务已启动：$url" -ForegroundColor Green
Write-Host "按 Ctrl+C 停止服务" -ForegroundColor DarkGray
Write-Host ''
if (-not $NoBrowser) { Start-Process $url }

while ($true) {
  $client = $null
  try {
    $client = $listener.AcceptTcpClient()
    $client.ReceiveTimeout = 5000
    $client.SendTimeout = 30000
    $stream = $client.GetStream()

    $buf = New-Object byte[] 8192
    $sb = New-Object System.Text.StringBuilder
    while ($true) {
      $n = $stream.Read($buf, 0, $buf.Length)
      if ($n -le 0) { break }
      [void]$sb.Append([System.Text.Encoding]::UTF8.GetString($buf, 0, $n))
      if ($sb.ToString().Contains("`r`n`r`n")) { break }
      if ($sb.Length -gt 32768) { break }
    }
    $reqText = $sb.ToString()
    if ([string]::IsNullOrWhiteSpace($reqText)) { continue }
    $firstLine = ($reqText -split "`r`n")[0]
    $parts = $firstLine -split ' '
    $method = $parts[0]
    $rawPath = if ($parts.Count -ge 2) { $parts[1] } else { '/' }
    $path = [System.Uri]::UnescapeDataString(($rawPath -split '\?')[0])

    if ($method -eq 'OPTIONS') {
      Send-Text -Stream $stream -Status '204 No Content' -ContentType 'text/plain' -Text ''
      continue
    }
    if ($path -eq '/api/status') {
      Send-Json -Stream $stream -Status '200 OK' -Object (Get-StatusObject)
      continue
    }
    if ($path -eq '/api/refresh') {
      if ($method -ne 'POST') {
        Send-Json -Stream $stream -Status '405 Method Not Allowed' -Object @{ ok = $false; error = 'POST only' }
        continue
      }
      $started = Start-RefreshJob
      $obj = @{ ok = $true; started = $started; running = (Test-ProcRunning) }
      Send-Json -Stream $stream -Status '200 OK' -Object $obj
      continue
    }
    if ($path -eq '/api/ping') {
      Send-Json -Stream $stream -Status '200 OK' -Object @{ ok = $true }
      continue
    }
    Send-File -Stream $stream -RelPath $path
  } catch {
    # 单个请求出错不影响服务
  } finally {
    if ($client) { try { $client.Close() } catch { } }
  }
}
