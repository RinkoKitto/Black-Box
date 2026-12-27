import { forModel } from "@/lib/ai-history";
// features/message-actions/store.ts — 贴表情、收藏统一持久化与提示词桥接

import { createKvStore } from "@/lib/core/kv-store";
import { emitAppEvent } from "@/lib/core/event-bus";
import { registerPromptContributor } from "@/lib/core/prompt-pipeline";
import { loadChatMessages, pushChatMessage, type ChatMessage } from "@/lib/chat-storage";

export const DEFAULT_REACTION_PALETTE = [
    "💖", "😂", "🥹", "🔥", "🫡", "😱", "😳",
    "👍", "😡", "😭", "🫶", "✨", "🤯", "💀",
];

export type FavoriteMessageRecord = {
    id: string;
    messageId: string;
    sessionId: string;
    characterId: string;
    characterName: string;
    senderRole: "user" | "assistant";
    content: string;
    savedBy: "user" | "ai";
    createdAt: string;
};

const reactionsStore = createKvStore<Record<string, string[]>>("safehouse-msg-reactions-v1", {});
const paletteStore = createKvStore<string[]>("safehouse-reaction-palette-v1", [...DEFAULT_REACTION_PALETTE]);
const favoritesStore = createKvStore<FavoriteMessageRecord[]>("safehouse-msg-favorites-v1", []);

let bridgeRegistered = false;

// ── 贴表情 ──────────────────────────────────────────

export function loadReactionPalette(): string[] {
    const raw = paletteStore.load();
    return Array.isArray(raw) && raw.length > 0 ? raw : [...DEFAULT_REACTION_PALETTE];
}

export function updateReactionPaletteSlot(index: number, emoji: string): string[] {
    const clean = emoji.trim();
    if (!clean) return loadReactionPalette();
    return paletteStore.update((list) => {
        const base = Array.isArray(list) && list.length > 0 ? [...list] : [...DEFAULT_REACTION_PALETTE];
        if (index >= 0 && index < base.length) {
            base[index] = clean;
        }
        return base;
    });
}

export function resetReactionPalette(): string[] {
    const fresh = [...DEFAULT_REACTION_PALETTE];
    paletteStore.save(fresh);
    return fresh;
}

export function loadAllReactions(): Record<string, string[]> {
    const raw = reactionsStore.load();
    return raw && typeof raw === "object" ? raw : {};
}

export function getMessageReactions(messageId: string): string[] {
    return loadAllReactions()[messageId] || [];
}

export function toggleMessageReaction(messageId: string, emoji: string): string[] {
    if (!messageId || !emoji) return [];
    let result: string[] = [];
    reactionsStore.update((map) => {
        const next = { ...(map || {}) };
        const cur = Array.isArray(next[messageId]) ? [...next[messageId]] : [];
        const idx = cur.indexOf(emoji);
        if (idx >= 0) {
            cur.splice(idx, 1);
        } else {
            cur.push(emoji);
        }
        if (cur.length === 0) {
            delete next[messageId];
        } else {
            next[messageId] = cur;
        }
        result = cur;
        return next;
    });
    return result;
}

/** 幂等添加表情（用于 AI 贴表情，已存在时不重复也不取消） */
export function addMessageReaction(messageId: string, emoji: string): string[] {
    const clean = emoji.trim();
    if (!messageId || !clean) return [];
    let result: string[] = [];
    reactionsStore.update((map) => {
        const next = { ...(map || {}) };
        const cur = Array.isArray(next[messageId]) ? [...next[messageId]] : [];
        if (!cur.includes(clean)) {
            cur.push(clean);
        }
        next[messageId] = cur.slice(-6);
        result = next[messageId];
        return next;
    });
    return result;
}

// ── 收藏 ────────────────────────────────────────────

export function loadFavorites(): FavoriteMessageRecord[] {
    const raw = favoritesStore.load();
    return Array.isArray(raw) ? raw : [];
}

export function isMessageFavorited(messageId: string): boolean {
    return loadFavorites().some((f) => f.messageId === messageId);
}

