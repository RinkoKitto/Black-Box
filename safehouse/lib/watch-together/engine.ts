import type { Character } from "@/lib/character-types";
import { loadApiConfigs, loadBindingConfig } from "@/lib/settings-storage";
import { determineBaseUrl } from "@/lib/api-helpers";
import { httpFetch } from "@/lib/native-http";
import type { WatchChatMessage, WatchSession } from "./types";
import { formatTimeSec } from "./parser";

export type WatchReplyItem = {
  characterId: string;
  characterName: string;
  text: string;
  danmaku?: string;
};

function resolveChatApi() {
  const configs = loadApiConfigs();
  const bindings = loadBindingConfig();
  const mainId = bindings.globalDefaults?.apiConfigId;
  const chosen = (mainId && configs.find(c => c.id === mainId)) || configs[0];
  if (!chosen || !chosen.apiKey?.trim()) {
    throw new Error("请先在「设置 → API 预设」中配置可用的主 API");
  }
  return chosen;
}

function extractJsonArray(raw: string): Array<{ name?: string; text?: string; danmaku?: string }> | null {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = trimmed.indexOf("[");
  const end = trimmed.lastIndexOf("]");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1));
      if (Array.isArray(parsed)) return parsed;
    } catch { /* fallback */ }
  }
  return null;
}

export async function generateWatchReply(params: {
  session: WatchSession;
  characters: Character[];
  userText?: string;
  videoTimeSec: number;
  recentSubtitles?: string;
  frameDataUrl?: string | null;
  mode: "user_chat" | "ask" | "auto";
}): Promise<WatchReplyItem[]> {
  const { session, characters, userText, videoTimeSec, recentSubtitles, frameDataUrl, mode } = params;
  if (characters.length === 0) throw new Error("请至少选择一位陪看角色");

  const api = resolveChatApi();
  const baseUrl = determineBaseUrl(api);
  const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl.replace(/\/+$/, "")}/chat/completions`;

  const charDescriptions = characters
    .map(c => `- 名字：${c.name}\n  人设摘要：${(c.briefPersona || c.persona || "性格自然真实").slice(0, 360)}`)
    .join("\n");

  const spoilerRule = session.hasWatched
    ? "你以前看过这部片，可以自然地说「等下这段很好看」或给出轻微期待感，但绝不要提前剧透核心大转折。"
    : "你是第一次和用户一起看这部片，绝对不要剧透后面的剧情，只根据当前看到的画面、台词和已知片名自然反应。";

  const multiCharRule = characters.length > 1
    ? `当前有 ${characters.length} 位角色坐在一起陪看。请只输出 JSON 数组，让其中 1～${Math.min(characters.length, 3)} 位最适合接话的角色发言，格式：[{"name":"角色名","text":"聊天框里说的话(1-3句自然口语)","danmaku":"可选的一句简短弹幕(<=18字)"}]`
    : `当前只有 1 位角色「${characters[0].name}」陪看。请只输出 JSON 数组（含 1 个对象）：[{"name":"${characters[0].name}","text":"聊天框里说的话(1-3句自然口语)","danmaku":"可选的一句简短弹幕(<=18字)"}]`;

  const systemPrompt = [
    "你正在私人放映厅里陪用户一起看电影/视频，像真实坐在旁边一边看一边随口聊那样自然互动。",
    `当前片名：《${session.title}》`,
    `当前播放进度：${formatTimeSec(videoTimeSec)}`,
    `剧透规则：${spoilerRule}`,
    "【在场角色】",
    charDescriptions,
    "【输出要求】",
    multiCharRule,
    "不要输出多余解释或 markdown 之外的废话，保持角色本人语气，简短鲜活。",
  ].join("\n");

  const recentHistory = session.messages.slice(-8).map((m: WatchChatMessage) => {
    const who = m.role === "user" ? "用户" : (m.characterName || "角色");
    return `[${formatTimeSec(m.videoTimeSec)}] ${who}: ${m.text}`;
  }).join("\n");

  const promptParts: string[] = [];
  if (recentSubtitles) {
    promptParts.push(`【最近台词字幕】\n${recentSubtitles}`);
  }
  if (recentHistory) {
    promptParts.push(`【刚才放映厅里的聊天】\n${recentHistory}`);
  }
  if (mode === "user_chat" && userText) {
    promptParts.push(`【用户刚刚对你说】\n${userText}`);
  } else if (mode === "ask") {
    promptParts.push("【提示】用户按了「问问 TA」，想听听你对现在这一幕/当前进度的看法或吐槽。");
  } else {
    promptParts.push("【提示】影片正在播放，请你顺着当前画面或台词随口发一句自然的弹幕或小声吐槽。");
  }

  const userTextPayload = promptParts.join("\n\n");
  const userContent = frameDataUrl
    ? [
        { type: "text", text: userTextPayload },
        { type: "image_url", image_url: { url: frameDataUrl, detail: "low" } },
      ]
    : userTextPayload;

  const res = await httpFetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${api.apiKey}`,
    },
    body: JSON.stringify({
      model: api.defaultModel || "gpt-4o-mini",
      temperature: 0.85,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userContent },
      ],
    }),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`API 请求失败（HTTP ${res.status}）：${rawText.slice(0, 160)}`);
  }

  const json = JSON.parse(rawText) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content?.trim() || "";
  if (!content) throw new Error("模型未返回内容");

  const parsed = extractJsonArray(content);
  if (parsed && parsed.length > 0) {
    const replies: WatchReplyItem[] = [];
    for (const item of parsed) {
      const text = (item.text || "").trim();
      if (!text) continue;
      const matchedChar =
        characters.find(c => c.name === item.name) ||
        characters.find(c => item.name && c.name.toLowerCase().includes(item.name.toLowerCase())) ||
        characters[0];
      replies.push({
        characterId: matchedChar.id,
        characterName: matchedChar.name,
        text,
        danmaku: (item.danmaku || "").trim().slice(0, 24) || undefined,
      });
    }
    if (replies.length > 0) return replies;
  }

  // Fallback if model replied in plain text
  const first = characters[0];
  return [{
    characterId: first.id,
    characterName: first.name,
    text: content,
    danmaku: content.slice(0, 18),
  }];
}

