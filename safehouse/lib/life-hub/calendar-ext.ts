import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import { loadCharacters } from "@/lib/character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { sendLLMRequest } from "@/lib/chat-engine";
import { LIFE_HUB_UPDATED_EVENT, nowHHMM } from "./storage";

const DAY_MOOD_STICKERS_KEY = "safehouse_cal_day_stickers_v1";
const CAL_GEN_SETTINGS_KEY = "safehouse_cal_gen_settings_v1";
const CUSTOM_QUICK_EMOJIS_KEY = "safehouse_cal_quick_emojis_v1";

registerKvMigration(DAY_MOOD_STICKERS_KEY);
registerKvMigration(CAL_GEN_SETTINGS_KEY);
registerKvMigration(CUSTOM_QUICK_EMOJIS_KEY);

function emitUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LIFE_HUB_UPDATED_EVENT));
  }
}

export const BUSY_LEVEL_META: Record<
  0 | 1 | 2 | 3,
  { label: string; color: string; bg: string; desc: string }
> = {
  0: {
    label: "空闲",
    color: "#34c759",
    bg: "rgba(52, 199, 89, 0.12)",
    desc: "正常聊天，角色也可能主动找你；独处、休息、自由活动皆属此档。",
  },
  1: {
    label: "分神",
    color: "#ff9500",
    bg: "rgba(255, 149, 0, 0.12)",
    desc: "手头有事但能看手机，可能会晚一点回或回复简短。",
  },
  2: {
    label: "忙碌",
    color: "#ff2d55",
    bg: "rgba(255, 45, 85, 0.12)",
    desc: "专心执行任务/训练/开会中，发消息可能暂时无法立刻回复。",
  },
  3: {
    label: "休眠",
    color: "#5856d6",
    bg: "rgba(88, 86, 214, 0.12)",
    desc: "正在睡觉或深度休息，不会主动打扰你。",
  },
};

export const USER_BUSY_LEVEL_DESC: Record<0 | 1 | 2 | 3, string> = {
  0: "我有空，可以随时正常聊天，角色也可以主动来找我。",
  1: "手头有点事在做，但偶尔能抽空看一眼手机。",
  2: "正在专心上课、工作或忙正事，这段时间大概率没空看手机。",
  3: "正在睡觉或休息中，这段时间勿打扰。",
};

export type DayMoodReply = {
  id: string;
  text: string;
  time: string;
};

export type DayMoodRecord = {
  date: string; // YYYY-MM-DD
  /** 用户贴在日历格子里的任意 emoji 贴纸（支持多个） */
  emojis: string[];
  /** 用户当天心情文字 */
  userNote?: string;
  /** 角色看到用户心情笔记后给用户的留言 */
  charReplyToUser?: string;
  charReplyEmoji?: string;
  charReplyTime?: string;
  /** 角色自己的当天心情日记 */
  charNote?: string;
  charName?: string;
  charMoodEmoji?: string;
  charNoteTime?: string;
  /** 用户给角色心情日记的留言 */
  replies: DayMoodReply[];
  updatedAt: string;
};

export function loadAllDayMoods(): Record<string, DayMoodRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = kvGet(DAY_MOOD_STICKERS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, DayMoodRecord>) : {};
  } catch {
    return {};
  }
}

export function saveAllDayMoods(map: Record<string, DayMoodRecord>): void {
  if (typeof window === "undefined") return;
  kvSet(DAY_MOOD_STICKERS_KEY, JSON.stringify(map));
  emitUpdated();
}

export function upsertDayMood(
  date: string,
  patch: Partial<Omit<DayMoodRecord, "date" | "updatedAt">>,
): DayMoodRecord {
  const all = loadAllDayMoods();
  const prev = all[date] || {
    date,
    emojis: [],
    replies: [],
    updatedAt: new Date().toISOString(),
  };
  const next: DayMoodRecord = {
    ...prev,
    ...patch,
    date,
    updatedAt: new Date().toISOString(),
  };
  all[date] = next;
  saveAllDayMoods(all);
  return next;
}

export function toggleDayEmojiSticker(date: string, emoji: string): DayMoodRecord {
  const clean = emoji.trim();
  const all = loadAllDayMoods();
  const prev = all[date] || { date, emojis: [], replies: [], updatedAt: "" };
  const exists = prev.emojis.includes(clean);
  const nextEmojis = exists
    ? prev.emojis.filter(e => e !== clean)
    : [...prev.emojis, clean].slice(0, 6);
  return upsertDayMood(date, { emojis: nextEmojis });
}

export function addDayMoodReply(date: string, text: string): DayMoodRecord {
  const all = loadAllDayMoods();
  const prev = all[date] || { date, emojis: [], replies: [], updatedAt: "" };
  const reply: DayMoodReply = {
    id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    text: text.trim(),
    time: nowHHMM(),
  };
  return upsertDayMood(date, { replies: [...(prev.replies || []), reply] });
}

