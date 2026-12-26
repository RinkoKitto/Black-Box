// lib/persona-state.ts
// 人格状态：base persona（用户写的角色卡，永不改）+ 漂移覆盖层。
// 漂移由记忆反思全自动产生——真人不会被批准才改变性格。
// 每条漂移都带证据链（evidenceEntryIds → MemoryEntry.id），可视化页可逐条撤销。

import { kvGet, registerKvMigration } from "./kv-db";
import type { MemoryEntry } from "./memory-types";

const STATE_KEY = "ai_phone_persona_state_v1";
registerKvMigration(STATE_KEY);

export type PersonaTrait = {
    /** 自由标签："黏人度" "对工作的焦虑" "说话方式更软了" */
    key: string;
    /** -1..+1：相对原人设的漂移方向与强度（0=回到基线，自动清理） */
    delta: number;
    /** 0-1：证据有多硬；低置信条目先被淘汰 */
    confidence: number;
    /** 证据记忆链（MemoryEntry.id[]，多为 reflection/episode） */
    evidenceEntryIds: string[];
    since: string; // ISO
    updatedAt: string; // ISO
};

export type PersonaDriftLogEntry = {
    at: string;
    change: string;        // 人类可读描述："变得更黏人（+0.3）"
    sourceEntryId: string; // 触发它的 trait_shift 记忆条目 id
    traitKey: string;
    reverted?: boolean;
};

export type PersonaState = {
    characterId: string;
    traits: PersonaTrait[];             // 活跃漂移，上限 MAX_TRAITS
    moodBaseline?: string;              // 漂移后的常态心情一句话
    currentMood?: {
        label: string;                  // "低落" "亢奋" "烦躁"
        causeEntryId?: string;          // 诱因记忆
        until?: string;                 // ISO；过期的 currentMood 视为无效
    };
    driftLog: PersonaDriftLogEntry[];
    updatedAt: string;
};


type StateMap = Record<string, PersonaState>;

function loadMap(): StateMap {
    try {
        const raw = kvGet(STATE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return typeof parsed === "object" && parsed ? parsed : {};
    } catch {
        return {};
    }
}

export function loadPersonaState(characterId: string): PersonaState {
    const existing = loadMap()[characterId];
    if (existing) return existing;
    return { characterId, traits: [], driftLog: [], updatedAt: new Date().toISOString() };
}

/** prompt 注入用的人格漂移覆盖层文本；无漂移时返回空串（调用方跳过注入）。 */
export function buildPersonaDriftOverlay(characterId: string, evidenceLookup?: (id: string) => MemoryEntry | undefined): string {
    const state = loadPersonaState(characterId);
    const lines: string[] = [];

    const activeTraits = state.traits.filter(t => Math.abs(t.delta) >= 0.08);
    if (activeTraits.length > 0) {
        const parts = activeTraits.map(t => {
            const dir = t.delta > 0 ? "更" : "不那么";
            const ev = evidenceLookup && t.evidenceEntryIds.length
                ? evidenceLookup(t.evidenceEntryIds[0])?.content.slice(0, 24)
                : undefined;
            return ev ? `${dir}「${t.key}」（源于：${ev}…）` : `${dir}「${t.key}」`;
        });
        lines.push(`近期性格变化：${parts.join("；")}`);
    }

    if (state.moodBaseline) lines.push(`最近的常态心情：${state.moodBaseline}`);
    const mood = state.currentMood;
    if (mood && (!mood.until || Date.parse(mood.until) > Date.now())) {
        lines.push(`此刻心情：${mood.label}`);
    }
    return lines.length ? lines.join("\n") : "";
}
