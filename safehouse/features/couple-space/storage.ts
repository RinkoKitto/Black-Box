"use client";

import { kvGet, kvSet } from "@/lib/kv-db";
import { emitAppEvent } from "@/lib/core/event-bus";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatMessages, loadChatSessions } from "@/lib/chat-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { sendLLMRequest } from "@/lib/chat-engine";
import { loadCallHistory } from "@/features/phone-call/call-history-store";
import {
  EASTER_EGG_LEVELS,
  type AnniversaryItem,
  type CollectedMoment,
  type CoupleSpaceRecord,
  type ExchangeDiarySettings,
  type StoryAchievement,
} from "./types";

const STORAGE_KEY = "safehouse_couple_space_v1";
export const COUPLE_SPACE_UPDATED_EVENT = "safehouse-couple-space-updated";
export const ACHIEVEMENT_UNLOCKED_EVENT = "safehouse-achievement-unlocked";

export const DEFAULT_DIARY_SETTINGS: ExchangeDiarySettings = {
  minWords: 300,
  maxWords: 1200,
  styleHint: "用中文写，口吻自然贴合人设，像写给彼此的私密日记。",
  injectToChat: true,
  injectCount: 5,
  injectMaxChars: 120,
  autoWriteEnabled: true,
  autoWriteHour: 23,
  manualSubmitDraft: false,
};

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Exact local calendar days without +1 offset */
export function calcExactDays(startDateStr: string): number {
  const m = startDateStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return 0;
  const startUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((todayUtc - startUtc) / 86400000));
}

