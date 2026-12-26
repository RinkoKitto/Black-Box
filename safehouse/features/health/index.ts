// features/health/index.ts
// Pluggable entry for the Health App (`defineApp`).
// Future read-only chatContext and AI tools belong in this directory.

import { lazy, type ComponentType } from "react";
import { defineApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";

export const healthApp = defineApp({
  id: "health_app",
  label: "健康",
  Component: lazy(() =>
    import("@/components/life-hub/phone-health-app").then((m) => ({ default: m.PhoneHealthApp })),
  ) as ComponentType<SafehouseAppHostProps>,
});
