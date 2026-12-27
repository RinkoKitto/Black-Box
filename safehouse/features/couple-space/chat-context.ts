// features/couple-space/chat-context.ts
// Read-only Chat Context provider for Couple Space (anniversaries, agreed tasks, exchange diaries).

import type { AppChatContextProvider } from "@/lib/core/app-chat-context";
import { buildCoupleSpacePromptSummary } from "./storage";

export const COUPLE_SPACE_CHAT_CONTEXT: AppChatContextProvider = {
  appId: "couple_space",
  label: "羁绊空间",
  priority: 55,
  getSnapshot: (ctx) => {
    if (ctx.isGroup || !ctx.characterId) return null;
    try {
      const summary = buildCoupleSpacePromptSummary(ctx.characterId).trim();
      if (!summary) return null;
      return { summary, promptBlock:summary };
    } catch {
      return null;
    }
  },
};
