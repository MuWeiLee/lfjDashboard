// 一键刷新全部看板数据：行情截面（指数/行业/ETF/个股/资金流/期权）+ 宏观/周期/美国
// 用法：node refresh.mjs
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA = join(__dirname, 'data', 'board_data.json');
const SKILL_DIR = 'C:\\Users\\fjliu.frank\\.agents\\skills\\wind-mcp-skill';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const QUOTA = [];
function callOnce(server, tool, params) {
  return new Promise((resolve) => {
    execFile('node', ['scripts/cli.mjs', 'call', server, tool, JSON.stringify(params)],
      { cwd: SKILL_DIR, maxBuffer: 1 << 26, timeout: 60000 }, (err, stdout) => {
        if (err) return resolve({ ok: false, error: String(err.message || err).slice(0, 300) });
        try {
          const o = JSON.parse(stdout);
          if (o && o.ok === false) {
            const msg = JSON.stringify(o.error || '').slice(0, 300);
            if (/QUOTA_ERROR|余额|积分|额度/.test(msg)) QUOTA.push(msg);
            return resolve({ ok: false, error: msg });
          }
          const tx = o?.content?.[0]?.text;
          resolve({ ok: true, data: tx ? JSON.parse(tx) : o });
        } catch (e) { resolve({ ok: false, error: 'PARSE:' + e.message }); }
      });
  });
}
async function call(server, tool, params, n = 2) {
  for (let i = 0; i < n; i++) {
    if (QUOTA.length) return { ok: false, error: 'QUOTA' };   // 额度已耗尽，快速失败
    const r = await callOnce(server, tool, params);
    if (r.ok) return r;
    if (QUOTA.length) return { ok: false, error: 'QUOTA' };
    await sleep(2500 * (i + 1));
  }
  return { ok: false, error: 'RETRY_EXHAUSTED' };
}

// 并发池：最多 limit 个同时执行；额度耗尽时立即停止派发新任务
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      if (QUOTA.length) break;
      const i = idx++;
      if (i >= items.length) break;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/* ---------- 行情截面 ---------- */
