// lib/memory-palace/store.ts
// 黑匣子记忆宫殿读写操作：
// - 新增记忆（带三态、分层与初始 v1 版本）
// - 安全修改正文（保留全部旧版本历史，程序硬拦截后台覆盖 locked 记录）
// - 三态切换与分层调整
// - 版本回滚（以追加新版本的方式恢复旧正文，历史永不丢失）

import type { MemoryEntry } from "../memory-types";
import { saveMemoryEntry } from "../memory-storage";
import {
    isPalaceLocked,
    palaceVersionsOf,
    type PalaceLayer,
    type PalaceStatus,
    type PalaceVersion,
} from "./types";

function generatePalaceId(): string {
    return `mem_palace_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function createPalaceMemory(params: {
    characterId: string;
    content: string;
    layer: PalaceLayer;
    status?: PalaceStatus;
    sourceMessageIds?: string[];
    note?: string;
}): Promise<MemoryEntry> {
    const content = params.content.trim();
    if (!content) throw new Error("记忆正文不能为空");

    const now = new Date().toISOString();
    const status: PalaceStatus = params.status ?? "active";
    const initialVersion: PalaceVersion = {
        version: 1,
        content,
        editedAt: now,
        editor: "user",
        ...(params.note ? { note: params.note } : {}),
    };

    const entry: MemoryEntry = {
        id: generatePalaceId(),
        characterId: params.characterId,
        sourceApp: "chat",
        type: "long_term",
        content,
        importance: status === "locked" ? 0.9 : 0.7,
        salience: status === "locked" ? 9 : 7,
        kind: params.layer === "persona" ? "trait_shift" : params.layer === "growth" ? "reflection" : "episode",
        createdAt: now,
        updatedAt: now,
        ...(params.sourceMessageIds?.length ? { sourceMessageIds: params.sourceMessageIds } : {}),
        metadata: {
            manual: true,
            protected: status === "locked",
            revision: 1,
            palaceStatus: status,
            palaceLayer: params.layer,
            palaceVersions: [initialVersion],
        },
    };

    await saveMemoryEntry(entry);
    return entry;
}

export async function editPalaceMemory(
    entry: MemoryEntry,
    nextContent: string,
    options?: {
        editor?: "user" | "system";
        note?: string;
        layer?: PalaceLayer;
    },
): Promise<MemoryEntry> {
    const editor = options?.editor ?? "user";
    if (editor === "system" && isPalaceLocked(entry)) {
        throw new Error(`Memory ${entry.id} is locked and cannot be overwritten by background organizer`);
    }

    const trimmed = nextContent.trim();
    if (!trimmed) throw new Error("记忆正文不能为空");

    const now = new Date().toISOString();
    const prevVersions = palaceVersionsOf(entry);
    const nextVersionNum = prevVersions[prevVersions.length - 1].version + 1;
    const updatedVersions: PalaceVersion[] = [
        ...prevVersions,
        {
            version: nextVersionNum,
            content: trimmed,
            editedAt: now,
            editor,
            ...(options?.note ? { note: options.note } : {}),
        },
    ];

    const updated: MemoryEntry = {
        ...entry,
        content: trimmed,
        updatedAt: now,
        metadata: {
            ...(entry.metadata ?? {}),
            manual: editor === "user" ? true : entry.metadata?.manual,
            revision: nextVersionNum,
            ...(options?.layer ? { palaceLayer: options.layer } : {}),
            palaceVersions: updatedVersions,
        },
    };

    await saveMemoryEntry(updated);
    return updated;
}

export async function setPalaceStatus(entry: MemoryEntry, status: PalaceStatus): Promise<MemoryEntry> {
    const now = new Date().toISOString();
    const updated: MemoryEntry = {
        ...entry,
        updatedAt: now,
        metadata: {
            ...(entry.metadata ?? {}),
            palaceStatus: status,
            protected: status === "locked" ? true : entry.metadata?.protected === true && entry.metadata?.palaceStatus !== "locked",
        },
    };
    await saveMemoryEntry(updated);
    return updated;
}

export async function setPalaceLayer(entry: MemoryEntry, layer: PalaceLayer): Promise<MemoryEntry> {
    const now = new Date().toISOString();
    const updated: MemoryEntry = {
        ...entry,
        updatedAt: now,
        metadata: {
            ...(entry.metadata ?? {}),
            palaceLayer: layer,
        },
    };
    await saveMemoryEntry(updated);
    return updated;
}

export async function restorePalaceVersion(entry: MemoryEntry, targetVersion: number): Promise<MemoryEntry> {
    const versions = palaceVersionsOf(entry);
    const found = versions.find(v => v.version === targetVersion);
    if (!found) throw new Error(`未找到版本 v${targetVersion}`);
    return editPalaceMemory(entry, found.content, {
        editor: "user",
        note: `从 v${targetVersion} 恢复`,
    });
}
