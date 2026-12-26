// features/calendar/chat-context.ts
// Read-only Chat Context provider for Calendar so Chat can inspect today's schedule
// summary without importing Calendar's internal storage directly.

import { clockForCalendarOwner, loadCalendarWeekPlan } from "@/lib/calendar-storage";
import { getWeekStartIso, parseIsoDate, sortScheduleItems } from "@/lib/calendar-utils";
import type { AppChatContextProvider } from "@/lib/core/app-chat-context";

export const CALENDAR_CHAT_CONTEXT: AppChatContextProvider = {
  appId: "calendar",
  label: "日历",
  priority: 50,
  getSnapshot: (ctx) => {
    if (ctx.isGroup || !ctx.characterId) return null;
    try {
      const todayIso = clockForCalendarOwner("character", ctx.characterId).dateIso;
      const weekStart = getWeekStartIso(parseIsoDate(todayIso));
      const plan = loadCalendarWeekPlan("character", ctx.characterId, weekStart);
      const todayItems = sortScheduleItems(
        (plan?.items ?? []).filter((item) => item.date === todayIso),
      );
      if (todayItems.length === 0) return null;
      const preview = todayItems
        .slice(0, 3)
        .map((item) => `${item.startTime} ${item.title}`)
        .join(" / ");
      return {
        summary: `今日日程（${todayItems.length}项）：${preview}`,
      };
    } catch {
      return null;
    }
  },
};
