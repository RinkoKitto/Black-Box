// lib/chat-db.ts
// IndexedDB persistence layer for chat data using Dexie.js.
// Provides async persistence behind the synchronous in-memory cache in chat-storage.ts.

import Dexie from "dexie";
import { emitAppEvent } from "./core/event-bus";
import type { DaySummary, HistoryBlock, HistoryKey, HistoryRow, HistoryState } from "@/features/chat-history/model";
import { trackWrite } from "./pending-writes";
import type { ChatMessage, ChatSession, ChatContact } from "./chat-storage";

// ── Database Schema ──────────────────────────────

export type CloudDeliveredRecord = {
    id: string;
    messageId: string;
    sessionId: string;
    deliveredAt: number;
};

class ChatDatabase extends Dexie {
    localNotes!: Dexie.Table<import("@/features/memory/local").LocalNote, string>;
    noteQueue!: Dexie.Table<{ id: string; sessionId: string; at: string }, string>;
    messages!: Dexie.Table<ChatMessage, string>;
    sessions!: Dexie.Table<ChatSession, string>;
    contacts!: Dexie.Table<ChatContact, string>;
    cloudDelivered!: Dexie.Table<CloudDeliveredRecord, string>;

    history!: Dexie.Table<HistoryRow, HistoryKey>;
    historyBlocks!: Dexie.Table<HistoryBlock, [string, number]>;
    historyDays!: Dexie.Table<DaySummary, [string, string]>;
    historyState!: Dexie.Table<HistoryState, string>;
    historyDirty!: Dexie.Table<{ id: string }, string>;

    constructor() {
        super("AiPhoneChatDB");
        this.version(1).stores({
            messages: "id, sessionId, createdAt",
            sessions: "id, contactId",
            contacts: "id, characterId",
        });
        this.version(2).stores({
            messages: "id, sessionId, createdAt",
            sessions: "id, contactId",
            contacts: "id, characterId",
            cloudDelivered: "id, sessionId, deliveredAt",
        });
        this.version(3).stores({
            messages: "id, sessionId, createdAt, [sessionId+order]",
            history: "[sessionId+at+id], &id",
            historyBlocks: "[sessionId+hour], *terms",
            historyDays: "[sessionId+day]",
            historyState: "id",
            historyDirty: "id",
        });
        this.version(4).stores({
            localNotes: "id, sessionId, [sessionId+at]",
            noteQueue: "id, sessionId, [sessionId+at]",
        });
    }
}

export const chatDb = new ChatDatabase();

// 旧同步调用方仍依赖完整缓存。按主键分段读取，避免单个巨型请求占满主线程。
async function loadMessageCache() {
    const messages: ChatMessage[] = [];
    for (;;) {
        const tail = messages.at(-1);
        const rows = await (tail ? chatDb.messages.where("id").above(tail.id) : chatDb.messages.orderBy("id"))
            .limit(1500).toArray();
        messages.push(...rows);
        if (rows.length < 1500) return messages;
    }
}

// 与原文同事务落待更新 ID。索引另行分片消费，失败可重试，不会提前确认云消息。
async function markHistory(ids: string[]) {
    const state = await chatDb.historyState.get("progress");
    if (state) {
        const changed = state.ready ? ids : ids.filter(id => state.through !== undefined && id <= state.through);
        if (changed.length) await chatDb.historyDirty.bulkPut(changed.map(id => ({ id })));
    }
    Dexie.currentTransaction!.on("complete", () => {
        emitAppEvent("chat-history-changed");
        if (state?.ready && ids.length) scheduleHistoryUpdate();
    });
}

let updateTimer: number | undefined;
function scheduleHistoryUpdate() {
    if (updateTimer !== undefined) return;
    updateTimer = window.setTimeout(() => {
        updateTimer = undefined;
        void import("@/features/chat-history/index").then(h => h.ensureHistory())
            .catch(error => console.warn("[ChatDB] history will retry on next read", error));
    }, 200);
}

