// features/calendar/tools.ts
// Pluggable AI tool handlers for Calendar, Todo, and Medication check-ins.
// Registered via `defineApp` in `features/calendar/index.ts` so `lib/tool-executor.ts`
// no longer imports calendar-storage, calendar-utils, or life-hub/storage.

import { loadAllDayMoods, upsertDayMood } from "@/lib/life-hub/day-mood-store";
import { loadCharacters } from "@/lib/character-storage";
import {
  clockForCalendarOwner,
  deleteCalendarScheduleItem,
  loadCalendarWeekPlan,
  loadOwnerCalendarPlans,
  upsertCalendarScheduleItem,
} from "@/lib/calendar-storage";
import type { CalendarOwnerType, CalendarScheduleItem } from "@/lib/calendar-types";
import {
  formatIsoDate,
  getWeekDates,
  getWeekStartIso,
  getWeekdayLabel,
  isCalendarTimeRangeAllowed,
  normalizeTime,
  parseIsoDate,
  sanitizeScheduleEmoji,
  sortScheduleItems,
} from "@/lib/calendar-utils";
import type {
  RegisteredToolCall,
  RegisteredToolContext,
  RegisteredToolEntry,
  RegisteredToolResult,
} from "@/lib/core/tool-registry";
import {
  CALENDAR_MANAGEMENT_CAPABILITY_ID,
  getInternalCapability, getInternalCapabilitySubToolDefinition,
} from "@/lib/internal-capability-storage";
import {
  LIFE_HUB_UPDATED_EVENT, nowHHMM,
  addTodoItem,
  completeTodoByKeyword,
  markMedicationTakenByKeyword,
} from "@/lib/life-hub/storage";
import { cleanToolString, truncate } from "@/lib/tools/tool-shared";

type CalendarDraftParseResult =
  | {
      ok: true;
      item: Omit<
        CalendarScheduleItem,
        "id" | "weekday" | "colorKey" | "createdAt" | "updatedAt"
      >;
    }
  | { ok: false; error: string; notice: string };

function checkCalendarCapability(
  toolName: string,
  ctx: RegisteredToolContext,
): RegisteredToolResult | null {
  const capability = getInternalCapability(CALENDAR_MANAGEMENT_CAPABILITY_ID);
  if (!capability || !capability.enabled || capability.mode === "off") {
    return {
      name: toolName,
      success: false,
      error: "日历管理能力未启用",
      continueConversation: false,
      persistToHistory: false,
      userNotice: "日历管理能力未启用",
    };
  }
  if (capability.calendarEntriesOnly && !getInternalCapabilitySubToolDefinition(capability, toolName)) {
    return { name: toolName, success: false, error: "只允许日程和心情操作" };
  }
  if (!ctx.characterId) {
    return {
      name: toolName,
      success: false,
      error: "当前场景暂不支持日历管理动作",
      continueConversation: false,
      persistToHistory: false,
      userNotice: "当前场景暂不支持日历管理动作",
    };
  }
  return null;
}

function calendarToolFailure(
  name: string,
  error: string,
  userNotice: string,
): RegisteredToolResult {
  return {
    name,
    success: false,
    error,
    continueConversation: false,
    persistToHistory: false,
    userNotice,
  };
}

function dispatchCalendarUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LIFE_HUB_UPDATED_EVENT));
  }
}

function normalizeCalendarDate(
  value: unknown,
  options?: { fallbackToToday?: boolean },
): string | null {
  const rawInput = cleanToolString(value, 24);
  const raw = rawInput || (options?.fallbackToToday ? formatIsoDate(new Date()) : "");
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = parseIsoDate(raw);
  if (Number.isNaN(date.getTime())) return null;
  return formatIsoDate(date) === raw ? raw : null;
}

