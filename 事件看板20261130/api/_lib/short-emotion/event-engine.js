// 事件看板 · 计算层
//
// 职责：
//   1. 日历事件 —— 按日期窗口判断进程轴位置（时间驱动，不依赖行情）。
//   2. 产业链事件 —— 按题材指数行情 + 新闻热度判断进程轴位置。
//   3. 估值 —— 题材成分股 PE 中位数 + 成分股 PE 分位中位数（指数本身无 PE 字段）。
//   4. 高相关因素 —— 题材指数涨跌幅、成交额变化、产业链环节变量读数。
//
// 不落库；落库由 scripts/events/build.mjs 负责。
import { windCall, tables, objects, localDate } from "./engine.js";
import { PHASES, EVENT_TYPES, ALL_EVENTS, findEvent, VAR_DIRECTIONS, VAR_STATUS } from "./event-config.js";
import { scanThemeNews, scanThemes, discoverCandidates } from "./event-news.js";
import { readRegistry } from "./event-registry.js";

// 新闻自动发现的候选题材：不在已登记事件里，但有热度时作为「候选事件」提示
const DISCOVERY_KEYWORDS = [
  "人形机器人", "商业航天", "低空经济", "创新药", "稳定币",
  "光模块", "储能", "半导体设备", "稀土", "脑机接口", "量子计算", "数据要素"
];

// 限流（RATE_LIMITED）可退避重试；额度耗尽 / 鉴权失效不可重试，继续调用只会浪费时间且必然失败
const FATAL_QUOTA = /额度已用完|配额|quota|余额不足|未授权|unauthorized|invalid.*token/i;
const RATE_LIMITED = /RATE_LIMITED|QPS|请求频率|请求过于频繁|请求暂时受限|too.*frequent|too\s*many\s*requests/i;

const waitFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const toNumber = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
const isoDay = (date) => localDate(date).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");

// 限流在套餐档位上偶发，统一做指数退避（限流按出口 IP 计数，换 Key 无效）
async function windCallRetry(serverType, toolName, params, attempts = 3) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await windCall(serverType, toolName, params);
    } catch (error) {
      lastError = error;
      if (FATAL_QUOTA.test(String(error?.message))) throw error;
      if (!RATE_LIMITED.test(String(error?.message))) throw error;
      await waitFor(attempt * 2000);
    }
  }
  throw lastError;
}

// ── 估值：题材成分股 PE 分位 ───────────────────────────────────────────
// 探测结论（20261130）：
//   - get_index_technicals / get_stock_fundamentals 忽略 windcode，返回全市场前 100 行，不可用。
//   - get_financial_data（analytics_data）支持「多代码 + 历史时序」，一次可拿多只股票的每月 PE。
// 口径：取题材成分股中「总市值最大的前 30 只」，每只取近 2 年每月 PE，
// 计算「每只股票当前 PE 在其自身历史中的分位」，再取成分股分位中位数。
//
// 注意：search_stocks 返回的成分股是按股票代码升序（000409→688xxx），不是按市值，
// 直接截取前 30 只会系统性漏掉 300/600 开头的龙头股。因此必须先按总市值排序再截取。
const estimateCache = new Map();
const ESTIMATE_TTL_MS = 10 * 60_000;
const VALUATION_SAMPLE = 30;
const MARKET_CAP_BATCH = 100; // get_financial_data 单次 100 行硬上限