async function queueNotes(rows: ChatMessage[]) {
    const items = rows.filter(row => (row.role === "assistant" || row.role === "user") && typeof row.content==="string" && row.content.trim());
    if (!items.length) return;
    const old = await chatDb.messages.bulkGet(items.map(row => row.id));
    const fresh = items.filter((_, i) => !old[i]);
    if (!fresh.length) return;
    await chatDb.noteQueue.bulkPut(fresh.map(({ id, sessionId, createdAt }) => ({ id, sessionId, at: createdAt })));
    Dexie.currentTransaction?.on("complete", () => {
        void import("@/features/memory/local").then(({ scheduleNotes }) => {
            for (const id of new Set(fresh.map(row => row.sessionId))) scheduleNotes(id);
        }).catch(error => console.warn("[LocalMemory] 初始化失败", error));
    });
}

const messageStores = [chatDb.messages, chatDb.noteQueue, chatDb.historyDirty, chatDb.historyState];

function writeMessages(rows: ChatMessage[]) {
    return chatDb.transaction("rw", messageStores, async () => {
        await queueNotes(rows);
        await chatDb.messages.bulkPut(rows);
        await markHistory(rows.map(row => row.id));
    });
}

// ── Initialization + Migration from localStorage ──

const LS_MESSAGES_KEY = "ai_phone_chat_messages_v1";
const LS_SESSIONS_KEY = "ai_phone_chat_sessions_v1";
const LS_CONTACTS_KEY = "ai_phone_chat_contacts_v1";
const LS_MIGRATED_FLAG = "ai_phone_idb_migrated_v1";

/**
 * Initialize IndexedDB and migrate data from localStorage if needed.
 * Returns the loaded data for the in-memory caches.
 */
export async function initChatDb(): Promise<{
    messages: ChatMessage[];
    sessions: ChatSession[];
    contacts: ChatContact[];
}> {
    if (typeof window === "undefined") {
        return { messages: [], sessions: [], contacts: [] };
    }

    if (!window.localStorage.getItem(LS_MIGRATED_FLAG)) {
        // Keep the emptiness check and all three imports in one transaction, even across tabs.
        const imported = await chatDb.transaction("rw", [...messageStores, chatDb.sessions, chatDb.contacts], async () => {
            if (await chatDb.messages.count() || await chatDb.sessions.count() || await chatDb.contacts.count()) {
                return null;
            }
            const messages = legacyRows<ChatMessage>(LS_MESSAGES_KEY);
            const sessions = legacyRows<ChatSession>(LS_SESSIONS_KEY);
            const contacts = legacyRows<ChatContact>(LS_CONTACTS_KEY);
            if (messages.length) {
                await chatDb.messages.bulkAdd(messages);
                await markHistory(messages.map(row => row.id));
            }
            if (sessions.length) await chatDb.sessions.bulkAdd(sessions);
            if (contacts.length) await chatDb.contacts.bulkAdd(contacts);
            return { messages, sessions, contacts };
        });
        if (imported) {
            // Failed imports reject hydration. Never delete source data until commit.
            if (markMigrated()) {
                try {
                    for (const key of [LS_MESSAGES_KEY, LS_SESSIONS_KEY, LS_CONTACTS_KEY]) {
                        window.localStorage.removeItem(key);
                    }
                } catch {
                    console.warn("[ChatDB] Legacy keys retained after successful migration");
                }
            }
            return imported;
        }
    }

    // Already migrated: load from IndexedDB (with retries)
    const loaded = await loadFromIndexedDbWithRetries();
    if (!loaded) {
        throw new Error("[ChatDB] Failed to load after 3 attempts");
    }
    if (!window.localStorage.getItem(LS_MIGRATED_FLAG)) markMigrated();
    return loaded;
}

/** 写迁移标记；失败（如 localStorage 配额满）只是性能问题，不应升级成数据事故。 */
function markMigrated(): boolean {
    try {
        window.localStorage.setItem(LS_MIGRATED_FLAG, "1");
        return true;
    } catch (err) {
        console.warn("[ChatDB] Failed to persist migration flag:", err);
        return false;
    }
}