/** Days until next occurrence (or days since if one-time past event) */
export function calcAnniversaryCountdown(item: AnniversaryItem): {
  days: number;
  label: "AWAITING" | "TODAY" | "PASSED";
  nextDateStr: string;
} {
  const m = item.date.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return { days: 0, label: "TODAY", nextDateStr: item.date };
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

  if (!item.repeatYearly) {
    const targetUtc = Date.UTC(year, month - 1, day);
    const diff = Math.round((targetUtc - todayUtc) / 86400000);
    if (diff === 0) return { days: 0, label: "TODAY", nextDateStr: item.date };
    if (diff > 0) return { days: diff, label: "AWAITING", nextDateStr: item.date };
    return { days: Math.abs(diff), label: "PASSED", nextDateStr: item.date };
  }

  let nextYear = now.getFullYear();
  let targetUtc = Date.UTC(nextYear, month - 1, day);
  if (targetUtc < todayUtc) {
    nextYear += 1;
    targetUtc = Date.UTC(nextYear, month - 1, day);
  }
  const diff = Math.round((targetUtc - todayUtc) / 86400000);
  const nextDateStr = `${nextYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return {
    days: diff,
    label: diff === 0 ? "TODAY" : "AWAITING",
    nextDateStr,
  };
}

function createEmptyRecord(characterId: string): CoupleSpaceRecord {
  return {
    characterId,
    kind: "恋爱",
    startDate: todayIso(),
    collectedMoments: [],
    anniversaries: [],
    storyAchievements: [],
    agreedTasks: [],
    dailyCounts: {},
    challenges: [],
    easterEggs: {},
    wishes: [],
    gifts: [],
    diaries: [],
    diarySettings: { ...DEFAULT_DIARY_SETTINGS },
    letters: [
      {
        id: "letter_welcome",
        from: "postman",
        prompt: "如果时光信箱在十年后开启，你最希望现在的彼此保留什么特质？",
        date: todayIso(),
        createdAt: Date.now(),
      },
    ],
    extraBondXp: 0,
  };
}

function loadAllRecords(): Record<string, CoupleSpaceRecord> {
  const raw = kvGet(STORAGE_KEY);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, CoupleSpaceRecord>;
  } catch {
    return {};
  }
}

function saveAllRecords(map: Record<string, CoupleSpaceRecord>): void {
  kvSet(STORAGE_KEY, JSON.stringify(map));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(COUPLE_SPACE_UPDATED_EVENT));
  }
}

export function loadCoupleSpace(characterId: string): CoupleSpaceRecord {
  const all = loadAllRecords();
  const found = all[characterId];
  if (!found) return createEmptyRecord(characterId);
  return {
    ...createEmptyRecord(characterId),
    ...found,
    diarySettings: { ...DEFAULT_DIARY_SETTINGS, ...(found.diarySettings || {}) },
  };
}

export const BONDS = { 恋爱:"恋人，相互珍惜", 友情:"朋友，平等自在，不使用恋爱称谓", 亲情:"家人，关心彼此，不使用恋爱称谓" } as const;
export function switchBond(id:string, kind:keyof typeof BONDS, detached=false) {
  const all=loadAllRecords();
  const current=loadCoupleSpace(id);
  const prev=current.kind || "恋爱";
  if (prev===kind && !current.detached && !detached && all[id]) return;
  const now=Date.now();
  if(!current.detached && (prev!==kind || detached)){
    current.periods=[...(current.periods||[]),[current.since||0,now]];
  }
  if(prev!==kind){
    all[JSON.stringify([id,prev])]=current;
    all[id]={...(all[JSON.stringify([id,kind])] || createEmptyRecord(id)),since:now,kind,detached};
    delete all[JSON.stringify([id,kind])];
  } else all[id]={...current,kind,detached,since:current.detached?now:current.since};
  saveAllRecords(all);
}
export function lockReason(rec:CoupleSpaceRecord) {
  if(rec.detached) return "空间已解除";
  if(rec.unlock==="days" && calcExactDays(rec.startDate)<7) return "相伴满 7 天后解锁";
  if(rec.unlock==="pledge" && !rec.pledge?.trim()) return "请在空间设定中写下约定书";
  return "";
}
function bondDescription(record:CoupleSpaceRecord) {
  const kind=record.kind || "恋爱";
  return kind+" · "+BONDS[kind]+(record.position ? "（"+record.position+"）":"");
}

export function updateCoupleSpace(
  characterId: string,
  updater: (prev: CoupleSpaceRecord) => CoupleSpaceRecord,
): CoupleSpaceRecord {
  const all = loadAllRecords();
  const prev = loadCoupleSpace(characterId);
  const next = updater(prev);
  all[characterId] = next;
  saveAllRecords(all);
  return next;
}

export function addCollectedMoment(
  characterId: string,
  input: Omit<CollectedMoment, "id" | "createdAt">,
): CollectedMoment {
  const item: CollectedMoment = {
    id: `cm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    ...input,
  };
  updateCoupleSpace(characterId, prev => ({
    ...prev,
    collectedMoments: [item, ...prev.collectedMoments],
  }));
  return item;
}

