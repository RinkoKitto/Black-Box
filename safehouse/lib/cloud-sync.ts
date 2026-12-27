import { forModel } from "@/lib/ai-history";
// lib/cloud-sync.ts
// Safehouse 前端与安全屋云端/盒子后台大脑（cloud/）的实时同步与推送桥梁：
// - 同步后台角色规则、城市映射与互动概况，不发送聊天原文
// - 通过 SSE (/events) 实时接收角色在任意随机时刻发出的主动消息，不攒着、保留真实发送时间
// - 自动写入对应聊天窗口并触发浏览器/系统通知

import { loadCharacters } from "./character-storage";
import { getSystemTimeZone } from "./character-time";
import { createOrGetSession, hydrateChatStorage, loadChatAppSettings, loadChatMessages, persistCloudChatMessage } from "./chat-storage";
import { chatDb } from "./chat-db";
import { autoTranslateMessages } from "./chat-auto-translate";
import { getChatLanguagePrompt } from "./chat-language";
import { loadChatSettings } from "@/features/chat-settings/store";
import { worldSettings } from "@/features/chat-settings/world";
import { emitAppEvent } from "./core/event-bus";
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
const worldTimers = new Map<string, ReturnType<typeof setTimeout>>();
const worldSyncs = new Map<string, Promise<void>>();
type SyncStatus = { successAt?: number; error?: string; pending?: boolean; unavailable?: boolean };
const statuses = createKvStore<Record<string, SyncStatus>>("safehouse-world-sync-v1", {});

export function worldSyncStatus(id: string): SyncStatus {
    if (!isCloudSyncActiveConfig().enabled) return { error: "云端同步未开启", unavailable: true };
    if (!loadBgActivityConfig().characters.some(c => c.characterId === id)) return { error: "请先将当前角色加入后台活动", unavailable: true };
    return statuses.load()[id] ?? {};
}

function recordSync(id: string, status: SyncStatus) {
    const prev = statuses.load();
    statuses.save({ ...prev, [id]: { successAt: prev[id]?.successAt, ...status } });
    emitAppEvent("world-sync-status", { characterId: id });
}

function savedWorld(id: string, roleZone?: string) {
    return worldSettings(loadChatSettings(id), roleZone, loadChatAppSettings().timeAware);
}

const upgrade = "云端未支持世界同步，请升级至 0.1.2 或更高版本";

export function resetWorldStatus(id?: string) {
    if (!id) statuses.save({});
    else {
        const state = statuses.load();
        delete state[id];
        statuses.save(state);
    }
}

export async function pauseCloud(relayUrl: string, token: string, characterId?: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await httpFetch(cleanBase(relayUrl) + "/sync/pause", {
            method: "POST", signal: controller.signal,
            headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
            body: JSON.stringify({ characterId }),
        });
        if (response.ok && (await response.json()).ok) return characterId
            ? "云端已移除该角色" : "云端已停止主动消息和天气更新。恢复时请重新同步后台规则";
        if (response.status === 404) return upgrade + "，旧端请手动停止后台活动";
    } catch { /* The server may still be running. Never confirm an unacknowledged stop. */ }
    finally { clearTimeout(timer); }
    return "本机已关闭。未收到云端停用确认，请重试或在盒子上停止后台活动";
}

export function scheduleWorldSync(id: string, immediate = false) {
    const { enabled, base, token } = isCloudSyncActiveConfig();
    if (!id || !enabled || !loadBgActivityConfig().characters.some(c => c.characterId === id)) return;
    clearTimeout(worldTimers.get(id));
    recordSync(id, { pending: true });
    const epoch = connectionEpoch;
    worldTimers.set(id, setTimeout(() => {
        worldTimers.delete(id);
        // Keep writes ordered if another edit arrives before the previous response.
        const task = (worldSyncs.get(id) ?? Promise.resolve()).then(async () => {
            if (epoch !== connectionEpoch || !loadBgActivityConfig().characters.some(c => c.characterId === id)) return;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 10000);
            let status: SyncStatus;
            try {
                const world = savedWorld(id, loadCharacters().find(c => c.id === id)?.timeZone);
                const response = await httpFetch(base + "/sync/world", {
                    method: "POST", signal: controller.signal,
                    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
                    body: JSON.stringify({ characterId: id, world, languagePrompt: getChatLanguagePrompt(createOrGetSession(id).id) }),
                });
                if (response.status === 404) throw new Error(upgrade);
                if (response.status === 409) throw new Error("请先在云端设置同步角色与后台规则");
                if (!response.ok) throw new Error("同步失败 HTTP " + response.status);
                const ack = await response.json();
                if (!ack.ok || !ack.capabilities?.includes("world-v1")) throw new Error(upgrade);
                status = { successAt: Date.now() };
            } catch (error) {
                status = { error: controller.signal.aborted ? "同步超时" : error instanceof Error ? error.message : "同步失败" };
            } finally {
                clearTimeout(timer);
            }
            if (epoch === connectionEpoch && !worldTimers.has(id) && worldSyncs.get(id) === task) recordSync(id, status);
        }).finally(() => {
            if (worldSyncs.get(id) === task) worldSyncs.delete(id);
        });
        worldSyncs.set(id, task);
    }, immediate ? 0 : 750));
}

