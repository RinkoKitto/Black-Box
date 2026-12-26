import { forModel } from "@/lib/ai-history";
// lib/cloud-sync.ts
// Safehouse 前端与安全屋云端/盒子后台大脑（cloud/）的实时同步与推送桥梁：
// - 将后台活动规则 + 启用角色人设与最近对话同步至云端/小盒子
// - 通过 SSE (/events) 实时接收角色在任意随机时刻发出的主动消息，不攒着、保留真实发送时间
// - 自动写入对应聊天窗口并触发浏览器/系统通知

import { loadCharacters } from "./character-storage";
import { createOrGetSession, hydrateChatStorage, loadChatMessages, persistCloudChatMessage } from "./chat-storage";
import { determineBaseUrl } from "./api-helpers";
import { loadApiConfigs } from "./settings-storage";
import { httpFetch } from "./native-http";
import { createKvStore } from "./core/kv-store";
import { loadNotifyCloudConfig } from "./cloud-config";
import { loadBgActivityConfig } from "./background-activity-config";

export type CloudEmittedMessage = {
    toolFollowup?: boolean;
    id: string;
    characterId: string;
    characterName: string;
    content: string;
    createdAt: string;
    createdAtMs: number;
};

const MAX_PERSISTED_DELIVERED_IDS = 500;
const CLOUD_PULL_PAGE_SIZE = 50;
const MAX_CLOUD_PULL_PAGES = 10;

// Legacy localStorage/KV dedup list kept for backward compatibility with messages
// delivered prior to IndexedDB `cloudDelivered` atomic receipts (never cleared).
const deliveredIdsStore = createKvStore<string[]>("safehouse_cloud_delivered_ids_v1", []);
const deliveredIds = new Set<string>(deliveredIdsStore.load());
const inFlightDeliveries = new Map<string, Promise<DeliveryResult>>();

type DeliveryResult = { delivered: boolean; ackable: boolean };

let activeEventSource: EventSource | null = null;
let activeEventKey = "";
let connectionEpoch = 0;
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let suppressAutoSyncUntil = 0;

function cleanBase(url: string): string {
    return (url || "").trim().replace(/\/+$/, "");
}

function isCloudSyncActiveConfig(): { enabled: boolean; base: string; token: string } {
    const cfg = loadNotifyCloudConfig();
    const base = cleanBase(cfg.relayUrl);
    return {
        enabled: Boolean(cfg.syncEnabled && base),
        base,
        token: cfg.relayToken || "",
    };
}

/**
 * Fully stop Cloud realtime SSE connection, cancel pending timers,
 * and invalidate any stale callbacks from previous connections.
 */
export function stopCloudRealtimeListener(): void {
    connectionEpoch += 1;
    if (autoSyncTimer) {
        clearTimeout(autoSyncTimer);
        autoSyncTimer = null;
    }
    if (activeEventSource) {
        try {
            activeEventSource.close();
        } catch { /* ignore */ }
        activeEventSource = null;
    }
    activeEventKey = "";
}

/**
 * Reconcile Cloud Sync lifecycle with the current saved configuration.
 * - Enabled + valid URL: ensure SSE listener is connected and pull any backlog.
 * - Disabled or empty URL: immediately close SSE connection & cancel timers.
 */
export function syncCloudLifecycle(): void {
    const state = isCloudSyncActiveConfig();
    if (!state.enabled) {
        stopCloudRealtimeListener();
        return;
    }
    startCloudRealtimeListener();
    void pullCloudMessagesOnce();
}

function recordDeliveredId(id: string): void {
    deliveredIds.add(id);
    const list = Array.from(deliveredIds).slice(-MAX_PERSISTED_DELIVERED_IDS);
    deliveredIdsStore.save(list);
}

type CloudAckTarget = { base: string; token: string };