const median = (list) => {
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return Math.round((sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100;
};

// 按总市值降序排序成分股，返回前 limit 只
async function rankByMarketCap(codes, end, limit) {
  const caps = new Map();
  for (let i = 0; i < codes.length; i += MARKET_CAP_BATCH) {
    const batch = codes.slice(i, i + MARKET_CAP_BATCH);
    try {
      const payload = await windCallRetry("analytics_data", "get_financial_data", {
        question: `${batch.join("、")}${end}总市值`
      });
      for (const row of tables(payload).flatMap(objects)) {
        const code = row["Wind代码"];
        // 市值列名形如「2026年11月30日总市值」
        const capKey = Object.keys(row).find((key) => /总市值$/.test(key));
        const cap = capKey ? toNumber(row[capKey]) : null;
        if (code && cap != null) caps.set(code, cap);
      }
    } catch (error) {
      // 市值取不到时退化为原顺序，不阻断估值；额度耗尽则直接放弃后续批次
      if (FATAL_QUOTA.test(String(error?.message))) break;
    }
  }
  if (!caps.size) return codes.slice(0, limit);
  return [...codes]
    .sort((a, b) => (caps.get(b) ?? -1) - (caps.get(a) ?? -1))
    .slice(0, limit);
}

export async function fetchThemeValuation(indexCode, { day } = {}) {
  const cached = estimateCache.get(indexCode);
  if (cached && Date.now() - cached.at < ESTIMATE_TTL_MS) return cached.value;

  // 1) 成分股名单。名单是估值的唯一必需输入，取不到就返回不可用，交由 buildEvent 记入 errors。
  const memberPayload = await windCallRetry("stock_data", "search_stocks", {
    question: `${indexCode}成分股名单`
  });
  const members = tables(memberPayload).flatMap(objects);
  const codes = [...new Set(members.map((row) => row["指数成份代码"]).filter(Boolean))];
  if (!codes.length) return { ok: false, reason: "成分股名单为空", indexCode, level: valuationLevel(null) };

  // 2) 按总市值降序取前 30 只（龙头优先，避免代码顺序偏差）
  //    市值排序是「优化」，不是必需：额度紧张或接口失败时退化为原顺序，不能让估值整体失败。
  const end = day || localDate();
  const sample = await rankByMarketCap(codes, end, VALUATION_SAMPLE).catch(() => codes.slice(0, VALUATION_SAMPLE));

  // 3) 逐只取历史 PE 时序。
  //    实测：多代码合并查询会被 Wind 100 行硬上限截断，且每行只返回一个 PE 值（不是完整序列），
  //    无法还原单只股票的时序，因此必须逐只查询（单只 24 行，远低于上限）。
  const twoYearsAgo = isoDay(Date.now() - 730 * 86_400_000).replace(/-/g, "");
  const percentiles = [];
  const latestPes = [];
  const failed = [];
  let quotaExhausted = false;

  for (const code of sample) {
    try {
      const payload = await windCallRetry("analytics_data", "get_financial_data", {
        question: `${code}${twoYearsAgo}至${end}每月的最后一个交易日市盈率PE`
      });
      const rows = tables(payload).flatMap(objects);
      // 列名形如「2024年12月到2026年11月每月的最后一个交易日市盈率PE」，
      // 同时存在「...市盈率PE时间」列，必须排除后者，否则会取到日期字符串。
      const peKey = rows.length
        ? Object.keys(rows[0]).find((key) => /市盈率PE$/.test(key) && !/时间$/.test(key))
        : null;
      if (!peKey) { failed.push(code); continue; }
      // 返回按时间倒序，首个为最新值
      const series = rows.map((row) => toNumber(row[peKey])).filter((pe) => pe != null);
      const latest = series[0];
      const positives = series.filter((pe) => pe > 0);
      if (latest == null || latest <= 0 || positives.length < 6) { failed.push(code); continue; }
      latestPes.push(latest);
      const below = positives.filter((pe) => pe <= latest).length;
      percentiles.push((below / positives.length) * 100);
    } catch (error) {
      failed.push(code);
      // 额度耗尽后继续逐只重试没有意义，直接停止并保留已算出的部分
      if (FATAL_QUOTA.test(String(error?.message))) { quotaExhausted = true; break; }
    }
  }

  const pePercentile = median(percentiles);
  const value = {
    ok: pePercentile != null,
    indexCode,
    peMedian: median(latestPes),
    pePercentile,
    members: codes.length,
    sampled: sample.length,
    validStocks: percentiles.length,
    failed: failed.length,
    level: valuationLevel(pePercentile),
    method: "市值前30成分股，各自当前PE在其近2年PE序列中的分位（中位数）",
    asOf: day || localDate(),
    // 额度耗尽导致样本不足时，不写缓存，下次构建重新尝试
    partial: quotaExhausted || undefined
  };
  if (!quotaExhausted) estimateCache.set(indexCode, { at: Date.now(), value });
  return value;
}

// 分位 → 档位：口径为「成分股当前 PE 在其自身近 2 年 PE 序列中的分位中位数」
export function valuationLevel(pct) {
  if (pct == null) return { key: "unknown", label: "数据不足" };
  if (pct < 25) return { key: "cheap", label: "低估" };
  if (pct < 60) return { key: "fair", label: "合理" };
  if (pct < 85) return { key: "rich", label: "偏高" };
  return { key: "bubble", label: "泡沫" };
}

// ── 题材行情：指数近 60 日 K 线，算阶段强度指标 ────────────────────────
export async function fetchThemeQuote(indexCode, { day } = {}) {
  const end = day || localDate();  const begin = isoDay(Date.parse(`${end.slice(0, 4)}-${end.slice(4, 6)}-${end.slice(6, 8)}`) - 140 * 86_400_000)
    .replace(/-/g, "");
  try {
    const payload = await windCallRetry("index_data", "get_index_kline", {
      windcode: indexCode, begin_date: begin, end_date: end, question: "日K线收盘价成交量"
    });
    const rows = tables(payload).flatMap(objects);
    if (!rows.length) return { ok: false, reason: "K线为空", indexCode };
    const closes = rows.map((row) => toNumber(row.MATCH)).filter((v) => v != null);
    const volumes = rows.map((row) => toNumber(row.VOLUME)).filter((v) => v != null);
    if (closes.length < 2) return { ok: false, reason: "K线不足", indexCode };
    const last = closes.at(-1);
    const prev = closes.at(-2);
    const ma20 = closes.slice(-20).reduce((s, v) => s + v, 0) / Math.min(20, closes.length);
    const ma60 = closes.slice(-60).reduce((s, v) => s + v, 0) / Math.min(60, closes.length);
    const high60 = Math.max(...closes.slice(-60));
    const vol5 = volumes.slice(-5).reduce((s, v) => s + v, 0) / Math.max(1, volumes.slice(-5).length);
    const vol20 = volumes.slice(-20).reduce((s, v) => s + v, 0) / Math.max(1, volumes.slice(-20).length);
    return {
      ok: true,
      indexCode,
      last,
      changePct: prev ? Math.round((last / prev - 1) * 10000) / 100 : null,
      change5d: closes.length >= 6 ? Math.round((last / closes.at(-6) - 1) * 10000) / 100 : null,
      change20d: closes.length >= 21 ? Math.round((last / closes.at(-21) - 1) * 10000) / 100 : null,
      ma20: Math.round(ma20 * 100) / 100,
      ma60: Math.round(ma60 * 100) / 100,
      aboveMa20: last > ma20,
      aboveMa60: last > ma60,
      // 距 60 日高点回撤，负值
      drawdown: Math.round((last / high60 - 1) * 10000) / 100,
      volRatio: vol20 ? Math.round((vol5 / vol20) * 100) / 100 : null,
      bars: closes.length
    };
  } catch (error) {
    return { ok: false, reason: String(error?.message || error), indexCode };
  }
}

// ── 进程轴判定 ────────────────────────────────────────────────────────
// 日历事件：纯时间驱动。窗口内 = 落地，窗口前 = 预期，窗口后短期 = 发酵，长期 = 兑现。
export function calendarPhase(event, today) {
  const start = event.startDate;
  const end = event.endDate || event.startDate;
  if (today < start) {
    const daysToStart = dayDiff(start, today);
    if (daysToStart <= (event.windowDays || 30)) return { phase: "expect", daysToStart };
    return { phase: "expect", daysToStart, dormant: true };
  }
  if (today <= end) return { phase: "land", daysToStart: 0 };
  const daysAfter = dayDiff(today, end);
  if (daysAfter <= 20) return { phase: "spread", daysAfter };
  return { phase: "verify", daysAfter };
}

// 产业链事件：行情 + 时间共同驱动。
// 逻辑（按优先级）：
//   深度回撤        → 兑现/证伪
//   站上双均线+放量  → 发酵扩散（主升）
//   站上双均线      → 催化落地
//   跌破60日但短期反弹且放量 → 发酵扩散（超跌反弹阶段的扩散）
//   跌破60日但短期反弹       → 预期形成（反弹初期）
//   跌破60日且无反弹         → 预期形成（酝酿）
export function chainPhase(event, quote, today) {
  const sinceStart = dayDiff(today, event.startDate);
  if (!quote?.ok) {
    // 行情缺失时退回纯时间：事件刚开始 = 预期，超过 30 天 = 发酵
    return { phase: sinceStart <= 30 ? "expect" : "spread", reason: "行情缺失，按时间推断" };
  }
  const { drawdown, aboveMa20, aboveMa60, change5d, volRatio } = quote;
  if (drawdown != null && drawdown < -25) {
    return { phase: "verify", reason: `距60日高点回撤${drawdown}%，趋势走弱` };
  }
  // 短期反弹力度：5日涨幅
  const rebounding = change5d != null && change5d > 3;
  const heavyVolume = volRatio != null && volRatio >= 1.1;

  if (aboveMa20 && aboveMa60 && heavyVolume) {
    return { phase: "spread", reason: `站上20/60日均线且放量(${volRatio}倍)，资金扩散` };
  }
  if (aboveMa20 && aboveMa60) {
    return { phase: "land", reason: "站上20/60日均线，趋势确认" };
  }
  if (!aboveMa60 && rebounding && heavyVolume) {
    return { phase: "spread", reason: `5日${change5d > 0 ? "+" : ""}${change5d}%超跌反弹且放量，资金进场` };
  }
  if (!aboveMa60 && rebounding) {
    return { phase: "expect", reason: `5日${change5d > 0 ? "+" : ""}${change5d}%反弹初期，趋势尚未确认` };
  }
  if (aboveMa20 && !aboveMa60) {
    return { phase: "expect", reason: "短期企稳但未站上60日均线，仍处酝酿" };
  }
  return { phase: "expect", reason: "跌破60日均线且无量能配合，处于酝酿期" };
}

// 阶段置信度：日历事件时间越确定置信度越高；链事件由行情信号强度决定
export function phaseConfidence(phaseInfo, event) {
  if (event.type === "meeting" || event.type === "policy") {
    if (phaseInfo.phase === "land") return 0.95;
    if (phaseInfo.phase === "expect") return phaseInfo.dormant ? 0.5 : 0.85;
    return 0.8;
  }
  return 0.7;
}

// ── 产业链变量归一化 ──────────────────────────────────────────────────
// 配置里变量有两种写法：v2 对象（带 what/direction/status/progress）和旧字符串。
// 统一成对象，前端只处理一种结构；旧写法降级为「待接入」，不会报错。
export function normalizeVariable(raw) {
  if (typeof raw === "string") {
    return { name: raw, what: "", direction: null, directionLabel: "", status: "pending", statusLabel: VAR_STATUS.pending.label, progress: null };
  }
  const status = VAR_STATUS[raw.status] ? raw.status : "pending";
  const progress = Number.isFinite(Number(raw.progress)) ? Math.max(0, Math.min(100, Number(raw.progress))) : null;
  return {
    name: raw.name,
    what: raw.what || "",
    direction: raw.direction || null,
    directionLabel: VAR_DIRECTIONS[raw.direction] || "",
    status,
    statusLabel: VAR_STATUS[status].label,
    progress
  };
}

// 环节进度：该环节下所有变量的进度均值；全部无数据时为 null
export function linkProgress(variables) {
  const values = variables.map((item) => item.progress).filter((value) => value != null);
  if (!values.length) return null;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

// ── 高相关个股 ────────────────────────────────────────────────────────
// 口径：题材成分股中，按「与题材指数的相关性 × 弹性 × 近期资金强度」综合排序。
// 数据依赖 stock_data 服务（成分股名单 + 个股日K），额度不足时返回空列表并说明原因，
// 前端展示占位提示，不阻断事件卡其余部分。
const STOCK_SAMPLE = 30;
const STOCK_TOP = 8;
const STOCK_BARS = 60;

// 皮尔逊相关系数
function correlation(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 10) return null;
  const xs = a.slice(-n);
  const ys = b.slice(-n);
  const meanX = xs.reduce((s, v) => s + v, 0) / n;
  const meanY = ys.reduce((s, v) => s + v, 0) / n;
  let cov = 0, varX = 0, varY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  if (!varX || !varY) return null;
  return cov / Math.sqrt(varX * varY);
}

// 日收益率序列
function returnsOf(closes) {
  const out = [];
  for (let i = 1; i < closes.length; i += 1) {
    if (closes[i - 1]) out.push(closes[i] / closes[i - 1] - 1);
  }
  return out;
}

// 角色判定：相关性高 + 弹性大 = 龙头；相关性高 + 弹性小 = 中军；弹性大 = 弹性标的
function stockRole(corr, beta) {
  if (corr != null && corr >= 0.7 && beta != null && beta >= 1.1) return { key: "leader", label: "龙头" };
  if (corr != null && corr >= 0.7) return { key: "core", label: "中军" };
  if (beta != null && beta >= 1.2) return { key: "elastic", label: "弹性标的" };
  return { key: "follower", label: "跟随" };
}

export async function fetchThemeStocks(indexCode, { day } = {}) {
  const end = day || localDate();
  const begin = isoDay(Date.parse(`${end.slice(0, 4)}-${end.slice(4, 6)}-${end.slice(6, 8)}`) - 140 * 86_400_000)
    .replace(/-/g, "");

  // 1) 成分股名单
  let codes = [];
  try {
    const payload = await windCallRetry("stock_data", "search_stocks", { question: `${indexCode}成分股名单` });
    codes = [...new Set(tables(payload).flatMap(objects).map((row) => row["指数成份代码"]).filter(Boolean))];
  } catch (error) {
    return { ok: false, reason: `成分股名单不可用：${String(error?.message || error).slice(0, 80)}`, stocks: [] };
  }
  if (!codes.length) return { ok: false, reason: "成分股名单为空", stocks: [] };

  // 2) 按市值取前 30 只，控制调用量
  const sample = await rankByMarketCap(codes, end, STOCK_SAMPLE).catch(() => codes.slice(0, STOCK_SAMPLE));

  // 3) 指数基准收益率（用于个股相关性，与个股取同一区间）
  let benchmark = [];
  try {
    const payload = await windCallRetry("index_data", "get_index_kline", {
      windcode: indexCode, begin_date: begin, end_date: end, question: "日K线收盘价"
    });
    const closes = tables(payload).flatMap(objects).map((row) => toNumber(row.MATCH)).filter((v) => v != null);
    benchmark = returnsOf(closes);
  } catch (error) {
    return { ok: false, reason: `指数基准不可用：${String(error?.message || error).slice(0, 80)}`, stocks: [] };
  }
  if (benchmark.length < 10) return { ok: false, reason: "指数基准样本不足", stocks: [] };

  // 4) 逐只取个股日K，算相关性 / Beta / 近期涨幅
  const stocks = [];
  let quotaExhausted = false;
  for (const code of sample) {
    try {
      const payload = await windCallRetry("stock_data", "get_stock_kline", {
        windcode: code, begin_date: begin, end_date: end, question: "日K线收盘价成交量"
      });
      const rows = tables(payload).flatMap(objects);
      const closes = rows.map((row) => toNumber(row.MATCH)).filter((v) => v != null);
      if (closes.length < 20) continue;
      const stockReturns = returnsOf(closes);
      const corr = correlation(stockReturns, benchmark);
      // Beta = 协方差 / 基准方差
      const n = Math.min(stockReturns.length, benchmark.length);
      let beta = null;
      if (n >= 10) {
        const xs = stockReturns.slice(-n);
        const ys = benchmark.slice(-n);
        const meanX = xs.reduce((s, v) => s + v, 0) / n;
        const meanY = ys.reduce((s, v) => s + v, 0) / n;
        let cov = 0, varY = 0;
        for (let i = 0; i < n; i += 1) {
          cov += (xs[i] - meanX) * (ys[i] - meanY);
          varY += (ys[i] - meanY) ** 2;
        }
        beta = varY ? Math.round((cov / varY) * 100) / 100 : null;
      }
      const last = closes.at(-1);
      const change5d = closes.length >= 6 ? Math.round((last / closes.at(-6) - 1) * 10000) / 100 : null;
      const change20d = closes.length >= 21 ? Math.round((last / closes.at(-21) - 1) * 10000) / 100 : null;
      // 综合分：相关性 50 + 弹性 25 + 近期强度 25
      const corrScore = corr == null ? 0 : Math.max(0, corr) * 50;
      const betaScore = beta == null ? 0 : Math.min(Math.max(beta, 0), 2) / 2 * 25;
      const momentumScore = change5d == null ? 0 : Math.min(Math.max(change5d + 5, 0), 15) / 15 * 25;
      stocks.push({
        code,
        name: rows[0]?.NAME || rows[0]?.["证券简称"] || code,
        last: Math.round(last * 100) / 100,
        change5d,
        change20d,
        corr: corr == null ? null : Math.round(corr * 100) / 100,
        beta,
        score: Math.round(corrScore + betaScore + momentumScore),
        role: stockRole(corr, beta)
      });
    } catch (error) {
      if (FATAL_QUOTA.test(String(error?.message))) { quotaExhausted = true; break; }
    }
  }

  if (!stocks.length) {
    return {
      ok: false,
      reason: quotaExhausted ? "Wind 额度不足，个股数据待恢复" : "个股行情样本不足",
      stocks: []
    };
  }
  stocks.sort((a, b) => b.score - a.score);
  return {
    ok: true,
    stocks: stocks.slice(0, STOCK_TOP),
    sampled: sample.length,
    valid: stocks.length,
    partial: quotaExhausted || undefined,
    method: "成分股与题材指数近60日收益率相关性 × 弹性 × 5日资金强度，综合排序"
  };
}

// ── 组装单个事件 ──────────────────────────────────────────────────────
// 三个数据源互相独立：任一失败只降级该字段，不能让整张卡消失。
export async function buildEvent(event, { day, today = isoDay(new Date()), withNews = true, withStocks = true } = {}) {
  const [quote, valuation, news, stocks] = await Promise.all([
    fetchThemeQuote(event.indexCode, { day }).catch((error) => ({ ok: false, reason: String(error?.message || error), indexCode: event.indexCode })),
    fetchThemeValuation(event.indexCode, { day }).catch((error) => ({ ok: false, reason: String(error?.message || error), indexCode: event.indexCode, level: valuationLevel(null) })),
    withNews
      ? scanThemeNews(event.theme).catch((error) => ({ ok: false, reason: String(error?.message || error), heat: 0, sentences: [] }))
      : Promise.resolve(null),
    withStocks
      ? fetchThemeStocks(event.indexCode, { day }).catch((error) => ({ ok: false, reason: String(error?.message || error), stocks: [] }))
      : Promise.resolve(null)
  ]);

  const phaseInfo = event.type === "meeting" || event.type === "policy"
    ? calendarPhase(event, today)
    : chainPhase(event, quote, today);

  const phaseMeta = PHASES.find((item) => item.key === phaseInfo.phase) || PHASES[0];
  const typeMeta = EVENT_TYPES[event.type] || { label: "事件", color: "#888" };
  const phaseIndex = PHASES.findIndex((item) => item.key === phaseInfo.phase);

  return {
    id: event.id,
    title: event.title,
    type: event.type,
    typeLabel: typeMeta.label,
    typeColor: typeMeta.color,
    theme: event.theme,
    indexCode: event.indexCode,
    indexName: event.indexName,
    startDate: event.startDate,
    endDate: event.endDate || null,
    // 进程轴：四段，当前段高亮
    process: PHASES.map((item, index) => ({
      key: item.key,
      label: item.label,
      short: item.short,
      state: index < phaseIndex ? "done" : index === phaseIndex ? "current" : "todo"
    })),
    phase: {
      key: phaseInfo.phase,
      label: phaseMeta.label,
      confidence: phaseConfidence(phaseInfo, event),
      reason: phaseInfo.reason || null,
      // 时间距离：日历事件是「距开幕/闭幕天数」，链事件是「事件已运行天数」。
      // 不带出来前端就只剩起点日期，几个月和七个月的事件看起来一样新。
      daysToStart: phaseInfo.daysToStart ?? null,
      daysAfter: phaseInfo.daysAfter ?? null,
      daysElapsed: dayDiff(today, event.startDate)
    },
    quote,
    valuation,
    // 新闻证据：热度 + 事件句，用于佐证当前进程位置
    news: news && news.ok
      ? { heat: news.heat, sentences: news.sentences.map((item) => item.sentence), families: news.families }
      : { heat: null, sentences: [], reason: news?.reason || null },
    chain: (event.chain || []).map((link) => {
      const variables = (link.variables || []).map(normalizeVariable);
      return { name: link.name, variables, progress: linkProgress(variables) };
    }),
    // 高相关个股：额度不足时 stocks 为空，reason 说明原因，卡片其余部分照常展示
    stocks: stocks
      ? { ok: stocks.ok, stocks: stocks.stocks || [], reason: stocks.reason || null, method: stocks.method || null, partial: stocks.partial || false }
      : { ok: false, stocks: [], reason: "未启用" },
    watch: event.watch || [],
    asOf: day || localDate()
  };
}

export async function buildAllEvents({ day, today, filterIds, withNews = true, discover = true, store = null } = {}) {
  // 代码里的事件定义 + 用户登记的新闻事件（kv/event_registry.json）
  let registered = [];
  if (store) {
    try {
      registered = (await readRegistry(store)).events;
    } catch (error) {
      // 登记表读取失败不阻断主流程，只是少了用户登记的事件
      registered = [];
    }
  }
  const allEvents = [...ALL_EVENTS, ...registered];
  const events = filterIds?.length
    ? allEvents.filter((event) => filterIds.includes(event.id))
    : allEvents;
  const cards = [];
  const errors = [];
  // 串行构建：每个事件内部已带 QPS 退避，并发会放大限流
  for (const event of events) {
    try {
      const card = await buildEvent(event, { day, today, withNews });
      cards.push(card);
      // 降级信息随卡片带出，页面顶部统一提示，避免静默丢数据
      if (!card.quote.ok) errors.push(`${event.id} 行情不可用：${card.quote.reason || "未知原因"}`);
      if (!card.valuation.ok) errors.push(`${event.id} 估值不可用：${card.valuation.reason || "样本不足"}`);
      if (!card.news.heat && card.news.reason) errors.push(`${event.id} 新闻不可用：${card.news.reason}`);
      if (!card.stocks.ok) errors.push(`${event.id} 个股不可用：${card.stocks.reason || "未知原因"}`);
      await waitFor(600);
    } catch (error) {
      errors.push(`${event.id}: ${String(error?.message || error)}`);
    }
  }
  // 排序：当前活跃段越靠后（越接近兑现）越靠前；同日按类型
  const phaseOrder = { spread: 0, land: 1, expect: 2, verify: 3 };
  cards.sort((a, b) => (phaseOrder[a.phase.key] ?? 9) - (phaseOrder[b.phase.key] ?? 9));

  // 新闻自动发现：扫描已登记题材 + 一批候选题材，找出「有热度但未登记」的新事件。
  // 已登记题材在 buildEvent 里已单独扫描并写进 card.news，这里只扫候选题材，
  // 避免同一题材重复检索（Wind 有月度调用额度，重复请求会提前耗尽）。
  let candidates = [];
  if (discover) {
    try {
      // 已登记（含用户一键登记）的题材不再作为候选
      const registeredThemes = allEvents.map((event) => event.theme);
      const scanResults = await scanThemes(DISCOVERY_KEYWORDS);
      candidates = discoverCandidates(scanResults, registeredThemes);
      const failedScans = scanResults.filter((item) => !item.ok);
      if (failedScans.length) {
        errors.push(`新闻发现：${failedScans.length}/${scanResults.length} 个候选题材检索失败（${failedScans[0].reason}）`);
      }
    } catch (error) {
      errors.push(`news-discovery: ${String(error?.message || error)}`);
    }
  }

  return {
    ok: cards.length > 0,
    day: day || localDate(),
    generatedAt: new Date().toISOString(),
    summary: {
      total: cards.length,
      byPhase: PHASES.reduce((acc, phase) => {
        acc[phase.key] = cards.filter((card) => card.phase.key === phase.key).length;
        return acc;
      }, {}),
      byType: Object.keys(EVENT_TYPES).reduce((acc, key) => {
        acc[key] = cards.filter((card) => card.type === key).length;
        return acc;
      }, {}),
      candidates: candidates.length
    },
    cards,
    candidates,
    errors
  };
}

export { findEvent, PHASES, EVENT_TYPES };