const num = (v) => { if (v === null || v === undefined || v === '' || v === '--') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
function rowsToObjs(entry) {
  const d = entry?.data?.data; if (!d || !d.columns || !d.rows) return [];
  const names = d.columns.map((c) => c.name);
  return d.rows.map((r) => { const o = {}; names.forEach((n, i) => (o[n] = r[i])); return o; });
}
const pk = (o, ...ks) => { for (const k of ks) if (o && o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };

const INDEX_LIST = [
  ['000001.SH', '上证指数'], ['399001.SZ', '深证成指'], ['399006.SZ', '创业板指'],
  ['000688.SH', '科创50'], ['000300.SH', '沪深300'], ['000905.SH', '中证500'],
  ['000852.SH', '中证1000'], ['899050.BJ', '北证50'], ['881001.WI', '万得全A'],
];
// 申万一级行业指数（31 个，A股标准行业分类），代码与名称一一对应
const INDUSTRY_LIST = [
  ['801010.SI', '农林牧渔'], ['801030.SI', '基础化工'], ['801040.SI', '钢铁'],
  ['801050.SI', '有色金属'], ['801080.SI', '电子'], ['801110.SI', '家用电器'],
  ['801120.SI', '食品饮料'], ['801130.SI', '纺织服饰'], ['801140.SI', '轻工制造'],
  ['801150.SI', '医药生物'], ['801160.SI', '公用事业'], ['801170.SI', '交通运输'],
  ['801180.SI', '房地产'], ['801200.SI', '商贸零售'], ['801210.SI', '社会服务'],
  ['801230.SI', '综合'], ['801710.SI', '建筑材料'], ['801720.SI', '建筑装饰'],
  ['801730.SI', '电力设备'], ['801740.SI', '国防军工'], ['801750.SI', '计算机'],
  ['801760.SI', '传媒'], ['801770.SI', '通信'], ['801780.SI', '银行'],
  ['801790.SI', '非银金融'], ['801880.SI', '汽车'], ['801890.SI', '机械设备'],
  ['801950.SI', '煤炭'], ['801960.SI', '石油石化'], ['801970.SI', '环保'],
  ['801980.SI', '美容护理'],
];
const ETF_LIST = [
  ['510300.SH', '沪深300ETF'], ['510500.SH', '中证500ETF'], ['588000.SH', '科创50ETF'],
  ['159915.SZ', '创业板ETF'], ['512880.SH', '证券ETF'], ['512800.SH', '银行ETF'],
  ['512480.SH', '半导体ETF'], ['515030.SH', '新能源车ETF'], ['512690.SH', '酒ETF'],
  ['512010.SH', '医药ETF'], ['518880.SH', '黄金ETF'], ['513100.SH', '纳指ETF'],
  ['513050.SH', '中概互联网ETF'], ['159941.SZ', '纳指科技ETF'], ['511990.SH', '华宝添益'],
  ['511880.SH', '银华日利'],
];
const STOCK_LIST = [
  ['600519.SH', '贵州茅台'], ['300750.SZ', '宁德时代'], ['002594.SZ', '比亚迪'],
  ['601318.SH', '中国平安'], ['600036.SH', '招商银行'], ['000858.SZ', '五粮液'],
  ['601899.SH', '紫金矿业'], ['002415.SZ', '海康威视'], ['688981.SH', '中芯国际'],
  ['601138.SH', '工业富联'], ['300308.SZ', '中际旭创'], ['002371.SZ', '北方华创'],
  ['600900.SH', '长江电力'], ['601012.SH', '隆基绿能'], ['000001.SZ', '平安银行'],
  ['600030.SH', '中信证券'], ['601888.SH', '中国中免'], ['002230.SZ', '科大讯飞'],
  ['300059.SZ', '东方财富'], ['601127.SH', '赛力斯'],
];
const OPTION_LIST = [
  ['10012993.SH', '50ETF购12月2900', '认购', '上证50ETF'],
  ['10012992.SH', '50ETF沽12月2850', '认沽', '上证50ETF'],
  ['10012433.SH', '300ETF购12月4100', '认购', '沪深300ETF'],
  ['10012434.SH', '300ETF沽12月4100', '认沽', '沪深300ETF'],
  ['10012545.SH', '300ETF购12月4000', '认购', '沪深300ETF'],
  ['10012546.SH', '300ETF沽12月4000', '认沽', '沪深300ETF'],
];

const IDX_INDEXES = '中文简称,最新成交价,涨跌幅,成交额,上涨家数,下跌家数';
const HIS_INDEXES = '收盘价,成交额';
const SPARK_DAYS = 120;   // 迷你图保留最近 120 个交易日
const IND_INDEXES = '中文简称,最新成交价,涨跌幅,成交额,换手率';
const ETF_INDEXES = '中文简称,最新成交价,涨跌幅,成交额,IOPV,贴水率,基金规模';
const STOCK_INDEXES = '中文简称,最新成交价,涨跌幅,成交额,换手率,量比,市盈率(TTM),市净率,总市值1,流通市值';
const OPT_INDEXES = '中文简称,最新成交价,涨跌幅,成交量';

async function batch(server, tool, list, indexes, tag) {
  return pool(list, 5, async (item) => {
    const r = await call(server, tool, { windcode: item[0], indexes });
    process.stdout.write(`${tag} ${item[0]} ${r.ok ? 'OK' : 'FAIL'}\n`);
    return { code: item[0], label: item[1], extra: item.slice(2), ...r };
  });
}

// 区间收益取数用的日期窗
const klineEnd = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');
const klineBegin = () => {
  const t = new Date();
  return `${t.getFullYear() - 1}${String(t.getMonth() + 1).padStart(2, '0')}01`;
};

/* ---------- 按页面分组的刷新任务 ----------
   macro  → 看板01 宏观流动性
   temp   → 看板02 市场温度（指数截面 + 历史序列 + 行业区间收益）
   fund   → 看板03 资金流向（个股资金流 + ETF）
   rotate → 看板04 板块轮动（行业截面 + 行业区间收益 + 三级行业 + 概念题材）
   option → 看板05 期权波动率
   risk   → 看板06 风险预警（个股截面 + ETF）
   all    → 全部（首页/手动全量） */
const TASKS = {
  macro: ['macro'],
  temp: ['index', 'hist', 'perf'],
  fund: ['flow', 'etf'],
  rotate: ['industry', 'perf', 'indL3', 'concept'],
  option: ['option'],
  risk: ['stock', 'etf'],
  all: ['index', 'hist', 'industry', 'etf', 'stock', 'option', 'flow', 'perf', 'indL3', 'concept', 'macro'],
};

async function refreshQuotes(db, parts) {
  console.log('=== 行情截面 ===', parts.join(','));
  const need = (k) => parts.includes(k);
  const idx = need('index') ? await batch('index_data', 'get_index_price_indicators', INDEX_LIST, IDX_INDEXES, 'index') : null;
  if (QUOTA.length) return;
  const his = need('hist') ? await batch('index_data', 'get_index_price_indicators', INDEX_LIST, HIS_INDEXES, 'hist') : null;
  if (QUOTA.length) return;
  const ind = need('industry') ? await batch('index_data', 'get_index_price_indicators', INDUSTRY_LIST, IND_INDEXES, 'industry') : null;
  if (QUOTA.length) return;
  const etf = need('etf') ? await batch('fund_data', 'get_fund_price_indicators', ETF_LIST, ETF_INDEXES, 'etf') : null;
  if (QUOTA.length) return;
  const stk = need('stock') ? await batch('stock_data', 'get_stock_price_indicators', STOCK_LIST, STOCK_INDEXES, 'stock') : null;
  if (QUOTA.length) return;
  const opt = need('option') ? await batch('stock_data', 'get_stock_price_indicators', OPTION_LIST, OPT_INDEXES, 'option') : null;
  if (QUOTA.length) return;

  const flows = !need('flow') ? null : await pool(STOCK_LIST, 5, async ([code, label]) => {
    const r = await call('stock_data', 'get_stock_price_indicators', {
      windcode: code,
      indexes: '中文简称,当日主力净流入额,当日主力净流入占比,近5日主力净流入额,近5日主力净流入占比',
    });
    const o = rowsToObjs(r)[0] || {};
    process.stdout.write(`flow ${code} ${r.ok ? 'OK' : 'FAIL'}\n`);
    return { code, name: label, mainIn: num(pk(o, '当日主力净流入额')), mainInPct: num(pk(o, '当日主力净流入占比')), main5: num(pk(o, '近5日主力净流入额')), main5Pct: num(pk(o, '近5日主力净流入占比')) };
  });
  if (QUOTA.length) return;
  if (flows) flows.sort((a, b) => (b.mainIn ?? -1e18) - (a.mainIn ?? -1e18));

  const indices = idx ? idx.map((e) => { const o = rowsToObjs(e)[0] || {}; return { code: e.code, name: e.label, price: num(pk(o, '最新成交价')), chg: num(pk(o, '涨跌幅')), amount: num(pk(o, '成交额')), up: num(pk(o, '上涨家数')), down: num(pk(o, '下跌家数')) }; }) : null;
  const industries = ind ? ind.map((e) => { const o = rowsToObjs(e)[0] || {}; return { code: e.code, name: e.label, price: num(pk(o, '最新成交价')), chg: num(pk(o, '涨跌幅')), amount: num(pk(o, '成交额')), turnover: num(pk(o, '换手率')) }; }).sort((a, b) => (b.chg ?? -99) - (a.chg ?? -99)) : null;
  const etfs = etf ? etf.map((e) => { const o = rowsToObjs(e)[0] || {}; return { code: e.code, name: e.label, price: num(pk(o, '最新成交价')), chg: num(pk(o, '涨跌幅')), amount: num(pk(o, '成交额')), premium: num(pk(o, '贴水率')), scale: num(pk(o, '基金规模')) }; }) : null;
  const stocks = stk ? stk.map((e) => { const o = rowsToObjs(e)[0] || {}; return { code: e.code, name: e.label, price: num(pk(o, '最新成交价')), chg: num(pk(o, '涨跌幅')), amount: num(pk(o, '成交额')), turnover: num(pk(o, '换手率')), volRatio: num(pk(o, '量比')), pe: num(pk(o, '市盈率(TTM)', '市盈率(TTM)(倍)')), pb: num(pk(o, '市净率(LF)', '市净率', '市净率(倍)')), mktCap: num(pk(o, '总市值1', '总市值')), floatCap: num(pk(o, '流通市值')) }; }) : null;
  // 只保留 Wind 有有效成交数据的合约，避免 null 合约污染 PCR 与页面渲染
  const options = opt ? opt.map((e) => { const o = rowsToObjs(e)[0] || {}; return { code: e.code, windName: pk(o, '中文简称') || e.label, label: e.label, type: e.extra?.[0] || '', underlying: e.extra?.[1] || '', price: num(pk(o, '最新成交价')), chg: num(pk(o, '涨跌幅')), volume: num(pk(o, '成交量')) }; }).filter((o) => o.price !== null && o.chg !== null && o.volume !== null) : null;

  const pcr = (u) => { const g = options.filter((o) => o.underlying === u); const put = g.filter((o) => o.type === '认沽' || /沽/.test(o.windName)).reduce((s, o) => s + (o.volume || 0), 0); const cl = g.filter((o) => o.type === '认购' || /购/.test(o.windName)).reduce((s, o) => s + (o.volume || 0), 0); return cl ? +(put / cl).toFixed(2) : null; };

  // 只覆盖本次刷新涉及、且成功取到的部分，失败则保留旧值
  if (indices && indices.some((i) => i.chg !== null)) {
    db.indices = indices;
    const sh = indices.find((i) => i.code === '000001.SH'), sz = indices.find((i) => i.code === '399001.SZ');
    const totalAmount = (sh?.amount || 0) + (sz?.amount || 0);
    const up = (sh?.up || 0) + (sz?.up || 0), down = (sh?.down || 0) + (sz?.down || 0);
    if (up + down > 0) db.summary = { totalAmount, totalUp: up, totalDown: down, upDownRatio: down ? +(up / down).toFixed(2) : null };
  }
  if (industries && industries.some((i) => i.chg !== null)) db.industries = industries;
  if (etfs && etfs.some((e) => e.chg !== null)) db.etfs = etfs;
  if (stocks && stocks.some((s) => s.chg !== null)) db.stocks = stocks;
  if (flows && flows.some((f) => f.mainIn !== null)) db.flows = flows;
  if (options && options.some((o) => o.volume !== null)) {
    db.options = options;
    db.pcrMap = { '上证50ETF': pcr('上证50ETF'), '沪深300ETF': pcr('沪深300ETF') };
  }

  // 历史序列（迷你图）：用当日收盘价覆盖/追加最后一点，保证与最新价一致
  db.sparks = db.sparks || {};
  const today = new Date().toISOString().slice(0, 10);
  const todayKey = today.replace(/-/g, '');
  const sameDay = (d) => String(d).replace(/-/g, '') === todayKey;
  for (const e of his || []) {
    const o = rowsToObjs(e)[0] || {};
    const close = num(pk(o, '收盘价')), amt = num(pk(o, '成交额'));
    if (close === null) continue;
    const cur = (indices || []).find((i) => i.code === e.code);
    const px = cur && cur.price !== null ? cur.price : close;
    const arr = (db.sparks[e.code] || []).filter((p) => !sameDay(p.d));
    arr.push({ d: today, c: px, t: amt ?? (cur ? cur.amount : null) });
    db.sparks[e.code] = arr.slice(-SPARK_DAYS);
  }
  // 历史接口失败时，至少把最新价同步到序列末点，避免"卡片价"与"迷你图"不一致
  for (const i of db.indices) {
    if (i.price === null) continue;
    const arr = db.sparks[i.code];
    if (!arr || !arr.length) continue;
    const last = arr[arr.length - 1];
    if (sameDay(last.d)) last.c = i.price;
    else arr.push({ d: today, c: i.price, t: i.amount });
    db.sparks[i.code] = arr.slice(-SPARK_DAYS);
  }

  // 行业区间收益（5/20/60日）：走 K 线接口，收盘价列名为 MATCH
  if (need('perf')) {
    const perf = await pool(INDUSTRY_LIST, 5, async ([code, label]) => {
      const r = await call('index_data', 'get_index_kline', {
        windcode: code, begin_date: klineBegin(), end_date: klineEnd(), period: '10',
      });
      const s = rowsToObjs(r).map((o) => num(pk(o, 'MATCH', '收盘价', 'CLOSE'))).filter((v) => v !== null);
      process.stdout.write(`perf ${code} ${r.ok ? 'OK' : 'FAIL'}\n`);
      if (s.length < 2) return null;
      const last = s[s.length - 1];
      const ret = (n) => (s.length > n ? +((last / s[s.length - 1 - n] - 1) * 100).toFixed(2) : null);
      return { code, name: label, r5: ret(5), r20: ret(20), r60: ret(60) };
    });
    if (QUOTA.length) return;
    const perfOk = perf.filter((p) => p && p.r20 !== null);
    if (perfOk.length) db.indPerf = perfOk;
  }

  // 三级行业 / 概念题材：一次性拉快照 + 区间收益（同一套口径）
  if (need('indL3') || need('concept')) {
    const { default: pull } = await import('./scripts/pull_l3_concept.mjs');
    const res = await pull({ doL3: need('indL3'), doConcept: need('concept') });
    if (QUOTA.length) return;
    if (res.indL3) db.indL3 = res.indL3;
    if (res.concepts) db.concepts = res.concepts;
  }

  db.tradeDate = today;
}

/* ---------- 宏观 ---------- */
function pick(r, match, deny) {
  const d = r.data?.data; const infos = d?.indicatorInfo || [];
  let it = infos.find((x) => match.test(x.name) && !(deny && deny.test(x.name)));
  if (!it) it = infos.find((x) => !/预测|机构家数|向前复制/.test(x.name));
  if (!it) return null;
  const map = {};
  d.date.forEach((dt, i) => {
    const v = it.data[i];
    if (v != null) { const t = String(dt); map[t.slice(0, 4) + '-' + t.slice(4, 6)] = Number(v); }
  });
  const series = Object.keys(map).sort().map((k) => ({ date: k, value: map[k] }));
  return { name: it.name, unit: it.unit, series };
}

const MACRO = {
  M1: { metric: '中国M1同比增速', freq: '4', match: /^中国:M1:同比$/ },
  M2: { metric: '中国M1同比增速', freq: '4', match: /^中国:M2:同比$/ },
  CPI: { metric: '中国CPI当月同比', freq: '4', match: /CPI.*当月同比/ },
  PPI: { metric: '中国PPI当月同比', freq: '4', match: /PPI.*当月同比/ },
  PMI: { metric: '中国制造业PMI', freq: '4', match: /^中国:制造业PMI$|^制造业PMI$/, deny: /预测/ },
  SHRZ: { metric: '社会融资规模存量同比', freq: '4', match: /^中国:社会融资规模存量:同比$/ },
  DR007: { metric: '中国DR007', freq: '1', match: /DR007|存款类机构.*7天|7天.*回购/ },
  SHIBOR: { metric: '中国SHIBOR隔夜', freq: '1', match: /SHIBOR:隔夜/ },
  BOND10Y: { metric: '中国10年期国债收益率', freq: '1', match: /国债.*10年|10年.*国债/ },
  GDP: { metric: '中国GDP当季同比', freq: '5', match: /GDP.*同比/ },
};
const CYCLE = {
  INV: { metric: '工业企业产成品存货同比', freq: '4', match: /产成品存货.*同比/ },
  REV: { metric: '工业企业营业收入同比', freq: '4', match: /营业收入.*累计同比/, deny: /安徽|六安|市直/ },
  CREDIT: { metric: '社会融资规模存量同比', freq: '4', match: /^中国:社会融资规模存量:同比$/ },
  FAI: { metric: '固定资产投资完成额累计同比', freq: '4', match: /^中国:固定资产投资完成额:累计同比$/ },
};
const US = {
  FED: { metric: '美国联邦基金目标利率', freq: '4', match: /联邦基金/ },
  UST2: { metric: '美国国债收益率2年', freq: '4', match: /2年/ },
  UST10: { metric: '美国国债收益率10年', freq: '4', match: /10年/ },
  DXY: { metric: '美元指数', freq: '4', match: /美元指数/ },
  USCPI: { metric: '美国CPI当月同比', freq: '4', match: /CPI.*同比/ },
  USPMI: { metric: '美国ISM制造业PMI', freq: '4', match: /ISM|制造业PMI/ },
};

async function fetchGroup(defs, beginDate) {
  const out = {};
  for (const [k, cfg] of Object.entries(defs)) {
    if (QUOTA.length) { out[k] = { ok: false, error: 'QUOTA' }; continue; }
    const r = await call('economic_data', 'get_economic_data', { metricIdsStr: cfg.metric, freq: cfg.freq, beginDate, endDate: '20261231' });
    if (!r.ok) { out[k] = { ok: false, error: r.error }; continue; }
    const p = pick(r, cfg.match, cfg.deny);
    out[k] = p ? { ok: true, ...p } : { ok: false, error: 'NO_MATCH' };
    console.log(k, p ? `OK ${p.series.length}pts last=${JSON.stringify(p.series[p.series.length - 1])}` : 'FAIL');
  }
  return out;
}

async function refreshMacro(db) {
  console.log('=== 宏观指标 ===');
  const m = await fetchGroup(MACRO, '20200101');
  if (QUOTA.length) return;
  db.macro = db.macro || {};
  for (const k of Object.keys(MACRO)) {
    if (m[k] && m[k].ok) db.macro[k] = { ok: true, name: m[k].name, unit: m[k].unit, series: m[k].series.map((p) => ({ date: p.date.replace('-', ''), value: p.value })) };
  }
  // 统一宏观序列日期格式为 YYYYMMDD（部分指标返回 YYYY-MM-DD，混用会导致排序错乱）
  for (const v of Object.values(db.macro)) {
    if (v && Array.isArray(v.series)) v.series = v.series.map((p) => ({ date: String(p.date).replace(/-/g, ''), value: p.value }));
  }

  console.log('=== 周期指标 ===');
  const c = await fetchGroup(CYCLE, '20150101');
  if (QUOTA.length) return;
  db.cycle = db.cycle || {};
  for (const k of Object.keys(CYCLE)) {
    if (c[k] && c[k].ok) db.cycle[k] = { name: c[k].name, unit: '%', series: c[k].series };
  }

  console.log('=== 美国宏观 ===');
  const u = await fetchGroup(US, '20180101');
  if (QUOTA.length) return;
  if (u.FED?.ok && u.UST2?.ok && u.UST10?.ok) {
    const m2 = {}; u.UST2.series.forEach((x) => (m2[x.date] = x.value));
    const term = u.UST10.series.filter((x) => m2[x.date] != null).map((x) => ({ date: x.date, value: +(x.value - m2[x.date]).toFixed(2) }));
    db.macroUS = {
      FED: { name: '美国:联邦基金目标利率', unit: '%', series: u.FED.series },
      UST2: { name: '美国:国债收益率:2年', unit: '%', series: u.UST2.series },
      UST10: { name: '美国:国债收益率:10年', unit: '%', series: u.UST10.series },
      TERM: { name: '美债期限利差(10Y-2Y)', unit: '%', series: term },
      DXY: u.DXY?.ok ? { name: '美元指数', unit: '', series: u.DXY.series } : db.macroUS?.DXY,
      USCPI: u.USCPI?.ok ? { name: '美国:CPI:同比', unit: '%', series: u.USCPI.series } : db.macroUS?.USCPI,
      USPMI: u.USPMI?.ok ? { name: '美国:ISM制造业PMI', unit: '', series: u.USPMI.series } : db.macroUS?.USPMI,
    };
  }
}

async function main() {
  const t0 = Date.now();
  const page = (process.argv[2] || 'all').toLowerCase();
  const parts = TASKS[page];
  if (!parts) { console.error('UNKNOWN_PAGE: ' + page + '，可选 ' + Object.keys(TASKS).join('/')); process.exit(1); }
  console.log(`刷新范围：${page} → ${parts.join(',')}`);
  const db = JSON.parse(readFileSync(DATA, 'utf8'));
  const before = db.tradeDate;
  await refreshQuotes(db, parts);
  if (parts.includes('macro')) await refreshMacro(db);
  if (QUOTA.length) {
    console.error('QUOTA_EXHAUSTED: Wind 账户积分余额不足，数据未更新。' + QUOTA[0]);
    process.exit(2);
  }
  db.generatedAt = new Date().toISOString();
  writeFileSync(DATA, JSON.stringify(db), 'utf8');
  console.log(`刷新完成（${page}，${before} → ${db.tradeDate}）→`, DATA);
  console.log(`elapsed=${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error('REFRESH FAIL:', e); process.exit(1); });