export async function generateWatchMemoryCard(params: {
  session: WatchSession;
  characters: Character[];
  videoTimeSec: number;
}): Promise<string> {
  const { session, characters, videoTimeSec } = params;
  const charNames = characters.map(c => c.name).join("、") || "TA";
  const progress = formatTimeSec(videoTimeSec || session.lastPositionSec);
  const dateStr = new Date().toLocaleDateString("zh-CN");

  const fallbackText = session.messages.length > 0
    ? `${dateStr}，和${charNames}一起在放映厅看了《${session.title}》（看到 ${progress}），边看边聊了 ${session.messages.length} 句。印象较深的一句：「${session.messages[session.messages.length - 1].text.slice(0, 60)}」。`
    : `${dateStr}，和${charNames}一起在放映厅看了《${session.title}》（看到 ${progress}）。`;

  try {
    const api = resolveChatApi();
    const baseUrl = determineBaseUrl(api);
    const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const chatSnippet = session.messages
      .slice(-16)
      .map(m => `[${formatTimeSec(m.videoTimeSec)}] ${m.role === "user" ? "用户" : (m.characterName || "角色")}: ${m.text}`)
      .join("\n");

    const res = await httpFetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${api.apiKey}`,
      },
      body: JSON.stringify({
        model: api.defaultModel || "gpt-4o-mini",
        temperature: 0.4,
        messages: [
          {
            role: "system",
            content:
              "你是长期记忆整理助手。请根据给定的共同观影记录，提炼成一条简洁、真实、温暖的长期记忆卡（60~140字），记录日期、片名、一起看的氛围和聊到印象最深的点。绝不编造对话里没发生的情节，只输出记忆正文。",
          },
          {
            role: "user",
            content: `日期：${dateStr}\n片名：《${session.title}》\n进度：${progress}\n陪看角色：${charNames}\n观影聊天记录：\n${chatSnippet || "（安静一起看，未发文字）"}`,
          },
        ],
      }),
    });
    if (!res.ok) return fallbackText;
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const summary = json.choices?.[0]?.message?.content?.trim();
    return summary || fallbackText;
  } catch {
    return fallbackText;
  }
}
