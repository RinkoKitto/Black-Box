import { forModel } from "@/lib/ai-history";
// lib/memory-palace/organizer.ts
// 黑匣子第一人称经历整理器（对齐 blackbox/src/blackbox/organizer.py 与 docs/FIRST_PERSON.md）：
// 1. 过滤空消息与纯媒体占位符，将 3 分钟内同说话人连发消息聚合为 Turn；
// 2. 按角色第一人称口吻提炼带证据 ID 的记忆与延续/冷存更新建议；
// 3. 程序硬校验：剔除编造的消息 ID，绝不允许覆盖 locked 记忆；
// 4. 先返回可审核草稿（Proposal），由用户在宫殿中确认后再落库并推进断点。

import { loadChatMessages, loadChatSessions, type ChatMessage } from "../chat-storage";
import { simpleLLMCall } from "../api-helpers";
import { loadApiConfigs, resolveAuxiliaryApiConfig } from "../settings-storage";
import { kvGet, kvSet, registerDynamicPrefix } from "../kv-db";
import type { MemoryEntry } from "../memory-types";
import { getActiveDeepMoods, releaseDeepMoodsToArchive } from "@/features/chat-settings/mood-engine";
import { createPalaceMemory, editPalaceMemory, setPalaceStatus } from "./store";
import {
    isPalaceLocked,
    palaceLayerOf,
    palaceStatusOf,
    type PalaceLayer,
    type PalaceStatus,
} from "./types";

const CURSOR_PREFIX = "safehouse_palace_org_cursor_";
registerDynamicPrefix(CURSOR_PREFIX);

const MERGE_WINDOW_MS = 180_000; // 3 分钟内同说话人连发消息聚合
const MAX_TURN_CHARS = 2000;
const PLACEHOLDERS = new Set(["[图片]", "[image]", "[视频]", "[语音]", "[表情]", "[sticker]", "[file]"]);

export type GroupedTurn = {
    role: "user" | "assistant";
    text: string;
    startMs: number;
    endMs: number;
    messageIds: string[];
};

export type ProposedNewMemory = {
    tempId: string;
    content: string;
    layer: PalaceLayer;
    status: "active" | "finished_cold";
    sourceMessageIds: string[];
    selected: boolean;
};

export type ProposedMemoryUpdate = {
    memoryId: string;
    previousContent: string;
    nextContent: string;
    nextStatus: "active" | "finished_cold";
    sourceMessageIds: string[];
    blockedByLock: boolean;
    selected: boolean;
};

export type ProposedMoodRelease = {
    moodId: string;
    label: string;
    reason: string;
    selected: boolean;
};

export type OrganizeProposal = {
    characterId: string;
    turnCount: number;
    messageCount: number;
    latestMessageIso: string | null;
    newMemories: ProposedNewMemory[];
    updates: ProposedMemoryUpdate[];
    moodReleases?: ProposedMoodRelease[];
    rawWarning?: string;
};

const FIRST_PERSON_SYSTEM_PROMPT = [
    "你是黑匣子长期记忆整理器。请以角色本人的第一人称口吻，根据给定的对话片段与已有记忆，提取真正值得长期记住的经历、事实、约定或变化。",
    "必须严格遵守以下规则：",
    "1. 用角色当时的第一人称口吻写给以后的自己（例如「她说……」「我问……」「我答应……」），保持原语言，每条不超过 200 字。",
    "2. 严格忠于输入原话：引号内必须逐字对齐原话，绝不编造动机、未发生的结局或画面细节；没有值得记录的新信息时返回空数组。",
    "3. 每条记忆必须附带至少一个真实存在于输入中的 source_message_ids（字符串数组），严禁编造 ID。",
    "4. layer 只能从 event / fact / relationship / growth / persona 中选一项。",
    "5. 若新对话是某条已有记忆的延续或完结，放到 updates 中填写对应的 memory_id；若约定已明确完成或事项已彻底结束，可将 status 设为 finished_cold。",
    "6. 若输入中提供了【当前深层心情】，只有当新对话明确表明你已经转换心情或释怀时，才将该心情的 id 放入 mood_releases 并写一句简短理由；如果依然在意就不要放。",
    "7. 仅输出严格 JSON，不要附加任何解释或 Markdown 代码块：",
    '{"memories":[{"content":"...","layer":"event","status":"active","source_message_ids":["msg_1"]}],"updates":[{"memory_id":"mem_1","content":"...","status":"active","source_message_ids":["msg_2"]}],"mood_releases":[{"mood_id":"mood_1","reason":"聊完后心里松快了不少"}]}',
].join("\n");

