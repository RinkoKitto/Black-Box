// features/cinema/index.ts
// Pluggable entry for the Cinema App (`defineApp`).
// Future read-only watch-together chatContext and AI tools belong in this directory.

import { lazy, type ComponentType } from "react";
import { defineApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";

export const cinemaApp = defineApp({
  id: "cinema",
  label: "放映厅",
  Component: lazy(() =>
    import("@/components/phone-cinema-app").then((m) => ({ default: m.PhoneCinemaApp })),
  ) as ComponentType<SafehouseAppHostProps>,
});