// ── Schedule Generation & Sudden Event Settings ────────────────

export type TravelPlan = {
  id: string;
  characterId: string;
  destination: string;
  startDate: string;
  endDate: string;
  note?: string;
};

export type CalendarGenSettings = {
  /** pregen_unlock: 预先生成全天后台隐藏到点解锁；realtime_step: 到点实时调 API 续写 */
  revealMode: "pregen_unlock" | "realtime_step";
  /** 1 / 2 / 3 小时，或 "random"（1.5~4 小时完全随机） */
  realtimeInterval: "1h" | "2h" | "3h" | "random";
  templatePreset: string;
  /** 日程生成预设提示词（可自定义或恢复默认） */
  customPromptPreset: string;
  autoGenerate: boolean;
  autoPeriod: "daily" | "weekly";
  autoTiming: "same_day" | "day_before";
  inviteMe: boolean;
  suddenEventsEnabled: boolean;
  suddenStyle: "daily" | "drama" | "humor" | "custom";
  suddenCustomStyle: string;
  suddenFrequency: "low" | "medium" | "high";
  suddenQuietStart: string;
  suddenQuietEnd: string;
  suddenTypes: string[];
  travelPlans: TravelPlan[];
};

export const DEFAULT_CALENDAR_PROMPT_PRESET = [
  "请严格贴合角色人设与真实生活逻辑安排这一天的日程，作息自然有留白，不要排成机械打卡表。",
  "每条日程简洁具体（含具体动作与一两句简短备注），像真实的日常手记。",
  "合理穿插不同忙碌状态：休息/独处/吃饭用空闲，常规琐事用分神，执行任务/训练/开会用忙碌，睡觉用休眠。",
  "不要编造角色没做过的大事，也不要替用户决定行程。",
].join("\n");

const DEFAULT_GEN_SETTINGS: CalendarGenSettings = {
  revealMode: "pregen_unlock",
  realtimeInterval: "random",
  templatePreset: "",
  customPromptPreset: DEFAULT_CALENDAR_PROMPT_PRESET,
  autoGenerate: true,
  autoPeriod: "daily",
  autoTiming: "same_day",
  inviteMe: true,
  suddenEventsEnabled: true,
  suddenStyle: "daily",
  suddenCustomStyle: "偶尔有日常轻松的小意外，偶尔也会有工作或临时突发状况",
  suddenFrequency: "medium",
  suddenQuietStart: "01:00",
  suddenQuietEnd: "07:00",
  suddenTypes: ["身体", "工作学业", "社交", "天气环境", "倒霉小事", "好运"],
  travelPlans: [],
};

export function loadCalendarGenSettings(): CalendarGenSettings {
  if (typeof window === "undefined") return { ...DEFAULT_GEN_SETTINGS };
  try {
    const raw = kvGet(CAL_GEN_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_GEN_SETTINGS };
    return { ...DEFAULT_GEN_SETTINGS, ...(JSON.parse(raw) as Partial<CalendarGenSettings>) };
  } catch {
    return { ...DEFAULT_GEN_SETTINGS };
  }
}

export function saveCalendarGenSettings(patch: Partial<CalendarGenSettings>): CalendarGenSettings {
  const next = { ...loadCalendarGenSettings(), ...patch };
  if (typeof window !== "undefined") {
    kvSet(CAL_GEN_SETTINGS_KEY, JSON.stringify(next));
    emitUpdated();
  }
  return next;
}

export const QUICK_EMOJI_PICKER = [
  "☀️", "🍃", "✨", "🍓", "🧸", "🍕", "☕", "🌙",
  "😜", "🥰", "🫧", "🌧️", "🔥", "🎉", "🎧", "🐾",
  "💐", "🍰", "⚡", "💤",
];

export function loadQuickEmojiSlots(): string[] {
  if (typeof window === "undefined") return [...QUICK_EMOJI_PICKER];
  try {
    const raw = kvGet(CUSTOM_QUICK_EMOJIS_KEY);
    if (!raw) return [...QUICK_EMOJI_PICKER];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(String);
  } catch { /* ignore */ }
  return [...QUICK_EMOJI_PICKER];
}

export function replaceQuickEmojiSlot(index: number, newEmoji: string): string[] {
  const slots = loadQuickEmojiSlots();
  const clean = newEmoji.trim();
  if (!clean || index < 0 || index >= slots.length) return slots;
  slots[index] = clean;
  if (typeof window !== "undefined") {
    kvSet(CUSTOM_QUICK_EMOJIS_KEY, JSON.stringify(slots));
    emitUpdated();
  }
  return slots;
}