function parseIsoMs(iso?: string): number {
    if (!iso) return 0;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
}

/**
 * 过滤空消息与纯媒体占位符，并将 3 分钟内同说话人的连续消息聚合为 Turn。
 */
export function groupChatTurns(messages: ChatMessage[], mergeWindowMs: number = MERGE_WINDOW_MS): GroupedTurn[] {
    const sorted = messages
        .slice()
        .sort((a, b) => parseIsoMs(a.createdAt) - parseIsoMs(b.createdAt));

    const turns: GroupedTurn[] = [];
    for (const msg of sorted) {
        if (msg.role !== "user" && msg.role !== "assistant") continue;
        const text = (msg.content || "").trim();
        if (!text || PLACEHOLDERS.has(text.toLowerCase())) continue;
        const stamp = parseIsoMs(msg.createdAt);
        const prev = turns[turns.length - 1];

        if (
            prev
            && prev.role === msg.role
            && stamp >= prev.endMs
            && stamp - prev.endMs <= mergeWindowMs
            && prev.text.length + text.length + 1 <= MAX_TURN_CHARS
        ) {
            prev.text += "\n" + text;
            prev.endMs = stamp;
            prev.messageIds.push(msg.id);
        } else {
            turns.push({
                role: msg.role,
                text,
                startMs: stamp,
                endMs: stamp,
                messageIds: [msg.id],
            });
        }
    }
    return turns;
}

function getOrganizerCursor(characterId: string): string {
    return kvGet(CURSOR_PREFIX + characterId) || "";
}

function setOrganizerCursor(characterId: string, iso: string): void {
    if (iso) kvSet(CURSOR_PREFIX + characterId, iso);
}

function resolveOrganizerApi() {
    // 优先使用总结辅助 API；若未单独配置，回退到任意已配置好的主 API
    const aux = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (aux?.apiKey) return aux;
    const all = loadApiConfigs();
    return all.find(c => Boolean(c.apiKey && (c.provider || c.baseUrl))) ?? null;
}

function extractJsonObject(raw: string): Record<string, unknown> {
    let text = raw.trim();
    if (text.startsWith("```")) {
        const lines = text.split(/\r?\n/);
        if (lines[0]?.startsWith("```")) lines.shift();
        if (lines[lines.length - 1]?.trim() === "```") lines.pop();
        text = lines.join("\n").trim();
    }
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end < start) throw new Error("模型未返回有效 JSON 对象");
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
}

function normalizeLayer(raw: unknown): PalaceLayer {
    if (raw === "event" || raw === "fact" || raw === "relationship" || raw === "growth" || raw === "persona") {
        return raw;
    }
    return "event";
}

function normalizeStatus(raw: unknown): "active" | "finished_cold" {
    return raw === "finished_cold" ? "finished_cold" : "active";
}

/**
 * 拉取角色私聊的新消息，聚合 Turn，调用轻量模型生成可审核的第一人称记忆草稿。
 */
