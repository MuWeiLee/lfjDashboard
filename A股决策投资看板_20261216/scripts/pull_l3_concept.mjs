// 三级行业 + 概念板块：拉当日行情 + 5/20/60 日区间收益
// 代码为候选清单，运行时用 Wind 返回的中文简称校验；取不到数据的条目直接丢弃。
// CLI：node scripts/pull_l3_concept.mjs [--dry]
// 模块：import pull from './pull_l3_concept.mjs'; await pull({ doL3: true, doConcept: true })
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SW_L3 } from './_sw_l3.mjs';
import { CONCEPTS } from './_concepts.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA = join(__dirname, '..', 'data', 'board_data.json');
const SKILL_DIR = 'C:\\Users\\fjliu.frank\\.agents\\skills\\wind-mcp-skill';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 串行调用（并发会被 Wind 限流成 null），单条失败重试 2 次；额度耗尽立即中止
function callOnce(server, tool, params) {
  return new Promise((resolve) => {
    execFile('node', ['scripts/cli.mjs', 'call', server, tool, JSON.stringify(params)],
      { cwd: SKILL_DIR, maxBuffer: 1 << 26, timeout: 60000 }, (err, stdout) => {
        // 注意：额度错误时 cli.mjs 以退出码 1 结束，但 stdout 仍是完整 JSON，必须先解析再判断
        const raw = String(stdout || '').trim();
        if (!raw) return resolve({ ok: false, error: 'EXEC:' + (err?.message || '').slice(0, 60) });
        try {
          const o = JSON.parse(raw);
          if (o && o.ok === false) {
            const em = JSON.stringify(o.error || '');
            return resolve({ ok: false, error: em.slice(0, 200), quota: /QUOTA_ERROR/.test(em) });
          }
          const tx = o?.content?.[0]?.text;
          resolve({ ok: true, data: tx ? JSON.parse(tx) : o });
        } catch (e) { resolve({ ok: false, error: 'PARSE' }); }
      });
  });
}
async function call(server, tool, params) {
  for (let i = 0; i < 3; i++) {
    const r = await callOnce(server, tool, params);
    if (r.ok) return r;
    if (r.quota) return { ok: false, error: 'QUOTA_ERROR' };
    await sleep(1500 * (i + 1));
  }
  return { ok: false, error: 'RETRY_EXHAUSTED' };
}

const rowsToObjs = (r) => {
  const d = r?.data?.data; if (!d || !d.columns || !d.rows) return [];
  const names = d.columns.map((c) => c.name);
  return d.rows.map((row) => { const o = {}; names.forEach((n, i) => (o[n] = row[i])); return o; });
};
const num = (v) => { if (v === null || v === undefined || v === '' || v === '--') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

const fmt = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
const today = new Date();
const end = fmt(today);
const begin = `${today.getFullYear() - 1}${String(today.getMonth() + 1).padStart(2, '0')}01`;

async function pullList(list, tag) {
  const out = [];
  for (const [code, label] of list) {
    // 1) 快照（同时校验代码是否有效、名称是否对得上）
    const s = await call('index_data', 'get_index_price_indicators', {
      windcode: code, indexes: '中文简称,最新成交价,涨跌幅,成交额,换手率',
    });
    if (s.ok === false && s.error === 'QUOTA_ERROR') {
      console.log(`${tag} ${code} QUOTA_ERROR（Wind 额度耗尽，请充值后重试）`);
      return { out, quota: true };
    }
    const so = rowsToObjs(s)[0] || {};
    const windName = so['中文简称'];
    const price = num(so['最新成交价']), chg = num(so['涨跌幅']);
    if (!windName || price === null || chg === null) {
      console.log(`${tag} ${code} ${label} SKIP(${windName ? '空值' : '无数据'})`);
      await sleep(200);
      continue;
    }

    // 2) K 线算 5/20/60 日区间收益（收盘价列名是 MATCH）
    const k = await call('index_data', 'get_index_kline', { windcode: code, begin_date: begin, end_date: end, period: '10' });
    if (k.ok === false && k.error === 'QUOTA_ERROR') return { out, quota: true };
    const ks = rowsToObjs(k).map((o) => num(o['MATCH'] ?? o['收盘价'] ?? o['CLOSE'])).filter((v) => v !== null);
    const ret = (n) => (ks.length > n ? +((ks[ks.length - 1] / ks[ks.length - 1 - n] - 1) * 100).toFixed(2) : null);

    out.push({
      code, name: label, windName,
      price, chg,
      amount: num(so['成交额']),
      turnover: num(so['换手率']),
      r5: ret(5), r20: ret(20), r60: ret(60),
    });
    console.log(`${tag} ${code} ${label} -> ${windName} ${chg}% 20d=${ret(20)}`);
    await sleep(300);
  }
  return { out, quota: false };
}

export default async function pull({ doL3 = true, doConcept = true } = {}) {
  const res = {};
  if (doL3) {
    const a = await pullList(SW_L3, 'L3');
    if (a.quota) throw new Error('QUOTA_ERROR');
    res.indL3 = a.out.sort((x, y) => (y.chg ?? -99) - (x.chg ?? -99));
    console.log(`indL3 ${res.indL3.length}/${SW_L3.length}`);
  }
  if (doConcept) {
    const b = await pullList(CONCEPTS, 'CON');
    if (b.quota) throw new Error('QUOTA_ERROR');
    res.concepts = b.out.sort((x, y) => (y.chg ?? -99) - (x.chg ?? -99));
    console.log(`concepts ${res.concepts.length}/${CONCEPTS.length}`);
  }
  return res;
}

// CLI 直跑
const isCLI = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('pull_l3_concept.mjs');
if (isCLI) {
  try {
    if (process.argv.includes('--dry')) {
      const a = await pullList(SW_L3.slice(0, 6), 'L3');
      const b = await pullList(CONCEPTS.slice(0, 6), 'CON');
      console.log('dry hit:', a.out.length, '/6', b.out.length, '/6');
    } else {
      const r = await pull();
      const db = JSON.parse(readFileSync(DATA, 'utf8'));
      db.indL3 = r.indL3; db.concepts = r.concepts;
      writeFileSync(DATA, JSON.stringify(db, null, 2));
      console.log(`写回 indL3=${db.indL3.length} concepts=${db.concepts.length}`);
    }
  } catch (e) {
    console.log('!! 中止:', e.message);
    process.exit(1);
  }
}
