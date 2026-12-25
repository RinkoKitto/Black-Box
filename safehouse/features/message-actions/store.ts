// features/message-actions/store.ts — 贴表情、收藏、隐藏消息（不入 AI 上下文）统一持久化与提示词桥接

import { createKvStore } from "@/lib/core/kv-store";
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
const hiddenStore = createKvStore<Record<string, true>>("safehouse-msg-hidden-v1", {});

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

export function removeFavoriteById(id: string): FavoriteMessageRecord[] {
    return favoritesStore.update((list) => (Array.isArray(list) ? list.filter((f) => f.id !== id) : []));
}

export function removeFavoriteByMessageId(messageId: string): FavoriteMessageRecord[] {
    return favoritesStore.update((list) => (Array.isArray(list) ? list.filter((f) => f.messageId !== messageId) : []));
}

// ── 隐藏（不入 AI 上下文） ───────────────────────────

export function loadHiddenMessageMap(): Record<string, true> {
    const raw = hiddenStore.load();
    return raw && typeof raw === "object" ? raw : {};
}

export function isMessageHiddenFromAI(messageId: string): boolean {
    return Boolean(loadHiddenMessageMap()[messageId]);
}

export function setMessagesHiddenFromAI(messageIds: string[], hidden: boolean): Record<string, true> {
    if (messageIds.length === 0) return loadHiddenMessageMap();
    return hiddenStore.update((map) => {
        const next = { ...(map || {}) };
        for (const id of messageIds) {
            if (hidden) next[id] = true;
            else delete next[id];
        }
        return next;
    });
}

/** 供 chat-engine.ts 调用：过滤掉所有被用户标记为「隐藏（不入 AI 上下文）」的消息 */
export function filterHiddenMessagesForAI(messages: ChatMessage[]): ChatMessage[] {
    const map = loadHiddenMessageMap();
    if (Object.keys(map).length === 0) return messages;
    return messages.filter((m) => !map[m.id]);
}

/** 删除消息时顺带清理其贴表情、收藏和隐藏标记 */
export function cleanupDeletedMessageMeta(messageIds: string[]): void {
    if (messageIds.length === 0) return;
    const idSet = new Set(messageIds);
    reactionsStore.update((map) => {
        const next = { ...(map || {}) };
        for (const id of idSet) delete next[id];
        return next;
    });
    hiddenStore.update((map) => {
        const next = { ...(map || {}) };
        for (const id of idSet) delete next[id];
        return next;
    });
    favoritesStore.update((list) => (Array.isArray(list) ? list.filter((f) => !idSet.has(f.messageId)) : []));
}

// ── 提示词桥接（贴表情感知 + AI 主动收藏标记） ──────────

const AI_FAV_REGEX = /\[FAV\][\s\S]*?\[\/FAV\]|\[FAV\]/gi;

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
            const recentMsgs = loadChatMessages(ctx.sessionId, 24);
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

/** 从 AI 回复末尾提取 [FAV][/FAV]，替角色收藏用户上一句话并写入简洁系统提示 */
export function extractAndApplyAiFavoriteTag(
    characterId: string,
    sessionId: string,
    characterName: string,
    text: string,
): string {
    if (!text) return text;
    if (!AI_FAV_REGEX.test(text)) return text;

    const cleanText = text.replace(AI_FAV_REGEX, "").trim();
    if (characterId && sessionId) {
        const msgs = loadChatMessages(sessionId, 20);
        const lastUserMsg = [...msgs].reverse().find((m) => m.role === "user" && m.content.trim() && !isMessageHiddenFromAI(m.id));
        if (lastUserMsg) {
            const added = addFavoriteMessage({
                messageId: lastUserMsg.id,
                sessionId,
                characterId,
                characterName,
                senderRole: "user",
                content: lastUserMsg.content,
                savedBy: "ai",
            });
            if (added) {
                pushChatMessage({
                    sessionId,
                    role: "system",
                    content: `${characterName} 收藏了你的一条消息`,
                });
            }
        }
    }
    return cleanText;
}
