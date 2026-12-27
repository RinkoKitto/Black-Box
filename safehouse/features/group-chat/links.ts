import {
  loadChatSessions,
  persistCloudChatMessage,
  loadChatMessages,
  type ChatSession,
} from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { isWithinQuietHours } from "@/lib/quiet-hours";
import { isGroupMuted } from "@/lib/group-admin";
import type { RegisteredToolEntry } from "@/lib/core/tool-registry";

export function destinations(source: ChatSession, actor: string, sessions: ChatSession[]) {
  if (source.isBlacklisted || source.isSpectator || !actor) return [];
  if (source.isGroup) {
    if (
      !source.participantIds?.includes(actor) ||
      !source.groupLinks?.toPrivate ||
      isGroupMuted(source, actor)
    )
      return [];
    return sessions.filter((s) => !s.isGroup && !s.isBlacklisted && s.contactId === actor);
  }
  if (actor !== source.contactId) return [];
  return sessions.filter(
    (s) =>
      s.isGroup &&
      s.groupLinks?.toGroup &&
      !s.isSpectator &&
      !s.isBlacklisted &&
      s.participantIds?.includes(actor) &&
      !isGroupMuted(s, actor),
  );
}

export function groupHint(session: ChatSession, sessions: ChatSession[]) {
  if (session.isGroup)
    return session.groupLinks?.toPrivate
      ? "如有适合单独关心用户的事，成员可用「跨会话发言」私聊用户。不复述他人隐私，不必每轮发。"
      : "";
  const targets = destinations(session, session.contactId, sessions);
  return targets.length
    ? "仅在用户明确要求去群里发言时可使用「跨会话发言」。不要转发私聊记录。可选群：" +
        JSON.stringify(targets.map((s) => [s.id, s.groupName]))
    : "";
}

function requestsPost(input: string, target: ChatSession, choices: ChatSession[]) {
  if (/别|不要|不许|不用|禁止|不准|不想|没让|不要再|不能|勿|[?？]|don['’]t|do not/i.test(input)) return false;
  const named = choices.filter((c) => c.groupName && input.includes(c.groupName));
  if (choices.length > 1 && (named.length !== 1 || named[0].id !== target.id)) return false;
  const text = target.groupName ? input.replace(target.groupName, "群") : input;
  return /(?:^|[，。！\s]|请|帮我|麻烦)(?:你|你能|你可以)?(?:去|到|在|往|向)?[^我。！？]{0,10}群.{0,8}?(?:发|说|聊|问|通知|分享|打招呼|开个话题)(?!了|过)|(?:发|转告|分享|通知).{0,8}(?:到|给|去).{0,8}群|(?:post|send|say|ask).{0,32}\bgroup\b/i.test(
    text,
  );
}

export const linkTool: RegisteredToolEntry = {
  name: "跨会话发言",
  ownerFeature: "chat",
  effect: "write",
  maxCallsPerRequest: 1,
  chatScopes: ["chat", "group_chat"],
  description: "群成员私下关心用户；私聊中按用户要求去已授权的群发言。只发新正文。",
  parameters: {
    type: "object",
    properties: {
      groupId: { type: "string", description: "从私聊发往群时指定目标群 id" },
      text: { type: "string" },
    },
    required: ["text"],
  },
  async handler(call, ctx) {
    const fail = (error: string) => ({ name: call.name, success: false, error });
    const sessions = loadChatSessions();
    const source = sessions.find((s) => s.id === ctx.sessionId);
    const actor = loadCharacters().find((c) => c.id === ctx.characterId);
    const text = String(call.arguments?.text || "").trim();
    if (
      !source ||
      !!source.isGroup !== !!ctx.isGroup ||
      !actor ||
      ctx.isIsolatedBranch ||
      !ctx.requestId ||
      !text ||
      text.length > 1000 ||
      isWithinQuietHours(Date.now(), ctx.characterId)
    )
      return fail("会话、正文或时段不允许");
    const choices = destinations(source, actor.id, sessions);
    const target = source.isGroup ? choices[0] : choices.find((s) => s.id === call.arguments?.groupId);
    if (!target) return fail("目标会话未授权或成员不在群内");
    if (!source.isGroup) {
      const latest = loadChatMessages(source.id, 1)[0];
      if (latest?.role !== "user" || latest.isRetracted || !requestsPost(latest.content, target, choices))
        return fail("请先让用户确认要去群里发言");
    }
    const saved = await persistCloudChatMessage({
      sessionId: target.id,
      content: text,
      cloudMessageId: ["link", source.id, actor.id, ctx.requestId].join(":"),
      senderCharacterId: actor.id,
      senderName: actor.name,
    });
    if (!saved.message || saved.message.status === "rejected") return fail("未送达");
    if (saved.inserted)
      window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: target.id } }));
    return {
      name: call.name,
      success: true,
      data: saved.inserted ? "已送达" : "之前已送达，不重复发送",
      continueConversation: true,
    };
  },
};
