// features/characters/index.ts
// Pluggable entry for the Character Roster / Profile App (`defineApp`).

import { lazy, type ComponentType } from "react";
import { defineApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";

export const charactersApp = defineApp({
  id: "characters",
  label: "档案",
  Component: lazy(() =>
    import("@/components/character/roster-app").then((m) => ({ default: m.RosterApp })),
  ) as ComponentType<SafehouseAppHostProps>,
});
