// features/chat-settings/mood-engine.ts — 心情系统核心引擎（浅层随聊减淡 + 深层联动黑匣子整理 + 按需可选标签）

import { registerPromptContributor } from "@/lib/core/prompt-pipeline";
import { loadChatSettings, saveChatSettings } from "./store";
import type { MoodDecaySpeed, MoodDepth, MoodEntry } from "./types";

let moodBridgeRegistered = false;

const DECAY_STEP: Record<MoodDecaySpeed, number> = {
    slow: 8,
    standard: 15,
    fast: 25,
    very_fast: 40,
};

const MOOD_TAG_REGEX = /\[MOOD([+-])(浅|深|shallow|deep)?\]([^\[]*?)\[\/MOOD\]/gi;

function isDeep(depth: MoodDepth): boolean {
    return depth === "deep";
}

export function ensureMoodEngineRegistered(): void {
    if (moodBridgeRegistered) return;
    moodBridgeRegistered = true;

    registerPromptContributor({
        id: "chat-settings-mood",
        ownerFeature: "chat-settings",
        priority: 35,
        build: (ctx) => {
            if (ctx.isGroup || !ctx.characterId) return null;
            const { mood } = loadChatSettings(ctx.characterId);
            if (!mood.enabled) return null;

            const lines: string[] = [];
            const deepEntries = mood.entries.filter((e) => isDeep(e.depth));
            const shallowEntries = mood.entries.filter((e) => !isDeep(e.depth));

            if (deepEntries.length > 0) {
                lines.push(
                    `深层心境（长期底色，不会自动消散，除非你真正转换心情）：${deepEntries
                        .map((e) => `「${e.label}」`)
                        .join("、")}`
                );
            }
            if (shallowEntries.length > 0) {
                lines.push(
                    `浅层情绪（随聊天自然减淡）：${shallowEntries
                        .map((e) => `「${e.label}」(${Math.round(e.strength)}%)`)
                        .join("、")}`
                );
            }
            const openTodos = mood.unresolved.filter((u) => !u.resolved);
            if (openTodos.length > 0) {
                lines.push(`心头未了的事：${openTodos.slice(0, 6).map((u) => u.text).join("；")}`);
            }

            lines.push(
                "情绪更新规则（完全按需，不要每轮都写）：只有当你此刻情绪真的起了明显变化，或聊着聊着释怀想放下某条旧情绪时，才在回复最末尾附带隐藏标记（用户看不到）：",
                "- 新增浅层情绪：[MOOD+浅]简短描述[/MOOD]",
                "- 新增深层心境：[MOOD+深]简短描述[/MOOD]",
                "- 释怀/移除旧情绪：[MOOD-]旧情绪关键词[/MOOD]"
            );

            return {
                id: "chat-settings-mood",
                position: "system_tail",
                content: `[当前心境参考]\n${lines.join("\n")}`,
            };
        },
    });
}

/** 剥离回复中的 [MOOD...] 隐藏标记；若开启心情系统，同步执行按需增删与浅层自然减淡 */
export function processMoodAfterReply(characterId: string, text: string): string {
    if (!text) return text;

    const matches = [...text.matchAll(MOOD_TAG_REGEX)];
    const cleanText = matches.length > 0 ? text.replace(MOOD_TAG_REGEX, "").trim() : text;

    if (!characterId) return cleanText;
    const settings = loadChatSettings(characterId);
    const mood = settings.mood;
    if (!mood.enabled) return cleanText;

    const now = new Date().toISOString();
    let entries = mood.entries.map((e) => ({ ...e }));
    let archive = [...mood.archive];
    const touchedIds = new Set<string>();
    let changed = false;

    for (const m of matches) {
        const op = m[1];
        const depthHint = (m[2] || "").toLowerCase();
        const rawLabel = (m[3] || "").trim().slice(0, 40);
        if (!rawLabel) continue;

        if (op === "-") {
            const needle = rawLabel.toLowerCase();
            const kept: MoodEntry[] = [];
            for (const entry of entries) {
                const hay = entry.label.toLowerCase();
                if (hay.includes(needle) || needle.includes(hay)) {
                    archive = [{ ...entry, updatedAt: now }, ...archive].slice(0, 50);
                    changed = true;
                } else {
                    kept.push(entry);
                }
            }
            entries = kept;
        } else if (op === "+") {
            const depth: MoodDepth = depthHint === "深" || depthHint === "deep" ? "deep" : "shallow";
            const existingIdx = entries.findIndex(
                (e) => e.label.toLowerCase() === rawLabel.toLowerCase()
            );
            if (existingIdx >= 0) {
                const prev = entries[existingIdx];
                entries[existingIdx] = {
                    ...prev,
                    depth,
                    strength: 100,
                    updatedAt: now,
                };
                touchedIds.add(prev.id);
            } else {
                const id = `mood_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
                entries.unshift({
                    id,
                    label: rawLabel,
                    depth,
                    strength: 100,
                    createdAt: now,
                    updatedAt: now,
                });
                touchedIds.add(id);
            }
            changed = true;
        }
    }

    // 仅对浅层情绪（及兼容的旧 medium）按衰减速度自然减淡；深层情绪不机械衰减
    const step = DECAY_STEP[mood.decaySpeed] ?? 15;
    const nextEntries: MoodEntry[] = [];
    for (const entry of entries) {
        if (isDeep(entry.depth) || touchedIds.has(entry.id)) {
            nextEntries.push(entry);
            continue;
        }
        const nextStrength = Math.max(0, entry.strength - step);
        changed = true;
        if (nextStrength <= 0) {
            archive = [{ ...entry, strength: 0, updatedAt: now }, ...archive].slice(0, 50);
        } else {
            nextEntries.push({ ...entry, strength: nextStrength, updatedAt: now });
        }
    }

    // 若设置了同时上限，优先归档最旧的浅层情绪
    if (mood.maxActive > 0 && nextEntries.length > mood.maxActive) {
        while (nextEntries.length > mood.maxActive) {
            let dropIdx = -1;
            for (let i = nextEntries.length - 1; i >= 0; i--) {
                if (!isDeep(nextEntries[i].depth)) {
                    dropIdx = i;
                    break;
                }
            }
            if (dropIdx < 0) dropIdx = nextEntries.length - 1;
            const [dropped] = nextEntries.splice(dropIdx, 1);
            if (dropped) {
                archive = [{ ...dropped, updatedAt: now }, ...archive].slice(0, 50);
                changed = true;
            }
        }
    }

    if (changed) {
        saveChatSettings(characterId, {
            ...settings,
            mood: {
                ...mood,
                entries: nextEntries,
                archive,
            },
        });
    }

    return cleanText;
}

/** 供黑匣子记忆整理器读取：获取当前角色的深层心情 */
export function getActiveDeepMoods(characterId: string): MoodEntry[] {
    if (!characterId) return [];
    const { mood } = loadChatSettings(characterId);
    if (!mood.enabled) return [];
    return mood.entries.filter((e) => isDeep(e.depth));
}

/** 供黑匣子记忆整理器落库时调用：将已确认转换/释怀的深层心情移入归档 */
export function releaseDeepMoodsToArchive(characterId: string, moodIds: string[]): number {
    if (!characterId || moodIds.length === 0) return 0;
    const idSet = new Set(moodIds);
    const settings = loadChatSettings(characterId);
    const mood = settings.mood;
    const now = new Date().toISOString();

    const kept: MoodEntry[] = [];
    const released: MoodEntry[] = [];
    for (const entry of mood.entries) {
        if (idSet.has(entry.id)) {
            released.push({ ...entry, updatedAt: now });
        } else {
            kept.push(entry);
        }
    }
    if (released.length === 0) return 0;

    saveChatSettings(characterId, {
        ...settings,
        mood: {
            ...mood,
            entries: kept,
            archive: [...released, ...mood.archive].slice(0, 50),
        },
    });
    return released.length;
}