export function unlockStoryAchievement(
  characterId: string,
  title: string,
  desc: string,
): StoryAchievement {
  const item: StoryAchievement = {
    id: `ach_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: title.trim(),
    desc: desc.trim(),
    unlockedAt: todayIso(),
  };
  updateCoupleSpace(characterId, prev => {
    if (prev.storyAchievements.some(a => a.title === item.title)) return prev;
    return {
      ...prev,
      storyAchievements: [item, ...prev.storyAchievements],
    };
  });
  if (typeof window !== "undefined") {
    const charName = loadCharacters().find(c => c.id === characterId)?.name || "TA";
    emitAppEvent("safehouse-achievement-unlocked", {
      id: item.id,
      title: `${charName} · ${item.title}`,
      description: item.desc,
    });
  }
  return item;
}

export function addAnniversaryItem(
  characterId: string,
  input: Omit<AnniversaryItem, "id">,
): AnniversaryItem {
  const title = input.title.trim();
  const date = input.date.trim();
  const existing = loadCoupleSpace(characterId).anniversaries.find(
    (a) => a.title === title && a.date === date,
  );
  if (existing) return existing;
  const item: AnniversaryItem = {
    id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    date,
    repeatYearly: input.repeatYearly,
    note: input.note?.trim() || undefined,
  };
  updateCoupleSpace(characterId, (prev) => ({
    ...prev,
    anniversaries: [item, ...prev.anniversaries],
  }));
  return item;
}

function toLocalIso(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 只读统计当前角色的真实聊天与通话活跃度，驱动 13 项固定羁绊任务进度（零侵入 chat-room） */
export function computeLiveFixedTaskCounts(
  characterId: string,
  record: CoupleSpaceRecord,
): Record<string, number> {
  const today = todayIso();
  const nowMs = Date.now();
  const weekCutoffMs = nowMs - 7 * 86_400_000;
  const counts: Record<string, number> = {};

  try {
    const sessions = loadChatSessions().filter((s) => !s.isGroup && s.contactId === characterId);
    const belongs = (ts:number) => (!record.detached && ts >= (record.since || 0))
        || record.periods?.some(([start,end])=>ts>=start && ts<end);
    const msgs = sessions.flatMap((s) => loadChatMessages(s.id)).filter(m =>
      (m.role==="user" || m.role==="assistant") && !m.isRetracted && m.status!=="failed" &&
      m.status!=="rejected" && belongs(Date.parse(m.createdAt)));

    let todayChat = 0;
    let todayMorning = 0;
    let todayGoodnight = 0;
    let todayPhoto = 0;
    let weekGift = 0;
    const goodnightDays = new Set<string>();
    const activeDays = new Set<string>();

    for (const m of msgs) {
      const ts = Date.parse(m.createdAt || "");
      const dayIso = toLocalIso(m.createdAt || "");
      if (dayIso) activeDays.add(dayIso);
      const text = m.content || "";

      if (dayIso === today) {
        todayChat += 1;
        if (/早安|早上好|早呀|good\s*morning/i.test(text)) todayMorning += 1;
        if (/晚安|睡啦|去睡了|good\s*night/i.test(text)) todayGoodnight += 1;
        if (m.mediaType === "image" || (m.mediaType === "media_file" && m.mediaData?.fileType === "image")) {
          todayPhoto += 1;
        }
      }
      if (!Number.isNaN(ts) && ts >= weekCutoffMs) {
        if (m.mediaType === "gift") weekGift += 1;
        if (/晚安|good\s*night/i.test(text) && dayIso) goodnightDays.add(dayIso);
      }
    }

    // 礼物盒里近 7 天新增也计入周送礼
    for (const g of record.gifts) {
      const ts = Date.parse(g.date || "");
      if (!Number.isNaN(ts) && ts >= weekCutoffMs) weekGift += 1;
    }

    // 通话记录近 7 天统计
    const calls = loadCallHistory(characterId).filter((c) => {
      const ts = Date.parse(c.createdAt || "");
      return !Number.isNaN(ts) && ts >= weekCutoffMs && belongs(ts) && c.endedBy !== "declined";
    });
    const weekCalls = calls.length;
    const weekVideoCalls = calls.filter((c) => c.mode === "video").length;

    // 连续聊天天数（截至今天或昨天）
    let streak = 0;
    const cursor = new Date();
    if (!activeDays.has(toLocalIso(cursor))) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (activeDays.has(toLocalIso(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
      if (streak >= 365) break;
    }

    counts.chat_20 = todayChat;
    counts.chat_40 = todayChat;
    counts.morning = todayMorning;
    counts.goodnight = todayGoodnight;
    counts.photo = todayPhoto;
    counts.gift_week = weekGift;
    counts.video_week = weekVideoCalls;
    counts.call_3_week = weekCalls;
    counts.goodnight_5_week = goodnightDays.size;
    counts.streak_7 = streak;
    counts.streak_30 = streak;
    counts.story_3 = record.storyAchievements.length;
  } catch (err) {
    console.warn("[羁绊] 任务读取失败",err);
    counts.story_3 = record.storyAchievements.length;
  }

  return counts;
}

export type BondBreakdown = {
  totalXp: number;
  level: number;
  inLevelXp: number;
  needXp: number;
  rows: Array<{ label: string; detail: string; xp: number }>;
};

export function calcBondBreakdown(record: CoupleSpaceRecord): BondBreakdown {
  const days = calcExactDays(record.startDate);
  const momentsXp = record.collectedMoments.length * 10;
  const giftsXp = record.gifts.length * 20;
  const annivXp = record.anniversaries.length * 50;
  const lettersXp = record.letters.filter(l => l.userReply || l.charReply).length * 15;
  const diaryXp = record.diaries.filter(d => !d.draft).length * 10;
  const daysXp = days * 2;
  const agreedXp = record.agreedTasks.reduce(
    (sum, t) => sum + t.userDoneKeys.length * t.xp + t.charDoneKeys.length * Math.round(t.xp / 2),
    0,
  );
  const challengeXp = record.challenges.reduce((sum, c) => sum + (c.xpEarned || 0), 0);
  const randomXp = record.randomTask?.completed ? record.randomTask.xp : 0;
  const storyXp = record.storyAchievements.length * 30;
  const extraXp = record.extraBondXp || 0;

  const rows = [
    { label: "牵绊时光收藏", detail: `${record.collectedMoments.length} × 10`, xp: momentsXp },
    { label: "礼物与信物", detail: `${record.gifts.length} × 20`, xp: giftsXp },
    { label: "纪念日", detail: `${record.anniversaries.length} × 50`, xp: annivXp },
    { label: "时光信箱问答", detail: `${record.letters.filter(l => l.userReply || l.charReply).length} × 15`, xp: lettersXp },
    { label: "交换日记", detail: `${record.diaries.filter(d => !d.draft).length} × 10`, xp: diaryXp },
    { label: "相伴的天数", detail: `${days} × 2`, xp: daysXp },
    { label: "约好任务与日常", detail: "按任务点数", xp: agreedXp + extraXp },
    { label: "剧情成就", detail: `${record.storyAchievements.length} × 30`, xp: storyXp },
    { label: "随机任务", detail: "每日一个", xp: randomXp },
    { label: "挑战", detail: "按 TA 打的分", xp: challengeXp },
  ];

  const totalXp = rows.reduce((s, r) => s + r.xp, 0);
  const level = Math.floor(totalXp / 200) + 1;
  const inLevelXp = totalXp % 200;
  return {
    totalXp,
    level,
    inLevelXp,
    needXp: 200 - inLevelXp,
    rows,
  };
}

export type MilestoneBadge = {
  id: string;
  title: string;
  desc: string;
  tier: "pink" | "silver" | "gold" | "cyan";
  unlocked: boolean;
};

export function evaluateMilestoneBadges(record: CoupleSpaceRecord): MilestoneBadge[] {
  const days = calcExactDays(record.startDate);
  const bond = calcBondBreakdown(record);
  const diaryCount = record.diaries.filter(d => !d.draft).length;
  const letterCount = record.letters.filter(l => l.userReply).length;
  return [
    { id: "d7", title: "七日之约", desc: "相伴满一周", tier: "pink", unlocked: days >= 7 },
    { id: "d30", title: "满月之喜", desc: "相伴满一个月", tier: "silver", unlocked: days >= 30 },
    { id: "d100", title: "百日纪念", desc: "相伴一百天", tier: "gold", unlocked: days >= 100 },
    { id: "d365", title: "一载春秋", desc: "携手走过一整年", tier: "cyan", unlocked: days >= 365 },
    { id: "d500", title: "五百佳日", desc: "相伴五百个日夜", tier: "gold", unlocked: days >= 500 },
    { id: "d1000", title: "千日之约", desc: "走过一千个朝夕", tier: "gold", unlocked: days >= 1000 },
    { id: "m10", title: "回忆碎片", desc: "收藏 10 条牵绊时光", tier: "pink", unlocked: record.collectedMoments.length >= 10 },
    { id: "m50", title: "点滴成河", desc: "收藏 50 条牵绊时光", tier: "gold", unlocked: record.collectedMoments.length >= 50 },
    { id: "lv5", title: "深情款款", desc: "专属羁绊达 Lv.5", tier: "silver", unlocked: bond.level >= 5 },
    { id: "lv10", title: "情深似海", desc: "专属羁绊达 Lv.10", tier: "gold", unlocked: bond.level >= 10 },
    { id: "lv20", title: "如胶似漆", desc: "专属羁绊达 Lv.20", tier: "gold", unlocked: bond.level >= 20 },
    { id: "g1", title: "第一份惊喜", desc: "收进第一份礼物典藏", tier: "pink", unlocked: record.gifts.length >= 1 },
    { id: "g10", title: "堆积如山", desc: "收进十份礼物典藏", tier: "gold", unlocked: record.gifts.length >= 10 },
    { id: "w1", title: "星语心愿", desc: "许下第一个愿望", tier: "silver", unlocked: record.wishes.length >= 1 },
    { id: "w5", title: "心愿清单", desc: "许下五个愿望", tier: "gold", unlocked: record.wishes.length >= 5 },
    { id: "diary10", title: "纸短情长", desc: "写下 10 篇交换日记", tier: "gold", unlocked: diaryCount >= 10 },
    { id: "diary30", title: "书信传情", desc: "写下 30 篇交换日记", tier: "cyan", unlocked: diaryCount >= 30 },
    { id: "mail5", title: "心有灵犀", desc: "完成 5 次时光信箱问答", tier: "pink", unlocked: letterCount >= 5 },
  ];
}

/** Inject upcoming anniversaries, recent diaries & agreed tasks into chat system prompt */
export function buildCoupleSpacePromptSummary(characterId: string): string {
  const rec = loadCoupleSpace(characterId);
  if (lockReason(rec) || !loadAllRecords()[characterId]) return "";
  const parts: string[] = ["关系："+bondDescription(rec)];

  // 1. Strong anniversary reminder (today or within 3 days)
  const upcoming = rec.anniversaries
    .map(a => ({ item: a, cd: calcAnniversaryCountdown(a) }))
    .filter(x => x.cd.label === "TODAY" || (x.cd.label === "AWAITING" && x.cd.days <= 3));

  if (upcoming.length > 0) {
    const lines = upcoming.map(({ item, cd }) =>
      cd.label === "TODAY"
        ? `- 【今天就是特殊日子】「${item.title}」（${item.date}）！请牢牢记住并自然地主动提起、表达心意。`
        : `- 【还有 ${cd.days} 天】「${item.title}」（${cd.nextDateStr}），你可以提前惦记。`,
    );
    parts.push(`重要纪念日提醒：\n${lines.join("\n")}`);
  }

  // 2. Agreed tasks
  if (rec.agreedTasks.length > 0) {
    parts.push(
      `你们约好的羁绊任务：${rec.agreedTasks.map(t => `「${t.title}」(${t.desc})`).join("、")}`,
    );
  }

  // 3. Recent exchange diaries (if injectToChat enabled)
  if (rec.diarySettings.injectToChat && rec.diaries.length > 0) {
    const recent = rec.diaries
      .filter(d => !d.draft)
      .slice(0, Math.max(1, rec.diarySettings.injectCount))
      .map(d => {
        const who = d.author === "user" ? "用户" : "你";
        const snippet = d.content.slice(0, Math.max(40, rec.diarySettings.injectMaxChars));
        return `- [${d.date}] ${who}的交换日记：${snippet}`;
      });
    if (recent.length > 0) {
      parts.push(`近期交换日记：\n${recent.join("\n")}`);
    }
  }

  if (rec.unlock==="pledge" && rec.pledge) parts.push("共同约定："+rec.pledge);
  return `\n[羁绊空间同步]\n${parts.join("\n")}\n`;
}

function resolveCharApiConfig(characterId: string) {
  const configs = loadApiConfigs();
  const custom=loadCoupleSpace(characterId).apiId;
  if(custom)return configs.find(c=>c.id===custom)||null;
  const binding = resolveBinding(loadBindingConfig(), characterId, "chat");
  return configs.find(c => c.id === binding.apiConfigId) || configs[0] || null;
}

export async function generateCoupleAiText(
  characterId: string,
  systemInstruction: string,
  userPrompt: string,
): Promise<{ ok: boolean; text?: string; error?: string }> {
  const char = loadCharacters().find(c => c.id === characterId);
  const apiConfig = resolveCharApiConfig(characterId);
  if (!char || !apiConfig) {
    return { ok: false, error: "请先在设置里配置可用的 API" };
  }
  const space=loadCoupleSpace(characterId);
  if (lockReason(space)) return {ok:false,error:lockReason(space)};
  const charPersona = (char.persona || char.personality || "").trim();
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    {
      role: "system",
      content: `你是角色「${char.name}」。人设：${charPersona}\n${systemInstruction}\n当前羁绊：${bondDescription(space)}`,
    },
    { role: "user", content: userPrompt },
  ];
  try {
    const raw = await sendLLMRequest(
      apiConfig,
      null,
      messages,
      [],
      { characterName: char.name },
      { skipOutputRegex: true },
    );
    const latest=loadCoupleSpace(characterId);
    if(lockReason(latest) || latest.kind!==space.kind || latest.since!==space.since) return {ok:false,error:"空间已切换"};
    return { ok: true, text: raw.trim() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function getEasterEggTitle(lv: number): string {
  if (lv === 52) return "Lv.52 · 一路同行";
  return `Lv.${lv} · 这段时间的感想`;
}

const autoDiaryInflight = new Set<string>();

/** 幂等检查：若开启了自动写日记且已过设定小时、当天角色尚未写日记，则自动补写一篇 */
export async function maybeAutoWriteDailyDiary(characterId: string): Promise<boolean> {
  if (!characterId) return false;
  const rec = loadCoupleSpace(characterId);
  if (lockReason(rec) || !rec.diarySettings.autoWriteEnabled) return false;
  const nowHour = new Date().getHours();
  if (nowHour < (rec.diarySettings.autoWriteHour ?? 23)) return false;

  const today = todayIso();
  if (rec.diaries.some((d) => d.author === "character" && d.date === today)) return false;

  const key = `${characterId}:${rec.kind}:${today}`;
  if (autoDiaryInflight.has(key)) return false;
  autoDiaryInflight.add(key);

  try {
    const recentUserDiary = rec.diaries.find((d) => d.author === "user" && !d.draft);
    const res = await generateCoupleAiText(
      characterId,
      `你正在写今天（${today}）给对方的交换日记。字数约 ${rec.diarySettings.minWords}~${rec.diarySettings.maxWords} 字。风格要求：${rec.diarySettings.styleHint}`,
      recentUserDiary
        ? `对方最近一篇日记写了：「${recentUserDiary.content.slice(0, 260)}」。请自然写下你今天的日记。`
        : "请写下你今天想对对方说的一篇交换日记。",
    );
    if (!res.ok || !res.text) return false;
    updateCoupleSpace(characterId, (prev) => {
      if (prev.diaries.some((d) => d.author === "character" && d.date === today)) return prev;
      return {
        ...prev,
        diaries: [
          {
            id: `diary_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            author: "character",
            date: today,
            content: res.text!,
            createdAt: Date.now(),
          },
          ...prev.diaries,
        ],
      };
    });
    return true;
  } finally {
    autoDiaryInflight.delete(key);
  }
}

export { EASTER_EGG_LEVELS };
