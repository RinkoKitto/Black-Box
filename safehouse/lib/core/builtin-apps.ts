// lib/core/builtin-apps.ts
// Registers standard standalone Safehouse desktop apps via unified `defineApp` definitions.
// To delete any of these apps in the future: delete its folder and remove its 1 registration line here.

import { lazy, type ComponentType } from "react";
import { defineApp, type SafehouseAppHostProps } from "./app-registry";
import { registerMusicFeature } from "@/features/music";
import { calendarApp } from "@/features/calendar";

const cinemaApp = defineApp({
  id: "cinema",
  label: "放映厅",
  Component: lazy(() =>
    import("@/components/phone-cinema-app").then((m) => ({ default: m.PhoneCinemaApp })),
  ) as ComponentType<SafehouseAppHostProps>,
});

const healthApp = defineApp({
  id: "health_app",
  label: "健康",
  Component: lazy(() =>
    import("@/components/life-hub/phone-health-app").then((m) => ({ default: m.PhoneHealthApp })),
  ) as ComponentType<SafehouseAppHostProps>,
});

const charactersApp = defineApp({
  id: "characters",
  label: "档案",
  Component: lazy(() =>
    import("@/components/character/roster-app").then((m) => ({ default: m.RosterApp })),
  ) as ComponentType<SafehouseAppHostProps>,
});

const mcpToolsApp = defineApp({
  id: "mcp_tools",
  label: "MCP 工具",
  Component: lazy(() =>
    import("@/components/phone-mcp-app").then((m) => ({ default: m.PhoneMcpApp })),
  ) as ComponentType<SafehouseAppHostProps>,
});

let registered = false;

export function ensureBuiltinAppsRegistered(): void {
  if (registered) return;
  registered = true;

  // Pluggable feature modules (UI + read-only Chat Context + AI Tools)
  registerMusicFeature();
  calendarApp.register();

  // Standalone apps registered via unified defineApp
  cinemaApp.register();
  healthApp.register();
  charactersApp.register();
  mcpToolsApp.register();
}
