// lib/cloud-sync.ts
// Safehouse 前端与安全屋云端/盒子后台大脑（cloud/）的实时同步与推送桥梁：
// - 将后台活动规则 + 启用角色人设与最近对话同步至云端/小盒子
// - 通过 SSE (/events) 实时接收角色在任意随机时刻发出的主动消息，不攒着、保留真实发送时间
// - 自动写入对应聊天窗口并触发浏览器/系统通知

import { loadCharacters } from "./character-storage";
import { createOrGetSession, loadChatMessages, pushChatMessage } from "./chat-storage";
import { determineBaseUrl } from "./api-helpers";
import { loadApiConfigs } from "./settings-storage";
import { httpFetch } from "./native-http";
import { createKvStore } from "./core/kv-store";
import { loadBgActivityConfig } from "@/components/settings/background-activity-settings";
import { loadNotifyCloudConfig } from "@/components/settings/notification-cloud-settings";

export type CloudEmittedMessage = {
    id: string;
    characterId: string;
    characterName: string;
    content: string;
    createdAt: string;
    createdAtMs: number;
};

const MAX_PERSISTED_DELIVERED_IDS = 500;
const deliveredIdsStore = createKvStore<string[]>("safehouse_cloud_delivered_ids_v1", []);
const deliveredIds = new Set<string>(deliveredIdsStore.load());
let activeEventSource: EventSource | null = null;
let activeEventKey = "";
let autoSyncListenerAttached = false;
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let suppressAutoSyncUntil = 0;

function cleanBase(url: string): string {
    return (url || "").trim().replace(/\/+$/, "");
}

function recordDeliveredId(id: string): void {
    deliveredIds.add(id);
    const list = Array.from(deliveredIds).slice(-MAX_PERSISTED_DELIVERED_IDS);
    deliveredIdsStore.save(list);
}

async function ackCloudMessages(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const notifyCfg = loadNotifyCloudConfig();
    const base = cleanBase(notifyCfg.relayUrl);
    if (!base) return;
    try {
        await httpFetch(`${base}/sync/ack`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(notifyCfg.relayToken ? { Authorization: `Bearer ${notifyCfg.relayToken}` } : {}),
            },
            body: JSON.stringify({ ids }),
        });
    } catch {
        // Ignore transient network errors; server retains unacked messages and client dedups by ID.
    }
}

function deliverToLocalChat(msg: CloudEmittedMessage): { delivered: boolean; ackable: boolean } {
    if (!msg?.id || !msg.characterId || !msg.content) return { delivered: false, ackable: false };
    if (deliveredIds.has(msg.id)) return { delivered: false, ackable: true };

    const session = createOrGetSession(msg.characterId);
    suppressAutoSyncUntil = Date.now() + 2000;
    pushChatMessage({
        sessionId: session.id,
        role: "assistant",
        content: msg.content,
        createdAt: msg.createdAt,
    });
    recordDeliveredId(msg.id);
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));

    // 若已开启通知权限，立即弹出系统通知
    const notifyCfg = loadNotifyCloudConfig();
    if (notifyCfg.browserNotifyEnabled && typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
            new Notification(msg.characterName || "Safehouse", {
                body: msg.content,
                tag: msg.id,
            });
        } catch { /* ignore notification errors */ }
    }
    return { delivered: true, ackable: true };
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

