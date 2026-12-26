import { kvSetAsync } from "@/lib/kv-db";
// features/phone-call/call-history-store.ts — 通话记录持久化（基于 lib/core/kv-store.ts）

import { createKvStore } from "@/lib/core/kv-store";
import type { CallMode, CallTurn } from "./types";

export type CallHistoryRecord = {
    id: string;
    characterId: string;
    characterName: string;
    sessionId: string;
    mode: CallMode;
    durationSec: number;
    endedBy: "user" | "ai" | "declined";
    turns: CallTurn[];
    summary?: string;
    createdAt: string;
};

const MAX_RECORDS = 80;
const CALL_HISTORY_KEY = "safehouse-call-history-v1";
const callHistoryStore = createKvStore<CallHistoryRecord[]>(CALL_HISTORY_KEY, []);

export function loadCallHistory(characterId?: string): CallHistoryRecord[] {
    const all = callHistoryStore.load();
    const list = Array.isArray(all) ? all : [];
    if (!characterId) return list;
    return list.filter((r) => r.characterId === characterId);
}

export function persistCallHistory() {
    return kvSetAsync(CALL_HISTORY_KEY, JSON.stringify(loadCallHistory()));
}

export function appendCallHistory(record: Omit<CallHistoryRecord, "id" | "createdAt">): CallHistoryRecord {
    const full: CallHistoryRecord = {
        ...record,
        id: `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
    };
    callHistoryStore.update((list) => [full, ...list].slice(0, MAX_RECORDS));
    return full;
}

export function getCallHistoryById(id: string): CallHistoryRecord | null {
    if (!id) return null;
    const hit = loadCallHistory().find((r) => r.id === id);
    return hit ?? null;
}

const listeners = new Set<() => void>();
export function subscribeCallHistory(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function updateCallHistorySummary(id: string, summary: string): CallHistoryRecord | null {
    if (!id) return null;
    let updated: CallHistoryRecord | null = null;
    callHistoryStore.update((list) =>
        list.map((r) => {
            if (r.id !== id) return r;
            updated = { ...r, summary };
            if (updated) listeners.forEach(notify => notify());
    return updated;
        }),
    );
    if (updated) listeners.forEach(notify => notify());
    return updated;
}

export function deleteCallHistoryRecord(id: string): CallHistoryRecord[] {
    const remaining = callHistoryStore.update((list) => list.filter((r) => r.id !== id));
    listeners.forEach(notify => notify());
    return remaining;
}
