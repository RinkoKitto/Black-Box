// lib/memory-palace/transfer.ts
// 黑匣子标准搬家包（导入 / 导出 JSON）：
// 方便随时把手机本地黑匣子无损备份，或未来迁移至 H618 盒子 / 云端。

import { saveMemoryEntry } from "../memory-storage";
import type { MemoryEntry } from "../memory-types";
import {
    isPalaceLocked,
    palaceLayerOf,
    palaceLinksOf,
    palaceStatusOf,
    palaceVersionsOf,
    type PalaceLayer,
    type PalaceLink,
    type PalaceStatus,
    type PalaceVersion,
} from "./types";

export type BlackBoxExportRecord = {
    id: string;
    content: string;
    status: PalaceStatus;
    layer: PalaceLayer;
    createdAt: string;
    updatedAt: string;
    sourceMessageIds?: string[];
    versions: PalaceVersion[];
    links: PalaceLink[];
};

export type BlackBoxBundleV1 = {
    schema: "safehouse-blackbox-v1";
    exportedAt: string;
    characterId: string;
    characterName: string;
    records: BlackBoxExportRecord[];
};

export function buildBlackBoxBundle(params: {
    characterId: string;
    characterName: string;
    entries: MemoryEntry[];
}): BlackBoxBundleV1 {
    return {
        schema: "safehouse-blackbox-v1",
        exportedAt: new Date().toISOString(),
        characterId: params.characterId,
        characterName: params.characterName,
        records: params.entries.map(entry => ({
            id: entry.id,
            content: entry.content,
            status: palaceStatusOf(entry),
            layer: palaceLayerOf(entry),
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
            ...(entry.sourceMessageIds?.length ? { sourceMessageIds: entry.sourceMessageIds } : {}),
            versions: palaceVersionsOf(entry),
            links: palaceLinksOf(entry),
        })),
    };
}

export function triggerDownloadBlackBoxBundle(bundle: BlackBoxBundleV1): void {
    const json = JSON.stringify(bundle, null, 2);
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const safeName = (bundle.characterName || "character").replace(/[\\/:*?"<>|]/g, "_");
    const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const a = document.createElement("a");
    a.href = url;
    a.download = `blackbox_${safeName}_${dateTag}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 导入黑匣子搬家包：按 id 去重，绝不覆盖已有 locked 记录。
 */
export async function importBlackBoxBundleText(params: {
    characterId: string;
    jsonText: string;
    existingEntries: MemoryEntry[];
}): Promise<{ added: number; updated: number; skippedLocked: number }> {
    const parsed = JSON.parse(params.jsonText) as Partial<BlackBoxBundleV1>;
    if (parsed?.schema !== "safehouse-blackbox-v1" || !Array.isArray(parsed.records)) {
        throw new Error("不是有效的黑匣子搬家包（需要 safehouse-blackbox-v1 格式）");
    }

    if (parsed.characterId && parsed.characterId !== params.characterId) {
        throw Error("搬家包的角色编号与当前角色不符，请切换到原角色再恢复");
    }
    const existingMap = new Map(params.existingEntries.map(e => [e.id, e]));
    let added = 0;
    let updated = 0;
    let skippedLocked = 0;

    for (const rec of parsed.records) {
        if (!rec || typeof rec.id !== "string" || typeof rec.content !== "string" || !rec.content.trim()) {
            continue;
        }
        const existing = existingMap.get(rec.id);
        if (existing && isPalaceLocked(existing)) {
            skippedLocked += 1;
            continue;
        }

        const now = new Date().toISOString();
        const entry: MemoryEntry = {
            ...(existing ?? {}),
            id: rec.id,
            characterId: params.characterId,
            sourceApp: existing?.sourceApp ?? "chat",
            type: "long_term",
            content: rec.content.trim(),
            importance: existing?.importance ?? (rec.status === "locked" ? 0.9 : 0.7),
            salience: existing?.salience ?? (rec.status === "locked" ? 9 : 7),
            createdAt: rec.createdAt || existing?.createdAt || now,
            updatedAt: rec.updatedAt || now,
            ...(rec.sourceMessageIds?.length ? { sourceMessageIds: rec.sourceMessageIds } : {}),
            metadata: {
                ...(existing?.metadata ?? {}),
                manual: true,
                protected: rec.status === "locked",
                palaceStatus: rec.status || "active",
                palaceLayer: rec.layer || "event",
                palaceVersions: Array.isArray(rec.versions) && rec.versions.length > 0
                    ? rec.versions
                    : [{ version: 1, content: rec.content.trim(), editedAt: now, editor: "user" }],
                palaceLinks: Array.isArray(rec.links) ? rec.links : [],
            },
        };
        await saveMemoryEntry(entry, { restoring: true });
        existingMap.set(entry.id, entry);
        if (existing) updated += 1;
        else added += 1;
    }

    return { added, updated, skippedLocked };
}
