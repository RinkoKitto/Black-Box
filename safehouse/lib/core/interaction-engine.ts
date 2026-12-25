// lib/core/interaction-engine.ts
// Generic declarative interaction engine ("通用交互底座").
// Adding pat / rename_nickname / mutual_block / spark / achievement only requires
// ~20 lines of registerInteraction() instead of touching chat-room / message-bubble / chat-engine.

import { emitAppEvent } from "./event-bus";
import { createKvStore } from "./kv-store";
import { registerPromptContributor } from "./prompt-pipeline";

export interface InteractionContext {
  characterId: string;
  sessionId: string;
  actor: "user" | "character";
  userName: string;
  characterName: string;
  args?: Record<string, unknown>;
}

export interface InteractionRelationState {
  nickname?: string;
  blockedByUser?: boolean;
  blockedByCharacter?: boolean;
  patCount?: number;
  lastPatAt?: string;
  customFlags?: Record<string, unknown>;
}

export interface InteractionExecutionResult {
  ok: boolean;
  systemText: string;
  promptHint?: string;
  state: InteractionRelationState;
}

export interface InteractionDefinition {
  id: string;
  label: string;
  description: string;
  /** Pure state transition applied to the per-character interaction state. */
  applyState: (
    prev: InteractionRelationState,
    ctx: InteractionContext,
  ) => InteractionRelationState;
  /** Text rendered as a unified system event bar in chat. */
  renderSystemText: (ctx: InteractionContext, next: InteractionRelationState) => string;
  /** Optional 1-line hint injected into AI context. */
  promptHint?: (ctx: InteractionContext, next: InteractionRelationState) => string | null;
}

const relationStore = createKvStore<Record<string, InteractionRelationState>>(
  "safehouse_interaction_states_v1",
  {},
);

const interactionRegistry = new Map<string, InteractionDefinition>();

export function registerInteraction(def: InteractionDefinition): void {
  interactionRegistry.set(def.id, def);
}

export function listInteractions(): InteractionDefinition[] {
  return Array.from(interactionRegistry.values());
}

export function getInteractionState(characterId: string): InteractionRelationState {
  const all = relationStore.load();
  return all[characterId] ?? {};
}

export function executeInteraction(
  interactionId: string,
  ctx: InteractionContext,
): InteractionExecutionResult {
  const def = interactionRegistry.get(interactionId);
  if (!def) {
    return {
      ok: false,
      systemText: `未注册的交互动作：${interactionId}`,
      state: getInteractionState(ctx.characterId),
    };
  }
  const all = relationStore.load();
  const prev = all[ctx.characterId] ?? {};
  const next = def.applyState(prev, ctx);
  relationStore.save({ ...all, [ctx.characterId]: next });

  const systemText = def.renderSystemText(ctx, next);
  const promptHint = def.promptHint?.(ctx, next) ?? undefined;

  emitAppEvent("chat-message-pushed", { sessionId: ctx.sessionId });
  return { ok: true, systemText, promptHint, state: next };
}

export function buildInteractionPromptSummary(characterId: string): string {
  const state = getInteractionState(characterId);
  const notes: string[] = [];
  if (state.nickname) notes.push(`当前备注/昵称：${state.nickname}`);
  if (state.blockedByUser) notes.push("状态：用户当前已拉黑你");
  if (state.blockedByCharacter) notes.push("状态：你当前已拉黑用户");
  return notes.join("；");
}

registerPromptContributor({
  id: "core_interaction_state",
  ownerFeature: "core",
  priority: 50,
  build: (ctx) => {
    const summary = buildInteractionPromptSummary(ctx.characterId);
    if (!summary) return null;
    return {
      id: "core_interaction_state",
      content: `<interaction_state>${summary}</interaction_state>`,
      position: "system_tail",
    };
  },
});

// ── Built-in declarative interactions (each ~15 lines, zero UI/engine coupling) ──

registerInteraction({
  id: "pat",
  label: "拍一拍",
  description: "轻拍对方并在聊天中生成系统提示",
  applyState: (prev) => ({
    ...prev,
    patCount: (prev.patCount ?? 0) + 1,
    lastPatAt: new Date().toISOString(),
  }),
  renderSystemText: (ctx) => {
    const suffix = typeof ctx.args?.suffix === "string" && ctx.args.suffix.trim()
      ? ctx.args.suffix.trim()
      : "";
    return ctx.actor === "user"
      ? `你拍了拍 ${ctx.characterName}${suffix}`
      : `${ctx.characterName} 拍了拍你${suffix}`;
  },
  promptHint: (ctx) =>
    ctx.actor === "user" ? `[系统事件：${ctx.userName} 刚刚拍了拍你]` : null,
});

registerInteraction({
  id: "rename_nickname",
  label: "修改昵称",
  description: "修改双方在当前会话里的称呼或备注",
  applyState: (prev, ctx) => ({
    ...prev,
    nickname: typeof ctx.args?.nickname === "string" ? ctx.args.nickname.trim() : prev.nickname,
  }),
  renderSystemText: (ctx, next) =>
    ctx.actor === "user"
      ? `你将 ${ctx.characterName} 的昵称修改为「${next.nickname || ctx.characterName}」`
      : `${ctx.characterName} 修改了昵称为「${next.nickname || ctx.characterName}」`,
  promptHint: (_ctx, next) =>
    next.nickname ? `[系统事件：昵称已更新为「${next.nickname}」]` : null,
});

registerInteraction({
  id: "mutual_block",
  label: "双向拉黑/解除",
  description: "切换拉黑状态（支持用户拉黑或角色拉黑）",
  applyState: (prev, ctx) => {
    const blocked = ctx.args?.blocked !== false;
    return ctx.actor === "user"
      ? { ...prev, blockedByUser: blocked }
      : { ...prev, blockedByCharacter: blocked };
  },
  renderSystemText: (ctx, next) => {
    const blocked = ctx.actor === "user" ? next.blockedByUser : next.blockedByCharacter;
    if (ctx.actor === "user") {
      return blocked ? `你已将 ${ctx.characterName} 加入黑名单` : `你已将 ${ctx.characterName} 移出黑名单`;
    }
    return blocked ? `${ctx.characterName} 已将你拉黑` : `${ctx.characterName} 已解除对你的拉黑`;
  },
  promptHint: (ctx, next) => {
    const blocked = ctx.actor === "user" ? next.blockedByUser : next.blockedByCharacter;
    return blocked ? "[系统事件：当前处于拉黑状态]" : "[系统事件：拉黑状态已解除]";
  },
});
