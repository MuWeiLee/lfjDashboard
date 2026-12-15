// 一键刷新宏观数据：调用 Wind 重新拉取宏观/周期/美国数据，合并写回 data/board_data.json
// 用法：node refresh.mjs
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA = join(__dirname, 'data', 'board_data.json');
const SKILL_DIR = 'C:\\Users\\fjliu.frank\\.agents\\skills\\wind-mcp-skill';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function callOnce(server, tool, params) {
  return new Promise((resolve) => {
    execFile('node', ['scripts/cli.mjs', 'call', server, tool, JSON.stringify(params)],
      { cwd: SKILL_DIR, maxBuffer: 1 << 26, timeout: 120000 }, (err, stdout) => {
        if (err) return resolve({ ok: false, error: String(err.message || err).slice(0, 200) });
        try {
          const o = JSON.parse(stdout);
          const tx = o?.content?.[0]?.text;
          resolve({ ok: true, data: tx ? JSON.parse(tx) : o });
        } catch (e) { resolve({ ok: false, error: 'PARSE:' + e.message }); }
      });
  });
}
async function call(server, tool, params, n = 4) {
  for (let i = 0; i < n; i++) { const r = await callOnce(server, tool, params); if (r.ok) return r; await sleep(1500 * (i + 1)); }
  return { ok: false, error: 'RETRY_EXHAUSTED' };
}

// 从返回结果里挑出目标序列，转成 {date:'YYYY-MM', value}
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

// 宏观指标定义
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
    const r = await call('economic_data', 'get_economic_data', { metricIdsStr: cfg.metric, freq: cfg.freq, beginDate, endDate: '20261231' });
    if (!r.ok) { out[k] = { ok: false, error: r.error }; continue; }
    const p = pick(r, cfg.match, cfg.deny);
    out[k] = p ? { ok: true, ...p } : { ok: false, error: 'NO_MATCH' };
    console.log(k, p ? `OK ${p.series.length}pts last=${JSON.stringify(p.series[p.series.length - 1])}` : 'FAIL');
  }
  return out;
}

async function main() {
  const db = JSON.parse(readFileSync(DATA, 'utf8'));

  console.log('=== 宏观指标 ===');
  const m = await fetchGroup(MACRO, '20200101');
  db.macro = db.macro || {};
  for (const k of Object.keys(MACRO)) {
    if (m[k] && m[k].ok) db.macro[k] = { ok: true, name: m[k].name, unit: m[k].unit, series: m[k].series.map((p) => ({ date: p.date.replace('-', ''), value: p.value })) };
  }

  console.log('=== 周期指标 ===');
  const c = await fetchGroup(CYCLE, '20150101');
  db.cycle = db.cycle || {};
  for (const k of Object.keys(CYCLE)) {
    if (c[k] && c[k].ok) db.cycle[k] = { name: c[k].name, unit: '%', series: c[k].series };
  }

  console.log('=== 美国宏观 ===');
  const u = await fetchGroup(US, '20180101');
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

  db.generatedAt = new Date().toISOString();
  writeFileSync(DATA, JSON.stringify(db), 'utf8');
  console.log('刷新完成 →', DATA);
}

main().catch((e) => { console.error('REFRESH FAIL:', e); process.exit(1); });
