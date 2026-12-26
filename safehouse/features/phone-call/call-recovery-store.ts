// features/phone-call/call-recovery-store.ts — 意外中断通话快照持久化（基于 lib/core/kv-store.ts）

import { createKvStore } from "@/lib/core/kv-store";
import type { CallMode, CallTurn } from "./types";

export type ActiveCallSnapshot = {
    sessionId: string;
    characterId: string;
    characterName: string;
    mode: CallMode;
    durationSec: number;
    turns: CallTurn[];
    updatedAt: string;
};

const activeCallStore = createKvStore<Record<string, ActiveCallSnapshot>>(
    "safehouse-active-call-snapshot-v1",
    {},
);

export function saveActiveCallSnapshot(snapshot: ActiveCallSnapshot): void {
    if (!snapshot.sessionId) return;
    const saved: ActiveCallSnapshot = {
        ...snapshot,
        durationSec: Math.max(0, Math.floor(snapshot.durationSec)),
        updatedAt: snapshot.updatedAt || new Date().toISOString(),
    };
    activeCallStore.update((map) => ({
        ...(map && typeof map === "object" ? map : {}),
        [snapshot.sessionId]: saved,
    }));
}

export function loadActiveCallSnapshot(sessionId: string): ActiveCallSnapshot | null {
    if (!sessionId) return null;
    const map = activeCallStore.load();
    if (!map || typeof map !== "object") return null;
    const hit = map[sessionId];
    return hit && hit.sessionId === sessionId ? hit : null;
}

export function clearActiveCallSnapshot(sessionId: string): void {
    if (!sessionId) return;
    activeCallStore.update((map) => {
        if (!map || typeof map !== "object" || !(sessionId in map)) return map || {};
        const next = { ...map };
        delete next[sessionId];
        return next;
    });
}
