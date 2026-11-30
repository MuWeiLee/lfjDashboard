// 事件看板 · 新闻自动发现
//
// 背景：Wind 的 financial_docs.get_financial_news 返回的是研报/资讯长文（data.items[].content），
// 不带结构化日期字段，因此不能靠「日期聚类」发现事件，只能靠：
//   1. 候选题材词（来自 event-config 已登记的题材 + 引擎的题材族词表）
//   2. 用题材词去新闻库检索，命中数量与强度作为「新闻热度」
//   3. 命中强 → 该题材有活跃新闻；同时从文本里抽取事件性动词（发布/量产/中标/突破…）
//
// 产出：newsSignals —— 每个候选题材的新闻热度、命中关键词、代表句、事件性信号。
// 用途：① 为已登记事件补充新闻证据；② 发现新题材（有热度但未登记事件）作为「候选事件」。
import { windCall, tables, objects } from "./engine.js";
import { detectThemeFamilies } from "./engine.js";

const waitFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 事件性动词：用于从新闻文本中识别「这是一次事件」而非泛泛分析
const EVENT_VERBS = [
  "发布", "量产", "投产", "下线", "中标", "签约", "获批", "批准", "落地", "启动",
  "突破", "首次", "实现", "开通", "开工", "交付", "装机", "并网", "定点",
  "出台", "印发", "召开", "审议通过", "列入", "纳入", "上调", "下调", "涨价", "提价"
];

// 强度词：出现说明事件量级较大
const STRENGTH_WORDS = ["首个", "首条", "首台", "全球领先", "国内首个", "重大突破", "历史性", "超预期", "翻倍", "大幅"];

// 负面词：命中则降权，避免把风险提示当成利好事件
const NEGATIVE_WORDS = ["不及预期", "下滑", "亏损", "减产", "取消", "延期", "失败", "下调评级", "风险提示"];

const clamp01 = (value) => Math.max(0, Math.min(1, value));

// 从长文中抽取包含事件动词的句子（去重、截断）
export function extractEventSentences(text, max = 3) {
  const plain = String(text || "").replace(/\s+/g, " ").trim();
  if (!plain) return [];
  const sentences = plain
    .split(/[。；\n]+/)
    .map((sentence) => sentence.trim())
    // 研报正文常带「一、」「1、」「---」等排版残留，先剥掉再判断
    .map((sentence) => sentence.replace(/^[-—\s]*(?:[一二三四五六七八九十]+、|\d+[、.．)）])\s*/, "").trim())
    .filter((sentence) => sentence.length >= 12);
  const scored = [];
  for (const sentence of sentences) {
    const verbs = EVENT_VERBS.filter((verb) => sentence.includes(verb));
    if (!verbs.length) continue;
    const strength = STRENGTH_WORDS.filter((word) => sentence.includes(word)).length;
    const negative = NEGATIVE_WORDS.filter((word) => sentence.includes(word)).length;
    const score = verbs.length * 2 + strength * 3 - negative * 4;
    if (score <= 0) continue;
    scored.push({ sentence: sentence.slice(0, 140), score, verbs, strength, negative });
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set();
  return scored
    .filter((item) => {
      const key = item.sentence.slice(0, 24);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, max);
}

// 单个题材的新闻检索与打分
export async function scanThemeNews(themeKeyword, { query, maxItems = 5 } = {}) {
  const searchTerm = query || themeKeyword;
  let items = [];
  try {
    const payload = await windCall("financial_docs", "get_financial_news", { query: searchTerm });
    items = (payload?.data?.items || []).slice(0, maxItems);
  } catch (error) {
    return {
      ok: false,
      keyword: themeKeyword,
      reason: String(error?.message || error),
      heat: 0,
      sentences: []
    };
  }
  if (!items.length) {
    return { ok: false, keyword: themeKeyword, reason: "无新闻", heat: 0, sentences: [] };
  }

  const joined = items.map((item) => item.content || "").join("\n");
  const sentences = extractEventSentences(joined, 3);
  const eventVerbHits = EVENT_VERBS.filter((verb) => joined.includes(verb)).length;
  const strengthHits = STRENGTH_WORDS.filter((word) => joined.includes(word)).length;
  const negativeHits = NEGATIVE_WORDS.filter((word) => joined.includes(word)).length;
  const themeMentions = (joined.match(new RegExp(themeKeyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length;

  // 新闻热度 0-100：用对数压缩，避免长研报把分数直接打满。
  // 权重：事件句（最多3条）40 + 事件动词丰富度 25 + 强度词 20 + 主题提及 15 - 负面词惩罚
  const sentenceScore = Math.min(sentences.length, 3) / 3 * 40;
  const verbScore = Math.min(eventVerbHits, 8) / 8 * 25;
  const strengthScore = Math.min(strengthHits, 3) / 3 * 20;
  const mentionScore = Math.min(themeMentions, 15) / 15 * 15;
  const penalty = Math.min(negativeHits, 3) * 8;
  const heat = Math.round(clamp01((sentenceScore + verbScore + strengthScore + mentionScore - penalty) / 100) * 100);

  return {
    ok: true,
    keyword: themeKeyword,
    items: items.length,
    chars: joined.length,
    heat,
    eventVerbs: eventVerbHits,
    strengthWords: strengthHits,
    negativeWords: negativeHits,
    sentences,
    families: detectThemeFamilies(joined)
  };
}

// 批量扫描候选题材（串行，Wind 有 QPS 限制）
export async function scanThemes(themeKeywords, { onProgress } = {}) {
  const results = [];
  for (const [index, keyword] of themeKeywords.entries()) {
    const result = await scanThemeNews(keyword);
    results.push(result);
    if (onProgress) onProgress(index + 1, themeKeywords.length, result);
    await waitFor(700);
  }
  results.sort((a, b) => b.heat - a.heat);
  return results;
}

// 发现候选事件：新闻有热度但尚未登记为事件
export function discoverCandidates(scanResults, registeredThemes) {
  const registered = new Set(registeredThemes.map((theme) => String(theme).replace(/产业链$/, "")));
  return scanResults
    .filter((item) => item.ok && item.heat >= 25)
    .filter((item) => !registered.has(String(item.keyword).replace(/产业链$/, "")))
    .map((item) => ({
      keyword: item.keyword,
      heat: item.heat,
      families: item.families,
      sentences: item.sentences,
      rationale: `新闻热度 ${item.heat}，命中事件动词 ${item.eventVerbs} 个、强度词 ${item.strengthWords} 个，尚未登记为跟踪事件`
    }));
}
