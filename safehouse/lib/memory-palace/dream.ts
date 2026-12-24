// lib/memory-palace/dream.ts
// 黑匣子 Dream 夜间/手动整理审阅模块（对齐 blackbox/ROADMAP.md Stage 4 与 docs/MEMORY_SYSTEM.md）：
// 只产出可审核提议单（合并重复、完结冷存、建立带理由的一跳联想），绝不偷偷修改或删除原文。
// 所有 locked 记忆由程序硬拦截，绝不被自动合并或冷存。

import { simpleLLMCall } from "../api-helpers";
import { loadApiConfigs, resolveAuxiliaryApiConfig } from "../settings-storage";
import { saveMemoryEntry } from "../memory-storage";
import type { MemoryEntry } from "../memory-types";
import { editPalaceMemory, setPalaceStatus } from "./store";
import {
    isPalaceLocked,
    palaceLayerOf,
    palaceLinksOf,
    palaceStatusOf,
    type PalaceLink,
} from "./types";

export type DreamMergeItem = {
    tempId: string;
    keepId: string;
    foldId: string;
    keepPreview: string;
    foldPreview: string;
    mergedContent: string;
    reason: string;
    blockedByLock: boolean;
    selected: boolean;
};

export type DreamColdItem = {
    tempId: string;
    memoryId: string;
    preview: string;
    reason: string;
    blockedByLock: boolean;
    selected: boolean;
};

export type DreamLinkItem = {
    tempId: string;
    fromId: string;
    toId: string;
    fromPreview: string;
    toPreview: string;
    reason: string;
    selected: boolean;
};

export type DreamProposal = {
    scannedCount: number;
    merges: DreamMergeItem[];
    colds: DreamColdItem[];
    links: DreamLinkItem[];
};

const DREAM_SYSTEM_PROMPT = [
    "你是黑匣子 Dream 夜间记忆整理审阅助手。根据给定的一组活跃记忆，提出克制、有证据的整理建议。",
    "规则：",
    "1. merges：仅当两条记忆明确记录同一件事且高度重复时，提议保留 keep_id、将 fold_id 转为冷存，并给出不丢细节的合并正文 merged_content；不要硬合并不同事件。",
    "2. colds：仅当某条记忆明显属于已完结琐事（如已完成采购、已过期提醒）时，提议标记为冷存（finished_cold）。",
    "3. links：在存在共同物件、人物、约定、因果或私有梗的两条记忆之间建立一跳联想，写明简短理由 reason。",
    "4. 如果没有明显需要整理的地方，对应数组返回空数组 []，不要凑数。",
    "5. 仅输出严格 JSON：",
    '{"merges":[{"keep_id":"...","fold_id":"...","merged_content":"...","reason":"..."}],"colds":[{"memory_id":"...","reason":"..."}],"links":[{"from_id":"...","to_id":"...","reason":"..."}]}',
].join("\n");

function resolveDreamApi() {
    const aux = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (aux?.apiKey) return aux;
    const all = loadApiConfigs();
    return all.find(c => Boolean(c.apiKey && (c.provider || c.baseUrl))) ?? null;
}

function extractJson(raw: string): Record<string, unknown> {
    let text = raw.trim();
    if (text.startsWith("```")) {
        const lines = text.split(/\r?\n/);
        if (lines[0]?.startsWith("```")) lines.shift();
        if (lines[lines.length - 1]?.trim() === "```") lines.pop();
        text = lines.join("\n").trim();
    }
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end < start) throw new Error("Dream 整理未返回有效 JSON");
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
}

