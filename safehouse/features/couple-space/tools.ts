// features/couple-space/tools.ts
// Pluggable AI tools for Couple Space with explicit write effect metadata.

import type { RegisteredToolEntry, RegisteredToolResult } from "@/lib/core/tool-registry";
import { lockReason, loadCoupleSpace, addAnniversaryItem, todayIso, unlockStoryAchievement } from "./storage";

export const COUPLE_SPACE_TOOLS: RegisteredToolEntry[] = [
  {
    name: "记录羁绊空间纪念日",
    description:"在当前角色的羁绊空间记录纪念日",
    parameters:{type:"object",properties:{title:{type:"string"},date:{type:"string",description:"YYYY-MM-DD"},note:{type:"string"}},required:["title","date"]},
    ownerFeature: "couple_space", chatScopes:["chat"],
    effect: "write",
    handler: async (call, ctx): Promise<RegisteredToolResult> => {
      const characterId = ctx.characterId?.trim();
      if(ctx.isGroup || ctx.isIsolatedBranch || !characterId || lockReason(loadCoupleSpace(characterId)))
        return {name:call.name,success:false,error:"当前会话不能写入该羁绊空间"};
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

      if (typeof args.date!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==args.date)
        return {name:call.name,success:false,error:"请提供有效日期 YYYY-MM-DD"};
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
    name: "解锁羁绊剧情成就",
    description:"记录当前羁绊的共同成就",
    parameters:{type:"object",properties:{title:{type:"string"},desc:{type:"string"}},required:["title"]},
    ownerFeature: "couple_space", chatScopes:["chat"],
    effect: "write",
    handler: async (call, ctx): Promise<RegisteredToolResult> => {
      const characterId = ctx.characterId?.trim();
      if(ctx.isGroup || ctx.isIsolatedBranch || !characterId || lockReason(loadCoupleSpace(characterId)))
        return {name:call.name,success:false,error:"当前会话不能写入该羁绊空间"};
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