export async function syncStateToCloud(): Promise<{ ok: boolean; charCount: number; error?: string }> {
    const notifyCfg = loadNotifyCloudConfig();
    const base = cleanBase(notifyCfg.relayUrl);
    if (!base) return { ok: false, charCount: 0, error: "请先填写云端/盒子服务地址" };

    const bgConfig = loadBgActivityConfig();
    const allChars = loadCharacters();
    const allApis = loadApiConfigs();
    const chosenApi = (bgConfig.dedicatedApiId && allApis.find(a => a.id === bgConfig.dedicatedApiId))
        || allApis.find(a => Boolean(a.apiKey && (a.defaultModel || a.provider)))
        || null;

    const charactersPayload = bgConfig.characters.map(rule => {
        const char = allChars.find(c => c.id === rule.characterId);
        const session = createOrGetSession(rule.characterId);
        const recent = loadChatMessages(session.id, 15).map(m => ({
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

    const apiPayload = chosenApi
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
        startCloudRealtimeListener();
        return { ok: true, charCount: charactersPayload.length };
    } catch (err) {
        return { ok: false, charCount: 0, error: err instanceof Error ? err.message : String(err) };
    }
}

export async function pullCloudMessagesOnce(): Promise<number> {
    const notifyCfg = loadNotifyCloudConfig();
    const base = cleanBase(notifyCfg.relayUrl);
    if (!base) return 0;
    try {
        const res = await httpFetch(`${base}/sync/pull`, {
            method: "GET",
            headers: notifyCfg.relayToken ? { Authorization: `Bearer ${notifyCfg.relayToken}` } : undefined,
        });
        if (!res.ok) return 0;
        const data = (await res.json()) as { messages?: CloudEmittedMessage[] };
        let count = 0;
        const ackIds: string[] = [];
        for (const msg of data.messages ?? []) {
            const res = deliverToLocalChat(msg);
            if (res.delivered) count += 1;
            if (res.ackable) ackIds.push(msg.id);
        }
        if (ackIds.length > 0) {
            await ackCloudMessages(ackIds);
        }
        return count;
    } catch {
        return 0;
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

    // 触发前先同步最新上下文和规则
    const syncRes = await syncStateToCloud();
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
        const ackIds: string[] = [];
        for (const r of data.results ?? []) {
            for (const m of r.messages ?? []) {
                if (deliverToLocalChat(m).ackable) ackIds.push(m.id);
            }
        }
        if (ackIds.length > 0) {
            await ackCloudMessages(ackIds);
        }
        return { ok: true, results: data.results ?? [] };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

/**
 * 启动 SSE 实时推送长连接：角色想发消息的瞬间立即推送到聊天窗并弹通知。
 */
export function startCloudRealtimeListener(): void {
    if (typeof window === "undefined" || typeof EventSource === "undefined") return;
    const notifyCfg = loadNotifyCloudConfig();
    const base = cleanBase(notifyCfg.relayUrl);
    if (!base) return;

    const key = `${base}|${notifyCfg.relayToken || ""}`;
    if (activeEventSource && activeEventKey === key && activeEventSource.readyState !== EventSource.CLOSED) {
        return;
    }

    if (activeEventSource) {
        activeEventSource.close();
        activeEventSource = null;
    }

    const qs = notifyCfg.relayToken ? `?token=${encodeURIComponent(notifyCfg.relayToken)}` : "";
    const es = new EventSource(`${base}/events${qs}`);
    activeEventSource = es;
    activeEventKey = key;

    es.addEventListener("message", (evt: MessageEvent) => {
        try {
            const msg = JSON.parse(String(evt.data)) as CloudEmittedMessage;
            if (deliverToLocalChat(msg).ackable) {
                void ackCloudMessages([msg.id]);
            }
        } catch { /* ignore malformed SSE payload */ }
    });

    // 聊完自动静默同步最新上下文给小盒子（3 秒防抖，绝不打断打字或重复触发）
    if (!autoSyncListenerAttached) {
        autoSyncListenerAttached = true;
        window.addEventListener("chat-messages-updated", () => {
            if (Date.now() < suppressAutoSyncUntil) return;
            const cfg = loadNotifyCloudConfig();
            if (!cfg.syncEnabled || !cleanBase(cfg.relayUrl)) return;
            if (autoSyncTimer) clearTimeout(autoSyncTimer);
            autoSyncTimer = setTimeout(() => {
                autoSyncTimer = null;
                void syncStateToCloud();
            }, 3000);
        });
    }
}
