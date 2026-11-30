// 事件看板 · 候选事件一键登记
//
// 背景：新闻自动发现只产出「候选事件」（有热度但未登记），登记后才会进入正式跟踪。
// 登记结果写入 store 的 kv/event_registry.json，由 event-engine 在构建时合并进事件列表。
//
// 为什么不直接改 event-config.js：
//   线上是只读部署（github 存储模式），运行时无法写源码文件；
//   登记属于「用户数据」，与代码里的日历/产业链定义分开存放，重新部署也不会丢。
import { getStore } from "./store.js";
import { ALL_EVENTS } from "./event-config.js";

export const REGISTRY_KEY = "event_registry";

// 候选题材 → 题材指数。Wind 概念指数代码无法按名称可靠检索，
// 因此只登记已验证过的映射；未覆盖的题材需要用户显式提供指数代码。
export const THEME_INDEX_MAP = {
  "创新药": { indexCode: "8841415.WI", indexName: "创新药指数" },
  "脑机接口": { indexCode: "8841690.WI", indexName: "脑机接口指数" },
  "半导体设备": { indexCode: "8841246.WI", indexName: "半导体设备指数" },
  "储能": { indexCode: "884036.WI", indexName: "储能指数" },
  "商业航天": { indexCode: "8841681.WI", indexName: "商业航天指数" },
  "低空经济": { indexCode: "8841699.WI", indexName: "低空经济指数" },
  "光模块": { indexCode: "8841258.WI", indexName: "光模块指数" },
  "稀土": { indexCode: "8841298.WI", indexName: "稀土指数" },
  "人形机器人": { indexCode: "8841690.WI", indexName: "人形机器人指数" },
  "数据要素": { indexCode: "8841678.WI", indexName: "数据要素指数" },
  "量子计算": { indexCode: "8841701.WI", indexName: "量子计算指数" },
  "稳定币": { indexCode: "8841712.WI", indexName: "稳定币指数" }
};

const slug = (keyword) => `news-${String(keyword).replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, "")}`;

export async function readRegistry(store = getStore("cn")) {
  const entry = await store.kvGet(REGISTRY_KEY);
  const events = Array.isArray(entry?.value?.events) ? entry.value.events : [];
  return { events, updatedAt: entry?.updatedAt || null };
}

// 登记一个候选事件。返回 { ok, event } 或 { ok:false, reason }
export async function registerCandidate({ keyword, indexCode, indexName, type = "chain" }, store = getStore("cn")) {
  const theme = String(keyword || "").trim();
  if (!theme) return { ok: false, reason: "缺少题材名称" };

  const registry = await readRegistry(store);
  const id = slug(theme);
  if (ALL_EVENTS.some((event) => event.id === id) || registry.events.some((event) => event.id === id)) {
    return { ok: false, reason: `「${theme}」已登记为跟踪事件` };
  }

  const mapped = THEME_INDEX_MAP[theme] || {};
  const code = String(indexCode || mapped.indexCode || "").trim();
  if (!code) return { ok: false, reason: `「${theme}」缺少题材指数代码，请手动指定` };

  const event = {
    id,
    type,
    title: theme,
    theme,
    indexCode: code,
    indexName: String(indexName || mapped.indexName || `${theme}指数`),
    // 新闻发现的事件没有明确起点，以登记日作为生命周期起点
    startDate: new Date().toISOString().slice(0, 10),
    windowDays: 180,
    chain: [],
    watch: [],
    source: "news",
    registeredAt: new Date().toISOString()
  };

  const events = [...registry.events, event];
  await store.kvSet(REGISTRY_KEY, { events, updatedAt: new Date().toISOString() });
  return { ok: true, event };
}

export async function unregisterEvent(id, store = getStore("cn")) {
  const registry = await readRegistry(store);
  const events = registry.events.filter((event) => event.id !== id);
  if (events.length === registry.events.length) return { ok: false, reason: "未找到该登记事件" };
  await store.kvSet(REGISTRY_KEY, { events, updatedAt: new Date().toISOString() });
  return { ok: true };
}
