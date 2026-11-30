// 事件看板 · 快照结构升级（离线，不调 Wind）
//
// 用途：Wind 额度不可用时，把既有快照升级到最新数据结构，让页面能展示新界面。
//   - 产业链变量：用 event-config.js 里的静态定义重建（含 what/direction/status/progress）
//   - 高相关个股：写入额度不足占位
//   - 行情 / 估值 / 新闻：保留快照里已有的真实数据，不覆盖
// 额度恢复后直接跑 build.mjs 即可用真实数据整体替换。
//
// 用法：node scripts/events/upgrade-snapshot.mjs
import { getStore, storageMode } from "../../api/_lib/short-emotion/store.js";
import { ALL_EVENTS, PHASES, EVENT_TYPES } from "../../api/_lib/short-emotion/event-config.js";
import { normalizeVariable, linkProgress } from "../../api/_lib/short-emotion/event-engine.js";

const store = getStore("cn");
const existing = await store.kvGet("event_board:latest");
const board = existing?.value;
if (!board?.cards?.length) {
  console.error("[upgrade] 未找到既有快照，请先跑一次 build.mjs");
  process.exit(1);
}
console.log(`[upgrade] 读取快照 ${board.day}，${board.cards.length} 个事件，存储模式=${storageMode()}`);

const byId = new Map(ALL_EVENTS.map((event) => [event.id, event]));
const cards = board.cards.map((card) => {
  const event = byId.get(card.id);
  if (!event) return card; // 用户登记事件不在配置里，原样保留
  const chain = (event.chain || []).map((link) => {
    const variables = (link.variables || []).map(normalizeVariable);
    return { name: link.name, variables, progress: linkProgress(variables) };
  });
  return {
    ...card,
    chain,
    // 验证信号同步为带量化指标的新结构
    watch: event.watch || card.watch || [],
    // 保留已有个股数据（若之前构建成功过），否则写占位
    stocks: card.stocks?.ok
      ? card.stocks
      : { ok: false, stocks: [], reason: "Wind 额度不足，个股数据待恢复", method: null, partial: false }
  };
});

const phaseOrder = { spread: 0, land: 1, expect: 2, verify: 3 };
cards.sort((a, b) => (phaseOrder[a.phase?.key] ?? 9) - (phaseOrder[b.phase?.key] ?? 9));

const upgraded = {
  ...board,
  cards,
  summary: {
    ...board.summary,
    total: cards.length,
    byPhase: PHASES.reduce((acc, phase) => {
      acc[phase.key] = cards.filter((card) => card.phase?.key === phase.key).length;
      return acc;
    }, {}),
    byType: Object.keys(EVENT_TYPES).reduce((acc, key) => {
      acc[key] = cards.filter((card) => card.type === key).length;
      return acc;
    }, {})
  },
  upgradedAt: new Date().toISOString(),
  upgradeNote: "结构升级（静态数据），行情/估值/新闻沿用上次真实快照"
};

await store.kvSet("event_board:latest", upgraded);
await store.kvSet(`event_board:day:${upgraded.day}`, upgraded);

const varCount = cards.reduce((sum, card) => sum + (card.chain || []).reduce((s, link) => s + link.variables.length, 0), 0);
const linkCount = cards.reduce((sum, card) => sum + (card.chain || []).length, 0);
console.log(`[upgrade] 完成：${cards.length} 事件 / ${linkCount} 环节 / ${varCount} 变量`);
for (const card of cards) {
  const withProgress = (card.chain || []).filter((link) => link.progress != null).length;
  console.log(`  · ${card.title} | ${card.phase?.label} | 环节 ${card.chain?.length ?? 0}（${withProgress} 个有进度）| 个股=${card.stocks?.ok ? "有" : "占位"}`);
}
console.log("[upgrade] 已写入 event_board:latest 与当日快照");
