// lib/memory-palace/types.ts
// 黑匣子记忆宫殿（Black Box Memory Palace）本地核心模型：
// 三态管理（active / finished_cold / locked）、五层内容分类与不可丢弃的版本修订历史。
// 所有字段均存放在 MemoryEntry.metadata 中，完全向后兼容底座原有数据与备份格式。

import type { MemoryEntry } from "../memory-types";

/** 记忆三态：
 *  active        生效中：参与日常自动召回
 *  finished_cold 已完结冷存：退出日常自动召回，点名/搜索仍可查回，绝不删除
 *  locked        已锁定：参与日常召回，程序硬保护禁止后台整理自动覆盖 */
export type PalaceStatus = "active" | "finished_cold" | "locked";

/** 记忆宫殿分层（对齐 blackbox/docs/MEMORY_SYSTEM.md） */
export type PalaceLayer = "event" | "fact" | "relationship" | "growth" | "persona";

/** 单条修订历史快照（旧版本只追加、不覆写） */
export type PalaceVersion = {
    version: number;
    content: string;
    editedAt: string;
    editor: "user" | "system";
    note?: string;
};

/** 一跳带证据联想（对齐 blackbox/docs/MEMORY_SYSTEM.md） */
export type PalaceLink = {
    targetId: string;
    reason: string;
    createdAt: string;
};

export const PALACE_STATUS_META: Record<PalaceStatus, { label: string; desc: string; badgeBg: string; badgeColor: string }> = {
    active: {
        label: "生效中",
        desc: "参与日常聊天自动召回",
        badgeBg: "rgba(34, 197, 94, 0.14)",
        badgeColor: "#15803d",
    },
    finished_cold: {
        label: "冷存",
        desc: "退出日常自动召回，但搜索/点名仍可查回",
        badgeBg: "rgba(100, 116, 139, 0.16)",
        badgeColor: "#475569",
    },
    locked: {
        label: "已锁定",
        desc: "参与召回，后台整理绝不可自动覆盖",
        badgeBg: "rgba(245, 158, 11, 0.16)",
        badgeColor: "#b45309",
    },
};

export const PALACE_LAYER_META: Record<PalaceLayer, { label: string; hint: string }> = {
    event: { label: "事件", hint: "谁在何时做了什么、当时的情境" },
    fact: { label: "事实与认知", hint: "用户陈述、看法、偏好与客观事实" },
    relationship: { label: "关系与约定", hint: "双方约定、共同经历、私有梗与边界" },
    growth: { label: "角色成长", hint: "经验、判断转折及改变的理由" },
    persona: { label: "人格", hint: "用词、幽默、回应习惯与互动样例" },
};

export const PALACE_LAYER_ORDER: readonly PalaceLayer[] = [
    "event",
    "fact",
    "relationship",
    "growth",
    "persona",
];

export const PALACE_STATUS_ORDER: readonly PalaceStatus[] = [
    "active",
    "locked",
    "finished_cold",
];

export function palaceStatusOf(entry: Pick<MemoryEntry, "metadata">): PalaceStatus {
    const raw = entry.metadata?.palaceStatus;
    if (raw === "finished_cold" || raw === "locked" || raw === "active") return raw;
    return "active";
}

export function isPalaceCold(entry: Pick<MemoryEntry, "metadata">): boolean {
    return palaceStatusOf(entry) === "finished_cold";
}

export function isPalaceLocked(entry: Pick<MemoryEntry, "metadata">): boolean {
    return palaceStatusOf(entry) === "locked";
}

export function palaceLayerOf(entry: Pick<MemoryEntry, "metadata" | "kind">): PalaceLayer {
    const raw = entry.metadata?.palaceLayer;
    if (
        raw === "event"
        || raw === "fact"
        || raw === "relationship"
        || raw === "growth"
        || raw === "persona"
    ) {
        return raw;
    }
    // 兼容旧数据：按已有 kind/contentKind 做温和映射
    const contentKind = entry.metadata?.contentKind;
    if (contentKind === "preference" || contentKind === "plan") return "fact";
    if (entry.kind === "trait_shift") return "persona";
    if (entry.kind === "reflection") return "growth";
    return "event";
}

export function palaceVersionsOf(entry: Pick<MemoryEntry, "metadata" | "content" | "createdAt" | "updatedAt">): PalaceVersion[] {
    const raw = entry.metadata?.palaceVersions;
    if (Array.isArray(raw)) {
        const valid = raw.filter(
            (item): item is PalaceVersion =>
                Boolean(item)
                && typeof item === "object"
                && typeof (item as PalaceVersion).version === "number"
                && typeof (item as PalaceVersion).content === "string"
                && typeof (item as PalaceVersion).editedAt === "string",
        );
        if (valid.length > 0) return valid;
    }
    // 旧数据尚未产生修订历史时，将当前正文视作 v1
    return [{
        version: 1,
        content: entry.content,
        editedAt: entry.updatedAt || entry.createdAt,
        editor: entry.metadata?.manual === true ? "user" : "system",
    }];
}

export function palaceLinksOf(entry: Pick<MemoryEntry, "metadata">): PalaceLink[] {
    const raw = entry.metadata?.palaceLinks;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
        (item): item is PalaceLink =>
            Boolean(item)
            && typeof item === "object"
            && typeof (item as PalaceLink).targetId === "string"
            && typeof (item as PalaceLink).reason === "string",
    );
}