/** 从 IndexedDB 读取全部数据，失败重试最多 3 次；全部失败返回 null（由调用方决定是否抛错）。 */
async function loadFromIndexedDbWithRetries(): Promise<{
    messages: ChatMessage[];
    sessions: ChatSession[];
    contacts: ChatContact[];
} | null> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const [messages, sessions, contacts] = await Promise.all([
                loadMessageCache(),
                chatDb.sessions.toArray(),
                chatDb.contacts.toArray(),
            ]);
            console.log(`[ChatDB] Loaded from IndexedDB: ${messages.length} messages, ${sessions.length} sessions, ${contacts.length} contacts`);
            return { messages, sessions, contacts };
        } catch (err) {
            lastErr = err;
            console.warn(`[ChatDB] Load attempt ${attempt + 1}/3 failed:`, err);
            if (attempt < 2) {
                await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
                try { if (!chatDb.isOpen()) await chatDb.open(); } catch {}
            }
        }
    }
    console.error("[ChatDB] All load attempts failed:", lastErr);
    return null;
}

function legacyRows<T>(key: string): T[] {
    const raw = window.localStorage.getItem(key);
    const rows: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== "string" || !row.id.trim())) {
        throw new Error("[ChatDB] Invalid legacy table: " + key);
    }
    return rows;
}

// ── Async persistence helpers (fire-and-forget) ──

export function dbPutMessage(msg: ChatMessage): void {
    trackWrite(writeMessages([msg])).catch(err => console.warn("[ChatDB] put message failed:", err));
}

export type CloudSessionPatch = {
    lastMessagePreview?: string;
    incrementUnread: boolean;
    fallbackSession?: ChatSession;
};

/**
 * Atomically persist an incoming cloud message together with its delivery receipt
 * and session preview/unread update in a single IndexedDB read-write transaction.
 *
 * - Computes `order` and `unreadCount` INSIDE the transaction from live committed DB
 *   state so concurrent arrivals for the same session never lose unread counts or
 *   collide on message order.
 * - Rejects if IndexedDB fails so callers will NOT ACK the server or notify the user.
 * - Returns `{ inserted: false }` if the cloudId or deterministic messageId already exists.
 */
export async function dbPutCloudMessageAtomic(
    msg: ChatMessage,
    cloudId: string,
    sessionPatch?: CloudSessionPatch,
): Promise<{ inserted: boolean; message: ChatMessage; updatedSession?: ChatSession }> {
    return trackWrite(
        chatDb.transaction("rw", [...messageStores, chatDb.cloudDelivered, chatDb.sessions], async () => {
            const existingDelivered = await chatDb.cloudDelivered.get(cloudId);
            if (existingDelivered) {
                const existing = await chatDb.messages.get(existingDelivered.messageId);
                return { inserted: false, message: existing ?? msg };
            }
            const existingMsg = await chatDb.messages.get(msg.id);
            if (existingMsg) {
                await chatDb.cloudDelivered.put({
                    id: cloudId,
                    messageId: existingMsg.id,
                    sessionId: existingMsg.sessionId,
                    deliveredAt: Date.now(),
                });
                return { inserted: false, message: existingMsg };
            }

            // Compute next order atomically inside the transaction from live DB rows.
            const latest = await chatDb.messages.where("[sessionId+order]")
                .between([msg.sessionId, -Infinity], [msg.sessionId, Infinity]).last();
            const dbMaxOrder = latest?.order ?? -1;
            const requestedOrder = typeof msg.order === "number" && Number.isFinite(msg.order) ? msg.order : 0;
            const committedMsg: ChatMessage = {
                ...msg,
                order: Math.max(dbMaxOrder + 1, requestedOrder),
            };

            await queueNotes([committedMsg]);
            await chatDb.messages.put(committedMsg);
            await markHistory([committedMsg.id]);
            await chatDb.cloudDelivered.put({
                id: cloudId,
                messageId: committedMsg.id,
                sessionId: committedMsg.sessionId,
                deliveredAt: Date.now(),
            });

            let updatedSession: ChatSession | undefined;
            if (sessionPatch) {
                const liveSession = (await chatDb.sessions.get(committedMsg.sessionId)) ?? sessionPatch.fallbackSession;
                if (liveSession) {
                    updatedSession = {
                        ...liveSession,
                        lastMessageId: committedMsg.id,
                        lastMessagePreview: sessionPatch.lastMessagePreview || liveSession.lastMessagePreview,
                        updatedAt: committedMsg.createdAt,
                        unreadCount: sessionPatch.incrementUnread
                            ? Math.max(0, liveSession.unreadCount || 0) + 1
                            : (liveSession.unreadCount || 0),
                    };
                    await chatDb.sessions.put(updatedSession);
                }
            }

            return { inserted: true, message: committedMsg, updatedSession };
        }),
    );
}

