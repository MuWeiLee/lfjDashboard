// 事件看板 · 快照构建（日频盘后）
//
// 用法：
//   node --env-file=.env scripts/events/build.mjs
//   node --env-file=.env scripts/events/build.mjs --ids=ai-compute,fusion
//
// 写入 store：kv/event_board_latest.json + kv/event_board_day_<day>.json
// 与涨停工作台一致：latest 供页面读取，day 快照保留历史进程。
import { buildAllEvents } from "../../api/_lib/short-emotion/event-engine.js";
import { getStore, storageMode } from "../../api/_lib/short-emotion/store.js";

const args = process.argv.slice(2);
const idsArg = args.find((arg) => arg.startsWith("--ids="));
const filterIds = idsArg ? idsArg.slice("--ids=".length).split(",").map((s) => s.trim()).filter(Boolean) : null;

const started = Date.now();
console.log(`[events] 开始构建，存储模式=${storageMode()}${filterIds ? `，仅 ${filterIds.join(",")}` : ""}`);

const store = getStore("cn");
// 传入 store 以便合并用户一键登记的新闻事件（kv/event_registry.json）
const board = await buildAllEvents({ filterIds, store });
console.log(`[events] 完成 ${board.cards.length} 个事件，耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`);
if (board.errors.length) console.log(`[events] 错误 ${board.errors.length} 条：\n  ${board.errors.join("\n  ")}`);

for (const card of board.cards) {
  const v = card.valuation;
  const q = card.quote;
  console.log(
    `  · ${card.title} | 阶段=${card.phase.label} | 指数=${q.ok ? `${q.changePct}%` : "无行情"}` +
    ` | PE中位=${v.peMedian ?? "-"} 分位=${v.pePercentile ?? "-"}% ${v.level.label}` +
    ` | 新闻热度=${card.news?.heat ?? "-"} 事件句=${card.news?.sentences?.length ?? 0}`
  );
}
if (board.candidates.length) {
  console.log(`[events] 候选事件 ${board.candidates.length} 个（新闻发现，未登记）：`);
  for (const item of board.candidates) {
    console.log(`  + ${item.keyword} | 热度=${item.heat} | ${item.sentences[0]?.sentence?.slice(0, 40) || ""}`);
  }
}

if (!board.cards.length) {
  console.error("[events] 无任何事件构建成功，不写盘");
  process.exit(1);
}

// 单事件补跑（--ids）时与既有快照合并，避免覆盖全量；全量构建则整体替换。
let finalBoard = board;
if (filterIds) {
  const existing = await store.kvGet("event_board:latest");
  const oldCards = existing?.value?.cards || [];
  const merged = new Map(oldCards.map((card) => [card.id, card]));
  for (const card of board.cards) merged.set(card.id, card);
  const cards = [...merged.values()];
  const phaseOrder = { spread: 0, land: 1, expect: 2, verify: 3 };
  cards.sort((a, b) => (phaseOrder[a.phase.key] ?? 9) - (phaseOrder[b.phase.key] ?? 9));
  finalBoard = {
    ...board,
    cards,
    summary: {
      total: cards.length,
      byPhase: ["expect", "land", "spread", "verify"].reduce((acc, key) => {
        acc[key] = cards.filter((card) => card.phase.key === key).length;
        return acc;
      }, {}),
      byType: ["meeting", "policy", "tech", "chain"].reduce((acc, key) => {
        acc[key] = cards.filter((card) => card.type === key).length;
        return acc;
      }, {}),
      candidates: board.candidates.length
    }
  };
  console.log(`[events] 合并后共 ${cards.length} 个事件`);
}

await store.kvSet("event_board:latest", finalBoard);
await store.kvSet(`event_board:day:${finalBoard.day}`, finalBoard);
console.log(`[events] 已写入 kv/event_board_latest.json 与 kv/event_board_day_${finalBoard.day}.json`);
