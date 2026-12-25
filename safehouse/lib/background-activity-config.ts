// lib/background-activity-config.ts
// Background activity configuration store.
// Separated from components/settings/background-activity-settings.tsx so lib/
// modules (like lib/cloud-sync.ts) never import from components/.

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const BG_ACTIVITY_STORAGE_KEY = "safehouse_bg_activity_v1";
registerKvMigration(BG_ACTIVITY_STORAGE_KEY);

export type BgCharacterRule = {
    characterId: string;
    frequency: "low" | "medium" | "high";
    realisticMode: boolean;
    restraint: "low" | "normal" | "warm";
    proactivityOffset: -40 | -20 | 0 | 20 | 40;
    limitCountEnabled: boolean;
    maxProactiveCount: number;
};

export type BgActivityConfig = {
    enabled: boolean;
    intervalValue: number;
    intervalUnit: "minutes" | "hours";
    dedicatedApiId: string;
    dndEnabled: boolean;
    dndStart: string;
    dndEnd: string;
    showActivityBubble: boolean;
    characters: BgCharacterRule[];
};

const DEFAULT_BG: BgActivityConfig = {
    enabled: false,
    intervalValue: 5,
    intervalUnit: "hours",
    dedicatedApiId: "",
    dndEnabled: false,
    dndStart: "23:30",
    dndEnd: "07:30",
    showActivityBubble: true,
    characters: [],
};

export function loadBgActivityConfig(): BgActivityConfig {
    const raw = kvGet(BG_ACTIVITY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BG, characters: [] };
    try {
        return { ...DEFAULT_BG, ...(JSON.parse(raw) as Partial<BgActivityConfig>) };
    } catch {
        return { ...DEFAULT_BG, characters: [] };
    }
}

export function saveBgActivityConfig(next: BgActivityConfig): void {
    kvSet(BG_ACTIVITY_STORAGE_KEY, JSON.stringify(next));
}
