import { lazy } from "react";
import { mdiCellphoneLock } from "@mdi/js";
import { defineApp } from "@/lib/core/app-registry";
import { isAppToolEffectAllowed } from "@/lib/core/app-permissions";
import { instruction } from "@/features/prompt-studio/store";
import { appId, readPhone, sections, updatePhone } from "./store";

const initialized = (actor: string) => !!readPhone(actor);

export const botPhone = defineApp({
  id: appId,
  label: "查手机",
  tone: "#42677d",
  iconPath: mdiCellphoneLock,
  Component: lazy(() => import("./Phone")),
  chatContext: {
    getSnapshot(ctx) {
      if (
        ctx.isGroup ||
        ctx.isIsolatedBranch ||
        !initialized(ctx.characterId) ||
        (!isAppToolEffectAllowed(appId, "write", ctx.characterId) &&
          !isAppToolEffectAllowed(appId, "read", ctx.characterId))
      )
        return null;
      const promptBlock = instruction("phone.chat");
      return promptBlock ? { promptBlock } : null;
    },
  },
  tools: [
    {
      name: "查看自己的手机",
      effect: "read",
      chatScopes: ["chat"],
      availableTo: initialized,
      description: "查自己虚构手机的一类记录，或想告诉对方锁屏码时查看密码。",
      parameters: {
        type: "object",
        properties: { kind: { type: "string", enum: [...sections, "密码"] } },
        required: ["kind"],
      },
      async handler({ name, arguments: args }, ctx) {
        const phone = !ctx.isGroup && !ctx.isIsolatedBranch && readPhone(ctx.characterId);
        const kind = args?.kind;
        if (!phone || (kind !== "密码" && !sections.some((k) => k === kind)))
          return { name, success: false, error: "当前没有可读取的角色手机或分类" };
        return {
          name,
          success: true,
          persistToHistory: false,
          data:
            kind === "密码"
              ? phone.pin
              : JSON.stringify(phone.entries.filter((x) => x.kind === kind).slice(0, 5)),
        };
      },
    },
    {
      name: "更新自己的手机",
      effect: "write",
      chatScopes: ["chat"],
      availableTo: initialized,
      maxCallsPerRequest: 3,
      description:
        "只操作自己的虚构手机。改锁屏码传 pin，新增记录传 title、text，钱包另传购买金额 amount（元）。",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...sections, "修改密码"] },
          pin: { type: "string", description: "四位数字字符串" },
          title: { type: "string", description: "标题、发件人或商家" },
          text: { type: "string" },
          amount: { type: "number" },
        },
        required: ["kind"],
      },
      async handler({ name, arguments: args }, ctx) {
        if (ctx.isGroup || ctx.isIsolatedBranch || !ctx.characterId)
          return { name, success: false, error: "仅限本人获准的主线私聊" };
        try {
          await updatePhone(ctx.characterId, args ?? {});
          return { name, success: true, data: "已更新虚构手机", persistToHistory: false };
        } catch (e) {
          return { name, success: false, error: String(e) };
        }
      },
    },
  ],
});
