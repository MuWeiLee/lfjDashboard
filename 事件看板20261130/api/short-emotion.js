// 短线情绪工作台 — 页面接口（/cn A股、/tw 台股）
//
// GET  /api/short-emotion?market=cn|tw&resource=emotion|anomalies|history|news|fund-flow|etf-flow|status
//      读取定时任务写入数据分支的快照，不调用 Wind；CDN 缓存 2 分钟。带 fresh=1 时跳过缓存（刷新完成后读取）。
// GET  /api/short-emotion?market=cn|tw&resource=refresh-status
//      最近一次手动刷新任务的状态（排队中 / 获取中 / 完成）。
// POST /api/short-emotion?market=cn|tw&action=refresh
//      用户点「刷新」：触发 GitHub Actions 数据任务，真实调用 Wind MCP 并写入新快照。
import { readResource, runScheduledRefresh, buildEventCard, NotReadyError, normalizeMarket } from "./_lib/short-emotion/service.js";
import { requestRefresh, latestRefreshRun, githubToken } from "./_lib/short-emotion/github.js";
import { getStore } from "./_lib/short-emotion/store.js";
import { registerCandidate, unregisterEvent } from "./_lib/short-emotion/event-registry.js";

const RESOURCES = new Set(["emotion", "anomalies", "history", "news", "fund-flow", "etf-flow", "global-linkage", "limitup", "events", "status", "refresh-status"]);

// 本地模式（未配置 GITHUB_ACTIONS_TOKEN）下，最近一次「点击刷新」直接在本进程调用 Wind 取数。
// 记录完成态供前端轮询 refresh-status 收尾；进程重启后清空（下一次点击刷新会重建）。
let localRefreshState = { at: 0, ok: false };

/**
 * 触发一次真实刷新：
 * - 有 GITHUB_ACTIONS_TOKEN（线上 Vercel）→ 触发 GitHub Actions 数据任务；
 * - 无 token（本地预览）→ 当前进程直接跑 force 取数，写入本地 store。
 */
async function dispatchRefresh(market) {
  if (githubToken()) return requestRefresh(market);
  const started = Date.now();
  const output = await runScheduledRefresh({ force: true, market });
  const ok = !(output.status === "error" && !(output.ran || []).length);
  localRefreshState = { at: Date.now(), ok };
  // 盘后收缩（当日已有收盘快照时仅更新新闻）通过 skipped 告诉前端，避免误以为行情已刷新。
  const skipped = (output.skipped || []).filter((item) => !item.startsWith("cleanup"));
  return {
    dispatched: true,
    requestedAt: new Date(started).toISOString(),
    mode: "local",
    ok,
    ran: output.ran || [],
    skipped,
    errors: (output.errors || []).slice(0, 10)
  };
}

function fail(res, error) {
  const notReady = error instanceof NotReadyError;
  const code = notReady ? "not_ready" : error?.code || "server_error";
  res.setHeader("Cache-Control", notReady ? "public, max-age=0, s-maxage=60" : "no-store");
  res.status(notReady ? 503 : error?.statusCode || 500).json({ error: error instanceof Error ? error.message : String(error), code });
}

// 事件看板快照的排序/汇总口径与 scripts/events/build.mjs 保持一致
const PHASE_ORDER = { spread: 0, land: 1, expect: 2, verify: 3 };
function summarizeCards(cards) {
  return {
    total: cards.length,
    byPhase: ["expect", "land", "spread", "verify"].reduce((acc, key) => {
      acc[key] = cards.filter((card) => card.phase.key === key).length;
      return acc;
    }, {}),
    byType: ["meeting", "policy", "tech", "chain"].reduce((acc, key) => {
      acc[key] = cards.filter((card) => card.type === key).length;
      return acc;
    }, {})
  };
}

/**
 * 候选事件一键登记 / 取消登记。
 * 登记后立刻构建该事件卡片并入快照，页面下一次请求即可看到；
 * 取消登记则从快照移除该卡并退回候选。
 */