function parseCalendarDraft(args: Record<string, unknown>): CalendarDraftParseResult {
  const date = normalizeCalendarDate(args.date, { fallbackToToday: false });
  if (!date) return { ok: false, error: "缺少有效日期，请使用 YYYY-MM-DD", notice: "日期格式无效" };

  const startTime = normalizeTime(cleanToolString(args.startTime ?? args.start_time ?? args.start, 16));
  const end = cleanToolString(args.endTime ?? args.end_time ?? args.end, 16);
  const endTime = !end && startTime
    ? (startTime < "23:00" ? String(Number(startTime.slice(0, 2)) + 1).padStart(2, "0") + startTime.slice(2) : "23:59")
    : normalizeTime(end);
  if (!startTime || !endTime || !isCalendarTimeRangeAllowed(startTime, endTime)) {
    return {
      ok: false,
      error: "时间无效，需使用 HH:MM 且开始时间早于结束时间",
      notice: "日程时间无效",
    };
  }

  const title = cleanToolString(args.title ?? args.task ?? args.content, 120);
  if (!title) return { ok: false, error: "缺少 title 参数", notice: "日程事项为空" };

  const location = cleanToolString(args.location ?? args.place, 80) || "无";
  const emoji = sanitizeScheduleEmoji(cleanToolString(args.emoji ?? args.icon, 16));
  return {
    ok: true,
    item: {
      date,
      startTime,
      endTime,
      location,
      title,
      emoji,
      source: "generated",
    },
  };
}

function getCalendarSearchWeekStarts(dateHint: string | null): string[] {
  const starts = new Set<string>();
  if (dateHint) starts.add(getWeekStartIso(parseIsoDate(dateHint)));
  const now = new Date();
  for (let offset = -4; offset <= 4; offset++) {
    const d = new Date(now);
    d.setDate(d.getDate() + offset * 7);
    starts.add(getWeekStartIso(d));
  }
  return [...starts];
}

function calendarKeywordMatch(keyword: string, title: string, location?: string): boolean {
  const kw = keyword.replace(/\s+/g, "");
  const t = title.replace(/\s+/g, "");
  if (!kw || !t) return false;
  if (t.includes(kw) || kw.includes(t)) return true;
  if (location && location !== "无") {
    const loc = location.replace(/\s+/g, "");
    const combined1 = loc + t;
    const combined2 = t + loc;
    if (kw.includes(combined1) || combined1.includes(kw)) return true;
    if (kw.includes(combined2) || combined2.includes(kw)) return true;
  }
  return false;
}

function findCalendarItemByArgs(
  args: Record<string, unknown>,
  ownerType: CalendarOwnerType,
  ownerId: string,
): { weekStart: string; item: CalendarScheduleItem } | null {
  const itemId = cleanToolString(args.itemId ?? args.item_id ?? args.id, 120);
  const keyword = cleanToolString(args.keyword ?? args.query ?? args.title, 120);
  const date = normalizeCalendarDate(args.date, { fallbackToToday: false });

  if (itemId) {
    for (const plan of loadOwnerCalendarPlans(ownerType, ownerId)) {
      const found = plan.items.find((item) => item.id === itemId);
      if (found) return { weekStart: plan.weekStart, item: found };
    }
  }

  if (!keyword) return null;
  for (const weekStart of getCalendarSearchWeekStarts(date)) {
    const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
    if (!plan) continue;
    const found = plan.items.find((item) =>
      calendarKeywordMatch(keyword, item.title, item.location),
    );
    if (found) return { weekStart, item: found };
  }
  return null;
}

function formatCalendarItemForTool(item: CalendarScheduleItem): Record<string, unknown> {
  return {
    itemId: item.id,
    date: item.date,
    weekday: item.weekday || getWeekdayLabel(item.date),
    startTime: item.startTime,
    endTime: item.endTime,
    location: item.location,
    title: item.title,
    emoji: item.emoji || "",
    source: item.source,
  };
}

function formatCalendarItemSummary(
  item: Pick<CalendarScheduleItem, "date" | "startTime" | "endTime" | "location" | "title">,
): string {
  return `${item.date} ${item.startTime}-${item.endTime} @${item.location || "无"} ${item.title}`;
}

function wrapCalendarHandler(
  fn: (args: Record<string, unknown>, ctx: RegisteredToolContext) => RegisteredToolResult,
) {
  return async (
    call: RegisteredToolCall,
    ctx: RegisteredToolContext,
  ): Promise<RegisteredToolResult> => {
    const blocked = checkCalendarCapability(call.name, ctx);
    if (blocked) return blocked;
    try {
      return fn(call.arguments ?? {}, ctx);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        name: call.name,
        success: false,
        error: message,
        continueConversation: false,
        persistToHistory: false,
        userNotice: `${call.name}失败：${message}`,
      };
    }
  };
}