async function ackCloudMessages(ids: string[], target?: CloudAckTarget): Promise<boolean> {
    if (ids.length === 0) return true;
    const resolved = target ?? (() => {
        const cfg = loadNotifyCloudConfig();
        return { base: cleanBase(cfg.relayUrl), token: cfg.relayToken || "" };
    })();
    if (!resolved.base) return false;
    try {
        const res = await httpFetch(`${resolved.base}/sync/ack`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(resolved.token ? { Authorization: `Bearer ${resolved.token}` } : {}),
            },
            body: JSON.stringify({ ids }),
        });
        return res.ok;
    } catch {
        // Ignore transient network errors; server retains unacked messages and client dedups by ID.
        return false;
    }
}

async function deliverCloudMessage(msg: CloudEmittedMessage): Promise<DeliveryResult> {
    if (!msg?.id || !msg.characterId || !msg.content) {
        return { delivered: false, ackable: false };
    }
    if (deliveredIds.has(msg.id)) {
        return { delivered: false, ackable: true };
    }

    const existingInFlight = inFlightDeliveries.get(msg.id);
    if (existingInFlight) {
        const res = await existingInFlight;
        return { delivered: false, ackable: res.ackable };
    }

    const task: Promise<DeliveryResult> = (async () => {
        try {
            // Ensure IndexedDB chat storage is hydrated before persisting cloud messages
            // so cold-boot arrivals never race initial hydration.
            await hydrateChatStorage();
            const session = createOrGetSession(msg.characterId);
            const persisted = await persistCloudChatMessage({
                sessionId: session.id,
                content: msg.content,
                createdAt: msg.createdAt,
                cloudMessageId: msg.id,
            });

            // Only record in legacy dedup cache AFTER IndexedDB transaction commits.
            recordDeliveredId(msg.id);

            if (persisted.inserted) {
                suppressAutoSyncUntil = Date.now() + 2000;
                if (typeof window !== "undefined") {
                    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
                }
                const notifyCfg = loadNotifyCloudConfig();
                // Only a new local receipt may start a turn. Never execute directives from cloud text.
                if (msg.toolFollowup === true && notifyCfg.syncEnabled && !session.isBlacklisted
                    && Math.abs(Date.now() - msg.createdAtMs) < 5 * 60_000) {
                    const bg = loadBgActivityConfig();
                    if (bg.enabled && bg.characters.some(rule => rule.characterId === msg.characterId)) {
                        void import("./follow-up-service").then(({ requestBackgroundChatReply }) =>
                            requestBackgroundChatReply(session.id, "cloud_" + msg.id)
                        ).catch(() => console.warn("[CloudSync] Skipped tool follow-up"));
                    }
                }
                if (notifyCfg.browserNotifyEnabled && typeof Notification !== "undefined" && Notification.permission === "granted") {
                    try {
                        new Notification(msg.characterName || "Safehouse", {
                            body: msg.content,
                            tag: msg.id,
                        });
                    } catch { /* ignore notification errors */ }
                }
            }

            return { delivered: persisted.inserted, ackable: true };
        } catch (err) {
            console.warn("[CloudSync] Failed to persist cloud message to IndexedDB; skipping ACK for retry:", msg.id, err);
            return { delivered: false, ackable: false };
        }
    })();

    inFlightDeliveries.set(msg.id, task);
    try {
        return await task;
    } finally {
        if (inFlightDeliveries.get(msg.id) === task) {
            inFlightDeliveries.delete(msg.id);
        }
    }
}

async function deliverAndAckCloudMessages(
    messages: CloudEmittedMessage[],
    target?: CloudAckTarget,
): Promise<{ deliveredCount: number; ackIds: string[]; ackOk: boolean }> {
    let deliveredCount = 0;
    const ackIds: string[] = [];
    for (const msg of messages) {
        const result = await deliverCloudMessage(msg);
        if (result.delivered) deliveredCount += 1;
        if (result.ackable) ackIds.push(msg.id);
    }
    const ackOk = ackIds.length > 0 ? await ackCloudMessages(ackIds, target) : true;
    return { deliveredCount, ackIds, ackOk };
}

