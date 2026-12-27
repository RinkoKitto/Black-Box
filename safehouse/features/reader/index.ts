import { lazy } from "react";
import { mdiBookOpenVariant } from "@mdi/js";
import { defineApp } from "@/lib/core/app-registry";
import { snapshot, describe, addNote, importStory, id } from "./store";

export const reader = defineApp({
  id,
  label: "一起看",
  importText: importStory,
  iconPath: mdiBookOpenVariant,
  Component: lazy(() => import("./Reader")),
  chatContext: {
    getSnapshot(ctx) {
      if (ctx.isGroup || ctx.isIsolatedBranch) return null;
      const book = snapshot(ctx.characterId);
      return book ? { promptBlock: describe(book) } : null;
    },
  },
  tools: [
    {
      name: "写共读批注",
      effect: "write",
      chatScopes: ["chat"],
      description: "给当前正在一起看的页面留下批注或书评",
      parameters: {
        type: "object",
        properties: { text: { type: "string" }, kind: { type: "string", enum: ["批注", "书评"] } },
        required: ["text"],
      },
      async handler(call, ctx) {
        const book = snapshot(ctx.characterId);
        const text = String(call.arguments?.text || "").trim();
        if (!book || ctx.isGroup || ctx.isIsolatedBranch || !text || text.length > 2000)
          return { name: call.name, success: false, error: "没有可写的共读页或内容无效" };
        await addNote({
          book: book.id,
          page: book.page,
          actor: book.actor,
          text,
          time: Date.now(),
          kind: call.arguments?.kind === "书评" ? "书评" : "批注",
        });
        return { name: call.name, success: true, data: "已写入共读笔记" };
      },
    },
  ],
});