export function addFavoriteMessage(params: Omit<FavoriteMessageRecord, "id" | "createdAt">): FavoriteMessageRecord | null {
    if (!params.messageId || !params.content.trim()) return null;
    const existing = loadFavorites().find((f) => f.messageId === params.messageId && f.savedBy === params.savedBy);
    if (existing) return existing;

    const record: FavoriteMessageRecord = {
        ...params,
        content: params.content.trim().slice(0, 500),
        id: `fav_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
    };
    favoritesStore.update((list) => [record, ...(Array.isArray(list) ? list : [])].slice(0, 300));
    return record;
}

export function toggleUserFavorite(
    item: Omit<FavoriteMessageRecord, "id" | "createdAt" | "savedBy">,
    kind: "message" | "thought" = "message",
): ChatMessage | null {
    if (isMessageFavorited(item.messageId)) {
        removeFavoriteByMessageId(item.messageId);
        return null;
    }
    if (!addFavoriteMessage({ ...item, savedBy: "user" })) return null;
    return pushChatMessage({
        sessionId: item.sessionId,
        role: "system",
        noticeKind: kind === "thought" ? "thought" : "favorite",
        content: kind === "thought" ? `你收藏了 ${item.characterName} 的一条心声` : item.senderRole === "user" ? "你收藏了自己的一条消息" : `你收藏了 ${item.characterName} 的一条消息`,
    });
}

export function removeFavoriteById(id: string): FavoriteMessageRecord[] {
    return favoritesStore.update((list) => (Array.isArray(list) ? list.filter((f) => f.id !== id) : []));
}

export function removeFavoriteByMessageId(messageId: string): FavoriteMessageRecord[] {
    return favoritesStore.update((list) => (Array.isArray(list) ? list.filter((f) => f.messageId !== messageId) : []));
}

/** 删除消息时顺带清理其贴表情和收藏 */
export function cleanupDeletedMessageMeta(messageIds: string[]): void {
    if (messageIds.length === 0) return;
    const idSet = new Set(messageIds);
    reactionsStore.update((map) => {
        const next = { ...(map || {}) };
        for (const id of idSet) delete next[id];
        return next;
    });
    favoritesStore.update((list) => (Array.isArray(list) ? list.filter((f) => !idSet.has(f.messageId)) : []));
}

// ── 提示词桥接（贴表情互动 + AI 主动收藏标记） ──────────

const AI_FAV_TEST_REGEX = /\[FAV\][\s\S]*?\[\/FAV\]|\[FAV\]/i;
const AI_FAV_STRIP_REGEX = /\[FAV\][\s\S]*?\[\/FAV\]|\[FAV\]/gi;
const AI_REACT_MATCH_REGEX = /\[REACT\]([^\[]+?)\[\/REACT\]/gi;
const AI_REACT_STRIP_REGEX = /\[REACT\][\s\S]*?\[\/REACT\]|\[REACT\]/gi;

export function ensureMessageActionsBridgeRegistered(): void {
    if (bridgeRegistered) return;
    bridgeRegistered = true;

    registerPromptContributor({
        id: "message-actions-readonly",
        ownerFeature: "message-actions",
        priority: 75,
        build: (ctx) => {
            if (ctx.isGroup || !ctx.sessionId) return null;
            const lines: string[] = [];

            const reactionMap = loadAllReactions();
            const recentMsgs = forModel(loadChatMessages(ctx.sessionId, 24));
            const reactedLines: string[] = [];
            for (const m of recentMsgs) {
                const emojis = reactionMap[m.id];
                if (emojis && emojis.length > 0 && m.content.trim()) {
                    reactedLines.push(`- 「${m.content.trim().slice(0, 36)}」被贴了表情 ${emojis.join(" ")}`);
                }
            }
            if (reactedLines.length > 0) {
                lines.push(`最近消息贴表情：\n${reactedLines.slice(-4).join("\n")}`);
            }

            lines.push(
                "贴表情互动（偶尔自然使用，不必每轮都贴）：如果用户刚发的消息让你想顺手贴一个 emoji 回应（比如觉得好笑、心动、惊讶、心疼等），可在回复最末尾附带隐藏标记 [REACT]表情[/REACT]（只放 1 个 emoji，如 [REACT]😂[/REACT] 或 [REACT]💖[/REACT]），系统会自动把表情贴到用户那条消息的左上角。"
            );
            lines.push(
                "收藏互动（极少按需使用）：只有当用户刚刚说的某句话特别戳你、让你很想珍藏下来时，才在回复最末尾附带隐藏标记 [FAV][/FAV]，系统会自动帮你收藏用户上一句话并提示对方。"
            );

            return {
                id: "message-actions-readonly",
                position: "system_tail",
                content: `[消息互动参考]\n${lines.join("\n")}`,
            };
        },
    });
}

/** 从 AI 回复末尾提取 [FAV][/FAV]，替角色收藏用户上一句话并实时推送系统提示 */
export function extractAndApplyAiFavoriteTag(
    characterId: string,
    sessionId: string,
    characterName: string,
    text: string,
): string {
    if (!text) return text;
    if (!AI_FAV_TEST_REGEX.test(text)) return text;

    const cleanText = text.replace(AI_FAV_STRIP_REGEX, "").trim();
    if (characterId && sessionId) {
        const msgs = forModel(loadChatMessages(sessionId, 20));
        const lastUserMsg = [...msgs].reverse().find((m) => m.role === "user" && m.content.trim());
        if (lastUserMsg) {
            const already = loadFavorites().some((f) => f.messageId === lastUserMsg.id && f.savedBy === "ai");
            const added = addFavoriteMessage({
                messageId: lastUserMsg.id,
                sessionId,
                characterId,
                characterName,
                senderRole: "user",
                content: lastUserMsg.content,
                savedBy: "ai",
            });
            if (added && !already) {
                const notice = pushChatMessage({
                    sessionId,
                    role: "system",
                    noticeKind: "favorite",
                    content: `${characterName} 收藏了你的一条消息`,
                });
                emitAppEvent("message-actions-updated", { sessionId, systemMessage: notice });
            }
        }
    }
    return cleanText;
}

/** 从 AI 回复末尾提取 [REACT]表情[/REACT]，给用户上一条消息贴表情并即时刷新 UI */
export function extractAndApplyAiReactionTag(
    sessionId: string,
    text: string,
): string {
    if (!text || !/\[REACT\]/i.test(text)) return text;

    const matches = [...text.matchAll(AI_REACT_MATCH_REGEX)];
    const cleanText = text.replace(AI_REACT_STRIP_REGEX, "").trim();
    if (!sessionId || matches.length === 0) return cleanText;

    const rawEmoji = (matches[matches.length - 1]?.[1] || "").trim();
    // 仅接受简短表情（1~8 字符，避免模型误输出长文本）
    const emoji = rawEmoji && rawEmoji.length <= 8 && !/\s/.test(rawEmoji) ? rawEmoji : "";
    if (!emoji) return cleanText;

    const msgs = forModel(loadChatMessages(sessionId, 20));
    const lastUserMsg = [...msgs].reverse().find((m) => m.role === "user" && (m.content.trim() || m.mediaType));
    if (lastUserMsg) {
        addMessageReaction(lastUserMsg.id, emoji);
        emitAppEvent("message-actions-updated", { sessionId });
    }
    return cleanText;
}
