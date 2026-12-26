// features/calendar/index.ts
// Unified pluggable entry for the Calendar feature using `defineApp`.
// Separates the three App capabilities cleanly:
// 1. Desktop UI & Navigation (`Component`)
// 2. Read-Only Chat Awareness (`chatContext`)
// 3. AI Tool Execution (`tools` with explicit `effect: "read" | "write" | "delete"`)
//
// To remove Calendar in the future: remove `calendarApp.register()` from `lib/core/builtin-apps.ts`
// and delete `features/calendar/` — Desktop and Chat keep working without errors.

import { lazy, type ComponentType } from "react";
import { defineApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";
import { CALENDAR_CHAT_CONTEXT } from "./chat-context";
import { CALENDAR_TOOLS } from "./tools";

export const calendarApp = defineApp({
  id: "calendar",
  label: "日历",
  Component: lazy(() =>
    import("@/components/life-hub/calendar/phone-calendar-ios").then((m) => ({
      default: m.PhoneCalendarIos,
    })),
  ) as ComponentType<SafehouseAppHostProps>,
  chatContext: CALENDAR_CHAT_CONTEXT,
  tools: CALENDAR_TOOLS,
});

export { CALENDAR_CHAT_CONTEXT } from "./chat-context";
export { CALENDAR_TOOLS } from "./tools";
