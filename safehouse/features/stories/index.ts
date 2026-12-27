import { lazy } from "react";
import { mdiCompassOutline, mdiAccountMultipleOutline } from "@mdi/js";
import { defineApp } from "@/lib/core/app-registry";
export const meet = defineApp({
  id: "feature:meet",
  label: "线下",
  tone: "#b47755",
  iconPath: mdiAccountMultipleOutline,
  Component: lazy(() => import("./StoryApp").then((m) => ({ default: m.Meet }))),
});
export const worlds = defineApp({
  id: "feature:worlds",
  label: "异世界",
  tone: "#716198",
  iconPath: mdiCompassOutline,
  Component: lazy(() => import("./StoryApp").then((m) => ({ default: m.Worlds }))),
});