export async function proposeDreamReview(params: {
    characterName: string;
    entries: MemoryEntry[];
}): Promise<DreamProposal> {
    const activeEntries = params.entries.filter(e => palaceStatusOf(e) !== "finished_cold").slice(0, 40);
    if (activeEntries.length < 2) {
        return { scannedCount: activeEntries.length, merges: [], colds: [], links: [] };
    }

    const apiConfig = resolveDreamApi();
    if (!apiConfig) {
        throw new Error("请先在「设置 → API 设置」中配置至少一个可用的大模型 API");
    }

    const listText = activeEntries
        .map(e => `- [id=${e.id} | layer=${palaceLayerOf(e)} | status=${palaceStatusOf(e)}] ${e.content}`)
        .join("\n");

    const res = await simpleLLMCall(
        apiConfig,
        [
            { role: "system", content: DREAM_SYSTEM_PROMPT },
            { role: "user", content: `角色：${params.characterName}\n\n【当前活跃记忆】\n${listText}` },
        ],
        { temperature: 0.2, max_tokens: 1500 },
    );

    if (!res.content) throw new Error(res.error || "Dream 模型未返回内容");
    const parsed = extractJson(res.content);
    const byId = new Map(activeEntries.map(e => [e.id, e]));

    const merges: DreamMergeItem[] = [];
    if (Array.isArray(parsed.merges)) {
        parsed.merges.forEach((raw, idx) => {
            const item = raw as Record<string, unknown>;
            const keep = byId.get(String(item.keep_id ?? ""));
            const fold = byId.get(String(item.fold_id ?? ""));
            const mergedContent = typeof item.merged_content === "string" ? item.merged_content.trim() : "";
            if (!keep || !fold || keep.id === fold.id || !mergedContent) return;
            const blockedByLock = isPalaceLocked(keep) || isPalaceLocked(fold);
            merges.push({
                tempId: `dm_m_${idx}_${Date.now()}`,
                keepId: keep.id,
                foldId: fold.id,
                keepPreview: keep.content.slice(0, 60),
                foldPreview: fold.content.slice(0, 60),
                mergedContent,
                reason: typeof item.reason === "string" ? item.reason.trim() : "内容高度重复",
                blockedByLock,
                selected: !blockedByLock,
            });
        });
    }

    const colds: DreamColdItem[] = [];
    if (Array.isArray(parsed.colds)) {
        parsed.colds.forEach((raw, idx) => {
            const item = raw as Record<string, unknown>;
            const target = byId.get(String(item.memory_id ?? ""));
            if (!target) return;
            const blockedByLock = isPalaceLocked(target);
            colds.push({
                tempId: `dm_c_${idx}_${Date.now()}`,
                memoryId: target.id,
                preview: target.content.slice(0, 80),
                reason: typeof item.reason === "string" ? item.reason.trim() : "事项已完结",
                blockedByLock,
                selected: !blockedByLock,
            });
        });
    }

    const links: DreamLinkItem[] = [];
    if (Array.isArray(parsed.links)) {
        parsed.links.forEach((raw, idx) => {
            const item = raw as Record<string, unknown>;
            const from = byId.get(String(item.from_id ?? ""));
            const to = byId.get(String(item.to_id ?? ""));
            const reason = typeof item.reason === "string" ? item.reason.trim() : "";
            if (!from || !to || from.id === to.id || !reason) return;
            links.push({
                tempId: `dm_l_${idx}_${Date.now()}`,
                fromId: from.id,
                toId: to.id,
                fromPreview: from.content.slice(0, 48),
                toPreview: to.content.slice(0, 48),
                reason,
                selected: true,
            });
        });
    }

    return { scannedCount: activeEntries.length, merges, colds, links };
}

async function appendPalaceLink(entry: MemoryEntry, targetId: string, reason: string): Promise<MemoryEntry> {
    const existing = palaceLinksOf(entry);
    if (existing.some(l => l.targetId === targetId && l.reason === reason)) return entry;
    const nextLinks: PalaceLink[] = [
        ...existing,
        { targetId, reason, createdAt: new Date().toISOString() },
    ];
    const updated: MemoryEntry = {
        ...entry,
        updatedAt: new Date().toISOString(),
        metadata: {
            ...(entry.metadata ?? {}),
            palaceLinks: nextLinks,
        },
    };
    await saveMemoryEntry(updated);
    return updated;
}

export async function applyDreamProposal(
    proposal: DreamProposal,
    entries: MemoryEntry[],
): Promise<{ merged: number; colded: number; linked: number; skippedLocked: number }> {
    const byId = new Map(entries.map(e => [e.id, e]));
    let merged = 0;
    let colded = 0;
    let linked = 0;
    let skippedLocked = 0;

    for (const m of proposal.merges) {
        if (m.blockedByLock) {
            skippedLocked += 1;
            continue;
        }
        if (!m.selected) continue;
        const keep = byId.get(m.keepId);
        const fold = byId.get(m.foldId);
        if (!keep || !fold) continue;
        if (isPalaceLocked(keep) || isPalaceLocked(fold)) {
            skippedLocked += 1;
            continue;
        }
        const updatedKeep = await editPalaceMemory(keep, m.mergedContent, {
            editor: "system",
            note: `Dream 合并（归档 ${fold.id}）`,
        });
        const folded = await setPalaceStatus(fold, "finished_cold");
        byId.set(keep.id, updatedKeep);
        byId.set(fold.id, folded);
        merged += 1;
    }

    for (const c of proposal.colds) {
        if (c.blockedByLock) {
            skippedLocked += 1;
            continue;
        }
        if (!c.selected) continue;
        const target = byId.get(c.memoryId);
        if (!target) continue;
        if (isPalaceLocked(target)) {
            skippedLocked += 1;
            continue;
        }
        const updated = await setPalaceStatus(target, "finished_cold");
        byId.set(target.id, updated);
        colded += 1;
    }

    for (const l of proposal.links) {
        if (!l.selected) continue;
        const from = byId.get(l.fromId);
        const to = byId.get(l.toId);
        if (!from || !to) continue;
        const nextFrom = await appendPalaceLink(from, to.id, l.reason);
        const nextTo = await appendPalaceLink(to, from.id, l.reason);
        byId.set(from.id, nextFrom);
        byId.set(to.id, nextTo);
        linked += 1;
    }

    return { merged, colded, linked, skippedLocked };
}
