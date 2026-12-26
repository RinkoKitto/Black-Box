// features/couple-space/tools.ts
// Pluggable AI tools for Couple Space with explicit write effect metadata.

import type { RegisteredToolEntry, RegisteredToolResult } from "@/lib/core/tool-registry";
import { addAnniversaryItem, todayIso, unlockStoryAchievement } from "./storage";

export const COUPLE_SPACE_TOOLS: RegisteredToolEntry[] = [
  {
    name: "记录情侣空间纪念日",
    ownerFeature: "couple_space",
    effect: "write",
    handler: async (call, ctx): Promise<RegisteredToolResult> => {
      const characterId = ctx.characterId?.trim();
      const args = call.arguments ?? {};
      const title = typeof args.title === "string" ? args.title.trim() : "";
      const date = typeof args.date === "string" && /^\d{4}-\d{1,2}-\d{1,2}$/.test(args.date.trim())
        ? args.date.trim()
        : todayIso();
      const repeatYearly = args.repeatYearly !== false;
      const note = typeof args.note === "string" ? args.note.trim() : undefined;

      if (!characterId || !title) {
        return { name: call.name, success: false, error: "缺少角色或纪念日标题", continueConversation: false };
      }

      const item = addAnniversaryItem(characterId, { title, date, repeatYearly, note });
      return {
        name: call.name,
        success: true,
        data: `已记录纪念日「${item.title}」（${item.date}）`,
        continueConversation: true,
        persistToHistory: false,
      };
    },
  },
  {
    name: "解锁情侣剧情成就",
    ownerFeature: "couple_space",
    effect: "write",
    handler: async (call, ctx): Promise<RegisteredToolResult> => {
      const characterId = ctx.characterId?.trim();
      const args = call.arguments ?? {};
      const title = typeof args.title === "string" ? args.title.trim() : "";
      const desc = typeof args.desc === "string" ? args.desc.trim() : "你们共同达成的特别瞬间";

      if (!characterId || !title) {
        return { name: call.name, success: false, error: "缺少角色或成就名称", continueConversation: false };
      }

      const item = unlockStoryAchievement(characterId, title, desc);
      return {
        name: call.name,
        success: true,
        data: `已解锁剧情成就「${item.title}」`,
        continueConversation: true,
        persistToHistory: false,
      };
    },
  },
];
