/* 共享看板 JS 库 v1 */
window.DB = null;

const B = {
  async load() {
    if (window.DB) return window.DB;
    const r = await fetch('../data/board_data.json', { cache: 'no-store' });
    window.DB = await r.json();
    return window.DB;
  },
  fmtPct(v, sign = true) { if (v === null || v === undefined || Number.isNaN(v)) return '—'; return (sign && v > 0 ? '+' : '') + Number(v).toFixed(2) + '%'; },
  fmtNum(v, d = 2) { if (v === null || v === undefined || Number.isNaN(v)) return '—'; return Number(v).toFixed(d); },
  fmtAmt(v) { if (v === null || v === undefined) return '—'; const a = Math.abs(v); if (a >= 1e12) return (v / 1e12).toFixed(2) + '万亿'; if (a >= 1e8) return (v / 1e8).toFixed(1) + '亿'; if (a >= 1e4) return (v / 1e4).toFixed(1) + '万'; return v.toFixed(0); },
  fmtCap(v) { if (v === null || v === undefined) return '—'; return (v / 1e8).toFixed(0) + '亿'; },
  cls(v) { return v === null || v === undefined ? 'flat' : (v > 0 ? 'up' : (v < 0 ? 'down' : 'flat')); },
  esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },
  $(s, r = document) { return r.querySelector(s); },
  $$(s, r = document) { return [...r.querySelectorAll(s)]; },

  // 顶部导航
  NAV: [
    ['index.html', '总览'],
    ['看板01_宏观流动性.html', '①宏观'],
    ['看板02_市场温度.html', '②温度'],
    ['看板03_资金流向.html', '③资金'],
    ['看板04_板块轮动.html', '④轮动'],
    ['看板07_期权波动率.html', '⑤期权'],
    ['看板08_风险预警.html', '⑥风险'],
  ],
  topbar(active) {
    const d = window.DB;
    const nav = this.NAV.map(([href, t]) => `<a href="${href}" class="${href === active ? 'on' : ''}">${t}</a>`).join('');
    return `<div class="topbar"><div class="wrap">
      <div class="logo"><span class="dot"></span>A股投资决策系统</div>
      <div class="nav">${nav}</div>
      <div class="meta">数据日 <b>${d?.tradeDate || '—'}</b><br>万得 Wind</div>
    </div></div>`;
  },

  pagehead(no, title, question) {
    return `<div class="pagehead"><div class="kicker">BOARD ${String(no).padStart(2, '0')} / 决策链条</div>
      <h1><span class="no">${no}</span>${title}</h1>
      <div class="q">这个看板回答的核心决策问题：<b>${question}</b></div></div>`;
  },

  verdict(level, concl, action, score, scoreUnit) {
    const lv = { ok: 'v-ok', warn: 'v-warn', danger: 'v-danger', info: 'v-info' }[level] || 'v-info';
    const scoreHtml = score !== undefined ? `<div class="score"><div class="n">${score}</div><div class="u">${scoreUnit || ''}</div></div>` : '';
    return `<div class="verdict ${lv}"><div class="light"></div>
      <div class="body"><div class="lab">决策结论</div><div class="concl">${concl}</div><div class="act">${action}</div></div>
      ${scoreHtml}</div>`;
  },

  card(k, v, sub, sparkSvg) {
    return `<div class="card"><div class="k">${k}</div><div class="v">${v}</div>${sub ? `<div class="sub">${sub}</div>` : ''}${sparkSvg || ''}</div>`;
  },

  module(idx, title, badge, badgeType, bodyHtml) {
    const b = badge ? `<span class="badge ${badgeType || 'mid'}">${badge}</span>` : '';
    return `<div class="module"><div class="hd"><span class="idx">${idx}</span><span class="t">${title}</span>${b}</div><div class="bd">${bodyHtml}</div></div>`;
  },

  // 方法论说明：默认折叠，只留一行标题，避免长解释淹没结论（移动端尤其重要）
  howto(text) { return `<details class="howto"><summary>方法论 · 为什么这么看</summary><div class="howto-bd">${text}</div></details>`; },

  // 有效性表：rows = [{sig, n, win5, avg5, win10, avg10, win20, avg20, baseWin5, beat}]
  validityTable(headers, rows) {
    const th = headers.map((h) => `<th>${h}</th>`).join('');
    const trs = rows.map((r) => `<tr>${r.map((c, i) => {
      if (typeof c === 'object' && c !== null) return `<td class="${c.cls || ''}">${c.v}</td>`;
      return `<td class="${i === 0 ? 'sig' : ''}">${c}</td>`;
    }).join('')}</tr>`).join('');
    return `<table class="validity"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
  },

  // 迷你折线（价格序列 [{d,c}]）
  sparkline(data, color, w = 120, h = 40) {
    if (!data || data.length < 2) return '';
    const vs = data.map((p) => p.c);
    const mn = Math.min(...vs), mx = Math.max(...vs), rng = mx - mn || 1;
    const pts = vs.map((v, i) => `${(i / (vs.length - 1) * w).toFixed(1)},${(h - (v - mn) / rng * h).toFixed(1)}`).join(' ');
    const c = color || (vs[vs.length - 1] >= vs[0] ? 'var(--up)' : 'var(--down)');
    return `<svg class="sparkline" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${c}" stroke-width="1.6"/></svg>`;
  },

  // 面积折线图（宏观序列）
  lineChart(series, opts = {}) {
    const w = opts.w || 560, h = opts.h || 180, pad = 32;
    if (!series || series.length < 2) return '<div style="color:var(--sub);padding:20px">数据不足</div>';
    const vs = series.map((p) => p.value);
    let mn = Math.min(...vs), mx = Math.max(...vs);
    const rng = mx - mn || 1;
    const px = (i) => pad + i / (series.length - 1) * (w - pad - 8);
    const py = (v) => h - pad - (v - mn) / rng * (h - pad - 12);
    const pts = series.map((p, i) => `${px(i)},${py(p.value)}`).join(' ');
    const color = opts.color || 'var(--accent)';
    const area = `${px(0)},${h - pad} ${pts} ${px(series.length - 1)},${h - pad}`;
    // y 轴刻度
    const yTicks = [0, 0.5, 1].map((t) => { const v = mn + rng * t; return `<text x="4" y="${(py(v) + 3).toFixed(1)}" fill="var(--sub2)" font-size="9">${v.toFixed(1)}</text>`; }).join('');
    // x 轴首尾
    const x0 = series[0].date.slice(0, 7), x1 = series[series.length - 1].date.slice(0, 7);
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">
      <polygon points="${area}" fill="${color}" opacity="0.8" style="fill-opacity:.1"/>
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2"/>
      ${yTicks}
      <text x="${pad}" y="${h - 6}" fill="var(--sub2)" font-size="9">${x0}</text>
      <text x="${w - 8}" y="${h - 6}" text-anchor="end" fill="var(--sub2)" font-size="9">${x1}</text>
    </svg>`;
  },

  // 横向条形
  hbar(label, value, max, color, showVal) {
    const w = Math.min(100, Math.abs(value) / max * 100);
    const c = color || (value >= 0 ? 'var(--up)' : 'var(--down)');
    return `<div style="display:flex;align-items:center;gap:8px;margin:4px 0"><div style="width:90px;font-size:11.5px;text-align:right;color:var(--sub)">${label}</div><div class="bar" style="flex:1"><i style="width:${w}%;background:${c}"></i></div><div style="width:58px;text-align:right;font-size:11.5px;font-variant-numeric:tabular-nums" class="${this.cls(value)}">${showVal || this.fmtPct(value)}</div></div>`;
  },

  newsList(items) {
    return items.map((it) => `<div class="news-item"><div class="tt">${this.esc(it.title)}</div><div class="cc">${this.esc(it.content)}</div></div>`).join('');
  },

  footer(extra) {
    return `<footer>数据来源：万得 Wind 金融数据服务 · 行情截面 ${window.DB?.tradeDate || ''}<div class="disc">${extra || '本看板基于 Wind 历史数据实算有效性统计，仅作研究参考，不构成投资建议。历史规律不代表未来表现。'}</div></footer>`;
  },

  // 挂载
  mount(active, html) {
    document.body.insertAdjacentHTML('afterbegin', this.topbar(active));
    this.$('.topbar').insertAdjacentHTML('afterend', `<div class="wrap" id="main">${html}</div>`);
    this.refreshBtn();
  },

  // 刷新按钮：只刷新当前页面所需数据 → 重载页面 → 该页所有维度判断随之重算
  // 页面 → 刷新范围（与 refresh.mjs 的 TASKS 对应）
  PAGE_TASK: {
    'index.html': 'all',
    '看板01_宏观流动性.html': 'macro',
    '看板02_市场温度.html': 'temp',
    '看板03_资金流向.html': 'fund',
    '看板04_板块轮动.html': 'rotate',
    '看板07_期权波动率.html': 'option',
    '看板08_风险预警.html': 'risk',
  },
  PAGE_TASK_LABEL: {
    all: '全部数据', macro: '宏观指标', temp: '指数与温度', fund: '资金流与ETF',
    rotate: '行业轮动', option: '期权数据', risk: '个股与ETF风险',
  },
  refreshBtn() {
    if (document.getElementById('refreshBtn')) return;
    const file = (location.pathname.split('/').pop() || 'index.html');
    const task = this.PAGE_TASK[file] || 'all';
    const label = this.PAGE_TASK_LABEL[task] || '数据';
    const btn = document.createElement('button');
    btn.id = 'refreshBtn';
    btn.textContent = '⟳ 刷新本页';
    btn.title = `仅刷新本页所需数据：${label}`;
    btn.style.cssText = 'position:fixed;top:64px;right:20px;z-index:9999;padding:7px 14px;font-size:13px;font-weight:600;color:#fff;background:var(--accent);border:0;border-radius:6px;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.35);opacity:.92;transition:.15s';
    btn.onmouseenter = () => { btn.style.opacity = '1'; };
    btn.onmouseleave = () => { btn.style.opacity = '.92'; };
    const reset = () => { btn.disabled = false; btn.style.cursor = 'pointer'; btn.textContent = '⟳ 刷新本页'; };
    btn.onclick = async () => {
      btn.disabled = true; btn.style.cursor = 'wait';
      const t0 = Date.now();
      const tick = setInterval(() => {
        const s = Math.round((Date.now() - t0) / 1000);
        btn.textContent = `⟳ 刷新${label} ${s}s…`;
      }, 1000);
      btn.textContent = `⟳ 刷新${label} 0s…`;
      try {
        // 触发本页刷新（立即返回），随后轮询状态，避免长连接超时
        await fetch('/api/refresh?page=' + encodeURIComponent(task), { cache: 'no-store' });
        const poll = async () => {
          const r = await fetch('/api/refresh/status', { cache: 'no-store' });
          const j = await r.json();
          if (j.running) return setTimeout(poll, 2000);
          clearInterval(tick);
          const res = j.result || {};
          if (res.ok) { btn.textContent = '✓ 已刷新，重载中…'; location.reload(); }
          else { alert('刷新失败：' + (res.error || '未知错误')); reset(); }
        };
        setTimeout(poll, 1500);
      } catch (e) {
        clearInterval(tick);
        alert('刷新失败：' + e.message + '\n请确认通过 http://localhost:8899 访问并已启动服务。');
        reset();
      }
    };
    document.body.appendChild(btn);
  },
};
window.B = B;
