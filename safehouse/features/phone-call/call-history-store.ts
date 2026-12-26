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
const callHistoryStore = createKvStore<CallHistoryRecord[]>("safehouse-call-history-v1", []);

export function loadCallHistory(characterId?: string): CallHistoryRecord[] {
    const all = callHistoryStore.load();
    const list = Array.isArray(all) ? all : [];
    if (!characterId) return list;
    return list.filter((r) => r.characterId === characterId);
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

export function updateCallHistorySummary(id: string, summary: string): CallHistoryRecord | null {
    if (!id) return null;
    let updated: CallHistoryRecord | null = null;
    callHistoryStore.update((list) =>
        list.map((r) => {
            if (r.id !== id) return r;
            updated = { ...r, summary };
            return updated;
        }),
    );
    return updated;
}

export function deleteCallHistoryRecord(id: string): CallHistoryRecord[] {
    return callHistoryStore.update((list) => list.filter((r) => r.id !== id));
}