/** 1. 让角色看到用户的当天心情笔记后，给用户留下一条回应留言 */
export async function generateCharacterReplyToUserNote(
  characterId: string,
  date: string,
): Promise<{ ok: boolean; error?: string }> {
  const char = loadCharacters().find(c => c.id === characterId);
  if (!char) return { ok: false, error: "未找到当前角色" };

  const bindings = loadBindingConfig();
  const slot = resolveBinding(bindings, characterId, "calendar");
  const configs = loadApiConfigs();
  const apiConfig =
    (slot.apiConfigId ? configs.find(c => c.id === slot.apiConfigId) : null) ||
    configs[0] ||
    null;
  if (!apiConfig || !apiConfig.apiKey) {
    return { ok: false, error: "请先在「设置 → API 预设」里配置可用的 API Key" };
  }

  const rec = loadAllDayMoods()[date];
  const emojisText = rec?.emojis?.length ? rec.emojis.join(" ") : "（未贴表情）";
  const noteText = rec?.userNote?.trim() || "（对方只贴了表情，没有写文字）";

  const systemPrompt = [
    `你是 ${char.name}。请完全保持你的人设、性格和说话口吻：`,
    char.persona || "",
    "任务：你刚看到对方在日历里写下的今天的心情笔记和贴的表情。",
    "请先从任意 Unicode Emoji 中自由挑 1 个最符合你此刻心境的 Emoji（不局限任何列表），再以第一人称写 1～2 句给对方的回应留言。",
    '仅输出严格 JSON：{"emoji":"...","reply":"..."}，不要输出多余说明。',
  ].join("\n");

  const userPrompt = `日期：${date}\n对方贴的表情：${emojisText}\n对方的心情笔记：${noteText}`;

  try {
    const res = await sendLLMRequest(
      apiConfig,
      null,
      [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      [],
      { characterName: char.name },
      { skipOutputRegex: true },
    );
    const raw = (res || "").trim();
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    let emoji = "✨";
    let reply = raw;
    if (start !== -1 && end > start) {
      try {
        const parsed = JSON.parse(raw.slice(start, end + 1)) as { emoji?: string; reply?: string };
        if (parsed.emoji?.trim()) emoji = parsed.emoji.trim();
        if (parsed.reply?.trim()) reply = parsed.reply.trim();
      } catch { /* fallback */ }
    }
    upsertDayMood(date, {
      charReplyToUser: reply,
      charReplyEmoji: emoji,
      charReplyTime: nowHHMM(),
      charName: char.name,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** 2. 让角色写下 TA 自己今天的心情日记（自由挑任意 Emoji + 第一人称） */
export async function generateCharacterMoodComment(
  characterId: string,
  date: string,
): Promise<{ ok: boolean; error?: string }> {
  const char = loadCharacters().find(c => c.id === characterId);
  if (!char) return { ok: false, error: "未找到当前角色" };

  const bindings = loadBindingConfig();
  const slot = resolveBinding(bindings, characterId, "calendar");
  const configs = loadApiConfigs();
  const apiConfig =
    (slot.apiConfigId ? configs.find(c => c.id === slot.apiConfigId) : null) ||
    configs[0] ||
    null;
  if (!apiConfig || !apiConfig.apiKey) {
    return { ok: false, error: "请先在「设置 → API 预设」里配置可用的 API Key" };
  }

  const rec = loadAllDayMoods()[date];
  const userHint = rec?.userNote?.trim() ? `\n（参考：对方今天的心情笔记是「${rec.userNote.trim()}」）` : "";

  const systemPrompt = [
    `你是 ${char.name}。请完全保持你的人设、性格和说话口吻：`,
    char.persona || "",
    "任务：写一条你自己在日历「情绪日记」里的今天的心情小记（2～3 句话，自然真实、像写给自己也像顺手碎碎念）。",
    "同时从任意 Unicode Emoji 中自由挑 1 个最代表你今天心情的 Emoji（不局限任何列表）。",
    '仅输出严格 JSON：{"emoji":"...","comment":"..."}，不要输出多余说明。',
  ].join("\n");

  const userPrompt = `日期：${date}，当前时间：${nowHHMM()}${userHint}`;

  try {
    const res = await sendLLMRequest(
      apiConfig,
      null,
      [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      [],
      { characterName: char.name },
      { skipOutputRegex: true },
    );
    const raw = (res || "").trim();
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    let emoji = "🌙";
    let comment = raw;
    if (start !== -1 && end > start) {
      try {
        const parsed = JSON.parse(raw.slice(start, end + 1)) as { emoji?: string; comment?: string };
        if (parsed.emoji?.trim()) emoji = parsed.emoji.trim();
        if (parsed.comment?.trim()) comment = parsed.comment.trim();
      } catch { /* fallback */ }
    }
    upsertDayMood(date, {
      charNote: comment,
      charName: char.name,
      charMoodEmoji: emoji,
      charNoteTime: nowHHMM(),
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