export function dbPutMessages(msgs: ChatMessage[]): void {
    trackWrite(writeMessages(msgs)).catch(err => console.warn("[ChatDB] bulkPut messages failed:", err));
}

// 可等待、错误上抛、分块提交的批量写入。导入聊天记录这类大批量落库必须
// 感知真实结果（配额满/写入失败要能反馈给用户），且分块避免巨型单事务
// 卡死主线程；每块之间自然让出事件循环，页面保持可响应。
const DB_BULK_PUT_CHUNK = 2000;
export async function dbBulkPutMessages(msgs: ChatMessage[]): Promise<void> {
    if (msgs.length === 0) return;
    for (let start = 0; start < msgs.length; start += DB_BULK_PUT_CHUNK) {
        await writeMessages(msgs.slice(start, start + DB_BULK_PUT_CHUNK));
    }
}

export function dbDeleteMessage(id: string): void {
    dbDeleteMessagesByIds([id]);
}

async function dbClearSessionHistory(sessionId: string) {
    await chatDb.history.where(":id").between([sessionId, -Infinity, ""], [sessionId, Infinity, ""]).delete();
    await chatDb.historyDays.where(":id").between([sessionId, ""], [sessionId, "\uffff"]).delete();
    await chatDb.historyBlocks.where(":id").between([sessionId, -Infinity], [sessionId, Infinity]).delete();
}

export function dbDeleteMessagesBySession(sessionId: string): void {
    trackWrite(chatDb.transaction("rw", [...messageStores, chatDb.history, chatDb.historyDays, chatDb.historyBlocks], async () => {
        await chatDb.messages.where("sessionId").equals(sessionId).delete();
        await chatDb.noteQueue.where("sessionId").equals(sessionId).delete();
        await dbClearSessionHistory(sessionId);
        await markHistory([]);
    }))
        .catch(err => console.warn("[ChatDB] delete session messages failed:", err));
}

export function dbDeleteMessagesByIds(ids: string[]): void {
    trackWrite(chatDb.transaction("rw", messageStores, async () => {
        await chatDb.noteQueue.bulkDelete(ids);
        await chatDb.messages.bulkDelete(ids);
        await markHistory(ids);
    })).catch(err => console.warn("[ChatDB] bulkDelete messages failed:", err));
}

export function dbPutSession(session: ChatSession): void {
    trackWrite(chatDb.sessions.put(session)).catch(err => console.warn("[ChatDB] put session failed:", err));
}

export function dbPutSessions(sessions: ChatSession[]): void {
    trackWrite(chatDb.sessions.bulkPut(sessions)).catch(err => console.warn("[ChatDB] bulkPut sessions failed:", err));
}

export function dbReplaceSessions(sessions: ChatSession[]): void {
    trackWrite(chatDb.transaction("rw", chatDb.sessions, async () => {
        await chatDb.sessions.clear();
        await chatDb.sessions.bulkPut(sessions);
    })).catch(err => console.warn("[ChatDB] replace sessions failed:", err));
}

export function dbDeleteSession(id: string): void {
    trackWrite(chatDb.sessions.delete(id)).catch(err => console.warn("[ChatDB] delete session failed:", err));
}

export function dbPutContacts(contacts: ChatContact[]): void {
    trackWrite(chatDb.contacts.bulkPut(contacts)).catch(err => console.warn("[ChatDB] bulkPut contacts failed:", err));
}

export function dbClearContacts(): void {
    trackWrite(chatDb.contacts.clear()).catch(err => console.warn("[ChatDB] clear contacts failed:", err));
}

export function dbReplaceContacts(contacts: ChatContact[]): void {
    trackWrite(chatDb.transaction("rw", chatDb.contacts, async () => {
        await chatDb.contacts.clear();
        await chatDb.contacts.bulkPut(contacts);
    })).catch(err => console.warn("[ChatDB] replaceContacts failed:", err));
}