export const CALENDAR_TOOLS: RegisteredToolEntry[] = [
  {
    name: "查看日程",
    ownerFeature: "calendar",
    effect: "read",
    handler: wrapCalendarHandler((args, ctx) => {
      const explicit = normalizeCalendarDate(args.date ?? args.weekDate ?? args.week_date, {
        fallbackToToday: false,
      });
      const date = explicit || clockForCalendarOwner("character", ctx.characterId).dateIso;
      if (!date) return calendarToolFailure("查看日程", "日期格式无效，请使用 YYYY-MM-DD", "日期格式无效");
      const weekStart = getWeekStartIso(parseIsoDate(date));
      const plan = loadCalendarWeekPlan("character", ctx.characterId, weekStart);
      return {
        name: "查看日程",
        success: true,
        data: truncate(
          JSON.stringify({
            ownerType: "character",
            ownerId: ctx.characterId,
            weekStart,
            dates: getWeekDates(weekStart),
            items: sortScheduleItems(plan?.items ?? []).map(formatCalendarItemForTool),
          }),
        ),
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已查看日程",
      };
    }),
  },
  {
    name: "记录心情",
    ownerFeature: "calendar",
    effect: "write",
    handler: wrapCalendarHandler((args, ctx) => {
      const date = normalizeCalendarDate(args.date, { fallbackToToday: true });
      const text = cleanToolString(args.text, 500);
      if (!date || !text || ctx.isGroup) return calendarToolFailure("记录心情", "请在私聊中提供有效日期和心情正文", "无法记录心情");
      const previous = loadAllDayMoods()[date];
      const name = loadCharacters().find(c => c.id === ctx.characterId)?.name;
      if (!name || (previous?.charNote && previous.charName !== name)) {
        return calendarToolFailure("记录心情", "角色不存在或当天已有其他角色的心情", "未覆盖原有心情");
      }
      const notes = previous?.charNote?.split("\n") ?? [];
      upsertDayMood(date, {
        charNote: notes.includes(text) ? previous?.charNote : [...notes, text].join("\n"),
        charName: name, charMoodEmoji: cleanToolString(args.emoji, 16) || previous?.charMoodEmoji || "🌙",
        charNoteTime: nowHHMM(),
      });
      return { name: "记录心情", success: true, data: date + " 的日历心情已保存", userNotice: "已记录心情", continueConversation: true };
    }),
  },
  {
    name: "添加日程",
    ownerFeature: "calendar",
    effect: "write",
    handler: wrapCalendarHandler((args, ctx) => {
      const parsed = parseCalendarDraft(args);
      if (!parsed.ok) return calendarToolFailure("添加日程", parsed.error, parsed.notice);
      const weekStart = getWeekStartIso(parseIsoDate(parsed.item.date));
      const user = args.owner === "user";
      if (user && ctx.isGroup) return calendarToolFailure("添加日程", "请在私聊中添加个人日程", "群聊不可写个人日历");
      if (args.owner != null && !user && args.owner !== "character") {
        return calendarToolFailure("添加日程", "owner 应为 user 或 character", "日历归属无效");
      }
      const plan = upsertCalendarScheduleItem(user ? "user" : "character", user ? "self" : ctx.characterId, weekStart, parsed.item);
      const saved = plan.items.find(
        (item) =>
          item.title === parsed.item.title &&
          item.date === parsed.item.date &&
          item.startTime === parsed.item.startTime,
      );
      dispatchCalendarUpdated();
      return {
        name: "添加日程",
        success: true,
        data: (user ? "用户日历 · " : "角色日历 · ") + `日程添加成功：${formatCalendarItemSummary(saved ?? parsed.item)}`,
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已添加日程",
      };
    }),
  },
  {
    name: "修改日程",
    ownerFeature: "calendar",
    effect: "write",
    handler: wrapCalendarHandler((args, ctx) => {
      const found = findCalendarItemByArgs(args, "character", ctx.characterId);
      if (!found) return calendarToolFailure("修改日程", "未找到匹配的日程", "未找到要修改的日程");
      const parsed = parseCalendarDraft(args);
      if (!parsed.ok) return calendarToolFailure("修改日程", parsed.error, parsed.notice);
      const nextWeekStart = getWeekStartIso(parseIsoDate(parsed.item.date));
      if (found.weekStart !== nextWeekStart) {
        deleteCalendarScheduleItem("character", ctx.characterId, found.weekStart, found.item.id);
      }
      upsertCalendarScheduleItem("character", ctx.characterId, nextWeekStart, {
        ...parsed.item,
        id: found.item.id,
        createdAt: found.item.createdAt,
      });
      dispatchCalendarUpdated();
      return {
        name: "修改日程",
        success: true,
        data: `日程修改成功：${formatCalendarItemSummary(parsed.item)}`,
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已修改日程",
      };
    }),
  },
  {
    name: "取消日程",
    ownerFeature: "calendar",
    effect: "delete",
    handler: wrapCalendarHandler((args, ctx) => {
      const found = findCalendarItemByArgs(args, "character", ctx.characterId);
      if (!found) return calendarToolFailure("取消日程", "未找到匹配的日程", "未找到要取消的日程");
      deleteCalendarScheduleItem("character", ctx.characterId, found.weekStart, found.item.id);
      dispatchCalendarUpdated();
      return {
        name: "取消日程",
        success: true,
        data: `日程已取消：${formatCalendarItemSummary(found.item)}`,
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已取消日程",
      };
    }),
  },
  {
    name: "添加待办",
    ownerFeature: "calendar",
    effect: "write",
    handler: wrapCalendarHandler((args, ctx) => {
      const text = typeof args.text === "string" ? args.text.trim() : "";
      if (!text) return { name: "添加待办", success: false, error: "待办内容不能为空" };
      const owner = args.owner === "character" ? "character" : "user";
      const charName = loadCharacters().find((c) => c.id === ctx.characterId)?.name;
      const item = addTodoItem({
        ownerType: owner,
        ownerId: owner === "user" ? "self" : ctx.characterId,
        text,
        createdBy: "character",
        createdByName: charName,
      });
      return {
        name: "添加待办",
        success: true,
        data: `已记录到${owner === "user" ? "用户" : "角色"}待办清单：「${item.text}」`,
        continueConversation: true,
        persistToHistory: true,
        userNotice: `已帮你记入待办：${item.text}`,
      };
    }),
  },
  {
    name: "完成待办",
    ownerFeature: "calendar",
    effect: "write",
    handler: wrapCalendarHandler((args, ctx) => {
      const keyword = typeof args.keyword === "string" ? args.keyword.trim() : "";
      if (!keyword) return { name: "完成待办", success: false, error: "请提供待办关键词" };
      const owner = args.owner === "character" ? "character" : "user";
      const charName = loadCharacters().find((c) => c.id === ctx.characterId)?.name;
      const matched = completeTodoByKeyword(
        owner,
        owner === "user" ? "self" : ctx.characterId,
        keyword,
        charName,
      );
      if (!matched) {
        return {
          name: "完成待办",
          success: false,
          error: `未找到包含「${keyword}」的未完成待办`,
        };
      }
      return {
        name: "完成待办",
        success: true,
        data: `已将待办「${matched.text}」打勾完成`,
        continueConversation: true,
        persistToHistory: true,
        userNotice: `已帮你打勾待办：${matched.text}`,
      };
    }),
  },
  {
    name: "打卡吃药",
    ownerFeature: "calendar",
    effect: "write",
    handler: wrapCalendarHandler((args) => {
      const keyword = typeof args.keyword === "string" ? args.keyword.trim() : "";
      const res = markMedicationTakenByKeyword(keyword);
      if (!res.matched) {
        return { name: "打卡吃药", success: false, error: "今日没有待打卡的吃药提醒" };
      }
      return {
        name: "打卡吃药",
        success: true,
        data: `已为「${res.medName}」完成今日吃药打卡`,
        continueConversation: true,
        persistToHistory: true,
        userNotice: `已帮你打卡吃药：${res.medName}`,
      };
    }),
  },
];