function retryWorldSync() {
    const state = statuses.load();
    for (const rule of loadBgActivityConfig().characters) {
        const entry = state[rule.characterId];
        if (entry?.pending || entry?.error) scheduleWorldSync(rule.characterId);
    }
}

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
    for (const timer of worldTimers.values()) clearTimeout(timer);
    worldTimers.clear();
    if (typeof window !== "undefined") window.removeEventListener?.("online", retryWorldSync);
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
            // Legacy relays may send sticker markup without a permitted local asset.
            const content = msg.content.replace(/[\[【]\s*(?:表情包?|贴纸|貼紙|sticker|stamp|スタンプ|CHAT_EMOJI)\s*[:：][^\]】]*[\]】]/gi, "").trim();
            if (!content) {
                await chatDb.cloudDelivered.put({ id: msg.id, messageId: "cloud_" + msg.id, sessionId: session.id, deliveredAt: Date.now() });
                recordDeliveredId(msg.id);
                return { delivered: false, ackable: true };
            }
            const persisted = await persistCloudChatMessage({
                sessionId: session.id,
                content,
                createdAt: msg.createdAt,
                cloudMessageId: msg.id,
            });

            // Only record in legacy dedup cache AFTER IndexedDB transaction commits.
            recordDeliveredId(msg.id);

            if (persisted.inserted) {
                if (persisted.message) autoTranslateMessages(session.id, [persisted.message]);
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
                            body: content,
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

export async function testCloudHealth(relayUrl?: string): Promise<{ ok: boolean; version?: string; worldSupported?: boolean; error?: string }> {
    const base = cleanBase(relayUrl ?? loadNotifyCloudConfig().relayUrl);
    if (!base) return { ok: false, error: "请先填写云端/盒子地址（如 http://127.0.0.1:18765）" };
    try {
        const res = await httpFetch(`${base}/health`, { method: "GET" });
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
        const data = await res.json();
        return { ok: Boolean(data.ok), version: data.version, worldSupported: !!data.capabilities?.includes("world-v1") };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

export async function syncStateToCloud(options?: {
    /** Only transmit model API key when explicitly syncing config (manual sync / trigger). */
    includeApiKey?: boolean;
    manual?: boolean;
}): Promise<{ ok: boolean; charCount: number; error?: string; warning?: string }> {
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
        const recent = forModel(loadChatMessages(session.id, 15)).filter(m => m.role === "user" || m.role === "assistant");
        const users = recent.filter(m => m.role === "user").length;
        return {
            characterId: rule.characterId, frequency: rule.frequency, realisticMode: rule.realisticMode,
            restraint: rule.restraint, proactivityOffset: rule.proactivityOffset,
            limitCountEnabled: rule.limitCountEnabled, maxProactiveCount: rule.maxProactiveCount,
            name: char?.name || rule.characterId,
            persona: char?.persona || "",
            world: savedWorld(rule.characterId, char?.timeZone),
            languagePrompt: getChatLanguagePrompt(session.id),
            recentActivity: recent.length
                ? `近期用户发言 ${users} 条，角色发言 ${recent.length - users} 条，最后一条来自${recent.at(-1)?.role === "user" ? "用户" : "角色"}。`
                : "暂无近期互动",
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
                bgConfig: {
                    deviceZone: getSystemTimeZone(),
                    enabled: bgConfig.enabled, intervalValue: bgConfig.intervalValue, intervalUnit: bgConfig.intervalUnit,
                    dndEnabled: bgConfig.dndEnabled, dndStart: bgConfig.dndStart, dndEnd: bgConfig.dndEnd,
                },
                api: apiPayload,
                characters: charactersPayload,
            }),
        });
        if (!res.ok) throw new Error(`同步失败 (HTTP ${res.status})`);
        const ack = await res.json();
        if (!ack.ok) throw new Error("云端未确认同步");
        const warning = ack.capabilities?.includes("world-v1") ? undefined : upgrade;
        if (cleanBase(loadNotifyCloudConfig().relayUrl) !== base) return { ok: false, charCount: 0, error: "云端地址已更改" };
        for (const char of charactersPayload) {
            recordSync(char.characterId, warning ? { error: warning } : { successAt: Date.now() });
        }
        if (notifyCfg.syncEnabled) {
            startCloudRealtimeListener();
        }
        return { ok: true, charCount: charactersPayload.length, warning };
    } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        if (cleanBase(loadNotifyCloudConfig().relayUrl) === base) {
            for (const char of charactersPayload) recordSync(char.characterId, { error });
        }
        return { ok: false, charCount: 0, error };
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
        if (res.status === 409) return { ok: false, error: "后台正在处理消息，请稍后再试" };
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
    window.addEventListener?.("online", retryWorldSync);
    es.addEventListener("open", retryWorldSync);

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
