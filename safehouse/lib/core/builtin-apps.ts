// lib/core/builtin-apps.ts
// Registers standard standalone Safehouse desktop apps into the AppRegistry.
// To delete any of these apps in the future: delete its folder and remove its 1 registerApp() entry here.

import { lazy } from "react";
import { registerApp, type SafehouseAppHostProps } from "./app-registry";

let registered = false;

export function ensureBuiltinAppsRegistered(): void {
  if (registered) return;
  registered = true;

  registerApp({
    id: "music",
    label: "音乐",
    Component: lazy(() => import("@/components/music/music-app")) as React.ComponentType<SafehouseAppHostProps>,
  });

  registerApp({
    id: "calendar",
    label: "日历",
    Component: lazy(() =>
      import("@/components/life-hub/calendar/phone-calendar-ios").then((m) => ({
        default: m.PhoneCalendarIos,
      })),
    ) as React.ComponentType<SafehouseAppHostProps>,
  });

  registerApp({
    id: "diary",
    label: "手记",
    Component: lazy(() =>
      import("@/components/diary/diary-app").then((m) => ({ default: m.DiaryApp })),
    ) as React.ComponentType<SafehouseAppHostProps>,
  });

  registerApp({
    id: "reading",
    label: "阅读",
    Component: lazy(() => import("@/components/reading/reading-app")) as React.ComponentType<SafehouseAppHostProps>,
  });

  registerApp({
    id: "cinema",
    label: "放映厅",
    Component: lazy(() =>
      import("@/components/phone-cinema-app").then((m) => ({ default: m.PhoneCinemaApp })),
    ) as React.ComponentType<SafehouseAppHostProps>,
  });

  registerApp({
    id: "health_app",
    label: "健康",
    Component: lazy(() =>
      import("@/components/life-hub/phone-health-app").then((m) => ({ default: m.PhoneHealthApp })),
    ) as React.ComponentType<SafehouseAppHostProps>,
  });

  registerApp({
    id: "characters",
    label: "档案",
    Component: lazy(() =>
      import("@/components/character/roster-app").then((m) => ({ default: m.RosterApp })),
    ) as React.ComponentType<SafehouseAppHostProps>,
  });

  registerApp({
    id: "mcp_tools",
    label: "MCP 工具",
    Component: lazy(() =>
      import("@/components/phone-mcp-app").then((m) => ({ default: m.PhoneMcpApp })),
    ) as React.ComponentType<SafehouseAppHostProps>,
  });
}