async function handleEventRegistry(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const action = req.query?.action;
  const store = getStore("cn");
  const board = (await store.kvGet("event_board:latest"))?.value || null;
  // 本地 dev-server 传的是原始字符串，Vercel 传的是已解析对象
  let body = req.body;
  if (typeof body === "string") {
    try { body = body ? JSON.parse(body) : {}; } catch { body = {}; }
  }
  body = body || {};

  if (action === "unregister-event") {
    const id = String(body.id || "").trim();
    const result = await unregisterEvent(id, store);
    if (!result.ok) { res.status(404).json(result); return; }
    if (board) {
      const kept = (board.cards || []).filter((card) => card.id !== id);
      const next = { ...board, cards: kept, summary: { ...summarizeCards(kept), candidates: (board.candidates || []).length } };
      await store.kvSet("event_board:latest", next);
      await store.kvSet(`event_board:day:${next.day}`, next);
    }
    res.status(200).json({ ok: true, id });
    return;
  }

  // register-event
  const result = await registerCandidate(body, store);
  if (!result.ok) { res.status(400).json(result); return; }

  // 立即可见：构建卡片并入快照。构建失败不影响登记本身，等下次全量构建补齐。
  if (board) {
    try {
      const card = await buildEventCard(result.event);
      const kept = (board.cards || []).filter((item) => item.id !== card.id);
      const cards = [...kept, card].sort((a, b) => (PHASE_ORDER[a.phase.key] ?? 9) - (PHASE_ORDER[b.phase.key] ?? 9));
      const candidates = (board.candidates || []).filter((item) => item.keyword !== result.event.theme);
      const next = { ...board, cards, candidates, summary: { ...summarizeCards(cards), candidates: candidates.length } };
      await store.kvSet("event_board:latest", next);
      await store.kvSet(`event_board:day:${next.day}`, next);
      res.status(200).json({ ok: true, event: result.event, card });
      return;
    } catch (error) {
      res.status(200).json({ ok: true, event: result.event, warning: `已登记，但卡片构建失败：${error?.message || error}` });
      return;
    }
  }
  res.status(200).json({ ok: true, event: result.event, warning: "已登记，等待下次快照构建后出现在看板" });
}

export default async function handler(req, res) {
  let market;
  try {
    market = normalizeMarket(req.query?.market);
  } catch {
    res.status(404).json({ error: "市场不存在" });
    return;
  }

  if (req.method === "POST") {
    const action = req.query?.action;
    if (action === "register-event" || action === "unregister-event") {
      try {
        await handleEventRegistry(req, res);
      } catch (error) {
        fail(res, error);
      }
      return;
    }
    if (action !== "refresh") {
      res.status(404).json({ error: "接口不存在" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    try {
      res.status(202).json({ market, ...(await dispatchRefresh(market)) });
    } catch (error) {
      fail(res, error);
    }
    return;
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const resource = String(req.query?.resource || "emotion");
  if (!RESOURCES.has(resource)) {
    res.status(404).json({ error: "接口不存在" });
    return;
  }

  if (resource === "refresh-status") {
    res.setHeader("Cache-Control", "no-store");
    if (!githubToken()) {
      // 本地模式：没有 GitHub 任务可查。返回最近一次本地刷新的完成态（10 分钟内），让前端收尾读新快照。
      const fresh = localRefreshState.at > 0 && Date.now() - localRefreshState.at < 10 * 60_000;
      res.status(200).json({
        market,
        configured: false,
        mode: "local",
        run: fresh
          ? { id: "local", status: "completed", conclusion: localRefreshState.ok ? "success" : "failure", created_at: new Date(localRefreshState.at - 60_000).toISOString(), updated_at: new Date(localRefreshState.at).toISOString(), run_started_at: new Date(localRefreshState.at - 60_000).toISOString() }
          : null
      });
      return;
    }
    try {
      res.status(200).json({ market, configured: true, run: await latestRefreshRun(market) });
    } catch (error) {
      fail(res, error);
    }
    return;
  }

  const fresh = req.query?.fresh === "1";
  try {
    const payload = await readResource(resource, market, { fresh });
    res.setHeader("Cache-Control", resource === "status" || fresh
      ? "no-store"
      : "public, max-age=0, s-maxage=120, stale-while-revalidate=600");
    res.status(200).json(payload);
  } catch (error) {
    fail(res, error);
  }
}
