// features/couple-space/index.ts
// Pluggable V2.0 entry for Couple Space (`defineApp`).
// To remove Couple Space: delete `features/couple-space/` and remove its registration line in `lib/core/builtin-apps.ts`.

import { lazy, type ComponentType } from "react";
import { defineApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";
import { COUPLE_SPACE_CHAT_CONTEXT } from "./chat-context";
import { COUPLE_SPACE_TOOLS } from "./tools";

export const coupleSpaceApp = defineApp({
  id: "couple_space",
  label: "情侣空间",
  Component: lazy(() =>
    import("./phone-couple-space-app").then((m) => ({ default: m.PhoneCoupleSpaceApp })),
  ) as ComponentType<SafehouseAppHostProps>,
  chatContext: COUPLE_SPACE_CHAT_CONTEXT,
  tools: COUPLE_SPACE_TOOLS,
});

export { COUPLE_SPACE_CHAT_CONTEXT } from "./chat-context";
export { COUPLE_SPACE_TOOLS } from "./tools";
