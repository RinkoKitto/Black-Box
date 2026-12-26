import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import { LIFE_HUB_UPDATED_EVENT } from "./storage";

const DAY_MOOD_STICKERS_KEY = "safehouse_cal_day_stickers_v1";
registerKvMigration(DAY_MOOD_STICKERS_KEY);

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
  window.dispatchEvent(new CustomEvent(LIFE_HUB_UPDATED_EVENT));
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