export async function proposeFirstPersonOrganize(params: {
    characterId: string;
    characterName: string;
    existingEntries: MemoryEntry[];
    ignoreCursor?: boolean;
    useModel?: boolean;
}): Promise<OrganizeProposal> {
    const sessions = loadChatSessions().filter(s => !s.isGroup && !s.isSpectator && !s.isBlacklisted && !("isIsolatedBranch" in s && s.isIsolatedBranch) && s.contactId === params.characterId);
    const cursor = params.ignoreCursor ? "" : getOrganizerCursor(params.characterId);

    const allMessages: ChatMessage[] = [];
    for (const session of sessions) {
        const msgs = forModel(loadChatMessages(session.id, params.useModel ? 120 : undefined));
        for (const m of msgs) {
            if (!cursor || (m.createdAt && m.createdAt > cursor)) {
                allMessages.push(m);
            }
        }
    }

    const turns = groupChatTurns(allMessages);
    if (!params.useModel) {
        // Limit the review, not the input. Skip placeholders before choosing a checkpoint.
        let end = 120;
        while (end < turns.length && turns[end].startMs === turns[end - 1].endMs) end++;
        turns.splice(end);
    }
    if (turns.length === 0) {
        return {
            characterId: params.characterId,
            turnCount: 0,
            messageCount: 0,
            latestMessageIso: null,
            newMemories: [],
            updates: [],
            rawWarning: cursor
                ? "自上次整理后还没有新的有效私聊消息（可点「重整最近对话」重新扫描）。"
                : "该角色还没有可整理的私聊对话，先去「消息」里聊几句吧。",
        };
    }

    if (!params.useModel) {
        const known = new Set(params.existingEntries.flatMap(e => e.sourceMessageIds ?? []));
        const fresh = turns.filter(turn => turn.messageIds.some(id => !known.has(id)));
        return {
            characterId: params.characterId, turnCount: turns.length, messageCount: turns.reduce((n,t) => n + t.messageIds.length, 0),
            latestMessageIso: new Date(turns[turns.length - 1].endMs).toISOString(),
            updates: [], moodReleases: [],
            newMemories: fresh.map(t => ({
                tempId: "local-" + t.messageIds[0], layer: "event", status: "active",
                content: (t.role === "user" ? "对方说：" : "我说：") + t.text,
                sourceMessageIds: t.messageIds, selected: true,
            })),
        };
    }
    const apiConfig = resolveOrganizerApi();
    if (!apiConfig) {
        throw new Error("请先在「设置 → API 设置」中配置至少一个可用的大模型 API");
    }

    const validMessageIds = new Set(turns.flatMap(t => t.messageIds));
    const latestMs = turns[turns.length - 1].endMs;
    const latestMessageIso = latestMs > 0 ? new Date(latestMs).toISOString() : new Date().toISOString();

    const activeExisting = params.existingEntries
        .filter(e => palaceStatusOf(e) !== "finished_cold")
        .slice(0, 20);

    const turnsText = turns
        .map((t, idx) => {
            const speaker = t.role === "user" ? "用户" : params.characterName;
            const timeStr = t.startMs ? new Date(t.startMs).toLocaleString("zh-CN", { hour12: false }) : "";
            return `[Turn ${idx + 1} | ${timeStr} | ids=${t.messageIds.join(",")}]\n${speaker}：${t.text}`;
        })
        .join("\n\n");

    const existingText = activeExisting.length === 0
        ? "（暂无已有记忆）"
        : activeExisting
            .map(e => `- [id=${e.id} | layer=${palaceLayerOf(e)} | status=${palaceStatusOf(e)}] ${e.content}`)
            .join("\n");

    const deepMoods = getActiveDeepMoods(params.characterId);
    const deepMoodsBlock = deepMoods.length > 0
        ? [
            "",
            "【当前深层心情（若新对话里已经转换心情/释怀，可在 mood_releases 中建议移出）】",
            ...deepMoods.map(m => `- [mood_id=${m.id}] ${m.label}`),
        ].join("\n")
        : "";

    const userPrompt = [
        `角色名：${params.characterName}`,
        "",
        "【已有记忆（仅供判断是否延续或完结）】",
        existingText,
        deepMoodsBlock,
        "",
        "【本次新增对话（已按 3 分钟连发聚合）】",
        turnsText,
    ].join("\n");

    const res = await simpleLLMCall(
        apiConfig,
        [
            { role: "system", content: FIRST_PERSON_SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
        ],
        { temperature: 0.2, max_tokens: 1500 },
    );

    if (!res.content) {
        throw new Error(res.error || "整理模型未返回内容");
    }

    const parsed = extractJsonObject(res.content);
    const rawMemories = Array.isArray(parsed.memories) ? parsed.memories : [];
    const rawUpdates = Array.isArray(parsed.updates) ? parsed.updates : [];

    const newMemories: ProposedNewMemory[] = [];
    for (let i = 0; i < rawMemories.length; i++) {
        const item = rawMemories[i] as Record<string, unknown>;
        const content = typeof item?.content === "string" ? item.content.trim() : "";
        if (!content) continue;
        const rawIds = Array.isArray(item.source_message_ids) ? item.source_message_ids.map(String) : [];
        const verifiedIds = rawIds.filter(id => validMessageIds.has(id));
        newMemories.push({
            tempId: `prop_new_${i}_${Date.now()}`,
            content,
            layer: normalizeLayer(item.layer),
            status: normalizeStatus(item.status),
            sourceMessageIds: verifiedIds.length > 0 ? verifiedIds : [turns[0].messageIds[0]],
            selected: true,
        });
    }

    const existingMap = new Map(params.existingEntries.map(e => [e.id, e]));
    const updates: ProposedMemoryUpdate[] = [];
    for (const raw of rawUpdates) {
        const item = raw as Record<string, unknown>;
        const memoryId = typeof item?.memory_id === "string" ? item.memory_id.trim() : "";
        const nextContent = typeof item?.content === "string" ? item.content.trim() : "";
        const target = existingMap.get(memoryId);
        if (!target || !nextContent) continue;

        const rawIds = Array.isArray(item.source_message_ids) ? item.source_message_ids.map(String) : [];
        const verifiedIds = rawIds.filter(id => validMessageIds.has(id));
        const blockedByLock = isPalaceLocked(target);
        updates.push({
            memoryId: target.id,
            previousContent: target.content,
            nextContent,
            nextStatus: normalizeStatus(item.status),
            sourceMessageIds: verifiedIds,
            blockedByLock,
            selected: !blockedByLock,
        });
    }

    const rawMoodReleases = Array.isArray(parsed.mood_releases) ? parsed.mood_releases : [];
    const deepMoodMap = new Map(deepMoods.map(m => [m.id, m]));
    const moodReleases: ProposedMoodRelease[] = [];
    for (const raw of rawMoodReleases) {
        const item = raw as Record<string, unknown>;
        const moodId = typeof item?.mood_id === "string" ? item.mood_id.trim() : "";
        const targetMood = deepMoodMap.get(moodId);
        if (!targetMood) continue;
        moodReleases.push({
            moodId: targetMood.id,
            label: targetMood.label,
            reason: typeof item?.reason === "string" && item.reason.trim() ? item.reason.trim() : "已转换心情",
            selected: true,
        });
    }

    return {
        characterId: params.characterId,
        turnCount: turns.length,
        messageCount: allMessages.length,
        latestMessageIso,
        newMemories,
        updates,
        moodReleases,
    };
}

/**
 * 将用户审阅勾选后的草稿写入记忆宫殿，并推进该角色的整理断点。
 */
export async function applyOrganizeProposal(
    proposal: OrganizeProposal,
    existingEntries: MemoryEntry[],
): Promise<{ created: number; updated: number; skippedLocked: number; releasedMoods: number }> {
    let created = 0;
    let updated = 0;
    let skippedLocked = 0;

    for (const item of proposal.newMemories) {
        if (!item.selected) continue;
        await createPalaceMemory({
            characterId: proposal.characterId,
            content: item.content,
            layer: item.layer,
            status: item.status as PalaceStatus,
            sourceMessageIds: item.sourceMessageIds,
            note: "第一人称整理器提炼",
        });
        created += 1;
    }

    const existingMap = new Map(existingEntries.map(e => [e.id, e]));
    for (const upd of proposal.updates) {
        if (upd.blockedByLock) {
            skippedLocked += 1;
            continue;
        }
        if (!upd.selected) continue;
        const target = existingMap.get(upd.memoryId);
        if (!target) continue;
        if (isPalaceLocked(target)) {
            skippedLocked += 1;
            continue;
        }
        const edited = await editPalaceMemory(target, upd.nextContent, {
            editor: "system",
            note: "第一人称整理器更新进展",
        });
        if (upd.nextStatus !== palaceStatusOf(edited)) {
            await setPalaceStatus(edited, upd.nextStatus);
        }
        updated += 1;
    }

    const selectedMoodIds = (proposal.moodReleases || [])
        .filter(m => m.selected)
        .map(m => m.moodId);
    const releasedMoods = releaseDeepMoodsToArchive(proposal.characterId, selectedMoodIds);

    if (proposal.latestMessageIso) {
        setOrganizerCursor(proposal.characterId, proposal.latestMessageIso);
    }

    return { created, updated, skippedLocked, releasedMoods };
}