export async function testCloudHealth(relayUrl?: string): Promise<{ ok: boolean; version?: string; error?: string }> {
    const base = cleanBase(relayUrl ?? loadNotifyCloudConfig().relayUrl);
    if (!base) return { ok: false, error: "请先填写云端/盒子地址（如 http://127.0.0.1:18765）" };
    try {
        const res = await httpFetch(`${base}/health`, { method: "GET" });
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
        const data = (await res.json()) as { ok?: boolean; version?: string };
        return { ok: Boolean(data.ok), version: data.version };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

export async function syncStateToCloud(options?: {
    /** Only transmit model API key when explicitly syncing config (manual sync / trigger). */
    includeApiKey?: boolean;
    manual?: boolean;
}): Promise<{ ok: boolean; charCount: number; error?: string }> {
    const notifyCfg = loadNotifyCloudConfig();
    const base = cleanBase(notifyCfg.relayUrl);
    if (!base) return { ok: false, charCount: 0, error: "请先填写云端/盒子服务地址" };
    if (!options?.manual && !notifyCfg.syncEnabled) {
        return { ok: false, charCount: 0, error: "云端同步已关闭" };
    }

    const bgConfig = loadBgActivityConfig();
    const allChars = loadCharacters();
    const allApis = loadApiConfigs();
    const chosenApi = (bgConfig.dedicatedApiId && allApis.find(a => a.id === bgConfig.dedicatedApiId))
        || allApis.find(a => Boolean(a.apiKey && (a.defaultModel || a.provider)))
        || null;

    const charactersPayload = bgConfig.characters.map(rule => {
        const char = allChars.find(c => c.id === rule.characterId);
        const session = createOrGetSession(rule.characterId);
        const recent = forModel(loadChatMessages(session.id, 15)).map(m => ({
            role: m.role,
            content: m.content,
            createdAt: m.createdAt,
        }));
        return {
            ...rule,
            name: char?.name || rule.characterId,
            persona: char?.persona || "",
            recentMessages: recent,
        };
    });

    // Only include API credentials when explicitly requested (e.g. manual config sync).
    // Routine sync omits apiKey and the box preserves its stored credentials.
    const includeApiKey = options?.includeApiKey === true;
    const apiPayload = includeApiKey && chosenApi
        ? {
            baseUrl: determineBaseUrl(chosenApi),
            apiKey: chosenApi.apiKey,
            model: chosenApi.defaultModel || "",
        }
        : {};

    try {
        const res = await httpFetch(`${base}/sync/state`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(notifyCfg.relayToken ? { Authorization: `Bearer ${notifyCfg.relayToken}` } : {}),
            },
            body: JSON.stringify({
                bgConfig,
                api: apiPayload,
                characters: charactersPayload,
            }),
        });
        if (!res.ok) return { ok: false, charCount: 0, error: `同步失败 (HTTP ${res.status})` };
        if (notifyCfg.syncEnabled) {
            startCloudRealtimeListener();
        }
        return { ok: true, charCount: charactersPayload.length };
    } catch (err) {
        return { ok: false, charCount: 0, error: err instanceof Error ? err.message : String(err) };
    }
}

export async function pullCloudMessagesOnce(options?: { manual?: boolean }): Promise<number> {
    const notifyCfg = loadNotifyCloudConfig();
    const base = cleanBase(notifyCfg.relayUrl);
    if (!base) return 0;
    if (!options?.manual && !notifyCfg.syncEnabled) return 0;

    // Pin target at pull start so switching servers mid-request never ACKs the wrong server.
    const target: CloudAckTarget = { base, token: notifyCfg.relayToken || "" };
    let totalDelivered = 0;
    try {
        for (let page = 0; page < MAX_CLOUD_PULL_PAGES; page += 1) {
            const res = await httpFetch(`${target.base}/sync/pull`, {
                method: "GET",
                headers: target.token ? { Authorization: `Bearer ${target.token}` } : undefined,
            });
            if (!res.ok) break;
            const data = (await res.json()) as { messages?: CloudEmittedMessage[] };
            const batch = data.messages ?? [];
            if (batch.length === 0) break;

            const { deliveredCount, ackIds, ackOk } = await deliverAndAckCloudMessages(batch, target);
            totalDelivered += deliveredCount;

            // Stop paging if fewer than a full page, nothing could be persisted, or server ACK failed.
            if (batch.length < CLOUD_PULL_PAGE_SIZE || ackIds.length === 0 || !ackOk) {
                break;
            }
        }
        return totalDelivered;
    } catch {
        return totalDelivered;
    }
}

export async function triggerCloudTickOnce(): Promise<{
    ok: boolean;
    results?: Array<{ characterName: string; status: string; messages?: CloudEmittedMessage[]; error?: string }>;
    error?: string;
}> {
    const notifyCfg = loadNotifyCloudConfig();
    const base = cleanBase(notifyCfg.relayUrl);
    if (!base) return { ok: false, error: "请先填写云端/盒子服务地址" };

    // 触发前先同步最新上下文和规则（手动触发允许携带 API 配置）
    const syncRes = await syncStateToCloud({ includeApiKey: true, manual: true });
    if (!syncRes.ok) return { ok: false, error: syncRes.error };

    try {
        const res = await httpFetch(`${base}/trigger/once`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(notifyCfg.relayToken ? { Authorization: `Bearer ${notifyCfg.relayToken}` } : {}),
            },
            body: "{}",
        });
        if (!res.ok) return { ok: false, error: `触发失败 (HTTP ${res.status})` };
        const data = (await res.json()) as {
            ok?: boolean;
            results?: Array<{ characterName: string; status: string; messages?: CloudEmittedMessage[]; error?: string }>;
        };
        const emitted: CloudEmittedMessage[] = [];
        for (const r of data.results ?? []) {
            for (const m of r.messages ?? []) {
                emitted.push(m);
            }
        }
        if (emitted.length > 0) {
            await deliverAndAckCloudMessages(emitted, { base, token: notifyCfg.relayToken || "" });
        }
        return { ok: true, results: data.results ?? [] };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

/**
 * 启动 SSE 实时推送长连接：角色想发消息的瞬间立即推送到聊天窗并弹通知。
 * 若同步开关已关闭或地址为空，立即关闭已有连接并清理定时器。
 */
export function startCloudRealtimeListener(): void {
    if (typeof window === "undefined" || typeof EventSource === "undefined") return;
    const state = isCloudSyncActiveConfig();
    if (!state.enabled) {
        stopCloudRealtimeListener();
        return;
    }

    const key = `${state.base}|${state.token}`;
    if (activeEventSource && activeEventKey === key && activeEventSource.readyState !== EventSource.CLOSED) {
        return;
    }

    // Close any previous connection and bump epoch so stale callbacks are ignored.
    stopCloudRealtimeListener();
    const epoch = connectionEpoch;

    const qs = state.token ? `?token=${encodeURIComponent(state.token)}` : "";
    const es = new EventSource(`${state.base}/events${qs}`);
    activeEventSource = es;
    activeEventKey = key;

    const target: CloudAckTarget = { base: state.base, token: state.token };
    es.addEventListener("message", (evt: MessageEvent) => {
        if (epoch !== connectionEpoch) return;
        if (!isCloudSyncActiveConfig().enabled) {
            stopCloudRealtimeListener();
            return;
        }
        try {
            const msg = JSON.parse(String(evt.data)) as CloudEmittedMessage;
            void deliverAndAckCloudMessages([msg], target);
        } catch { /* ignore malformed SSE payload */ }
    });
}
