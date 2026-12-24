// lib/memory-palace/retrieval.ts
// 热路径检索保护（650ms 向量超时熔断 + 冷存过滤 + 点名/手动搜索绕过冷存）。

import type { MemoryEntry } from "../memory-types";
import { isPalaceCold, palaceLayerOf, palaceStatusOf, type PalaceLayer, type PalaceStatus } from "./types";

/** 同步热路径向量查询超时阈值（对齐 blackbox Stage 2 0.4.0 的 650ms 熔断策略） */
export const PALACE_EMBED_TIMEOUT_MS = 650;

/**
 * 为热路径异步向量请求加上硬超时熔断。
 * 超时后立刻返回 null，由上层降级为本地文字检索，绝不阻塞聊天生成。
 */
export async function withEmbedTimeout<T>(
    promise: Promise<T | null>,
    timeoutMs: number = PALACE_EMBED_TIMEOUT_MS,
): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            promise.catch(() => null),
            new Promise<null>(resolve => {
                timer = setTimeout(() => resolve(null), Math.max(50, timeoutMs));
            }),
        ]);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

/**
 * 判断一条记忆是否允许进入日常自动召回：
 * finished_cold（已完结冷存）退出日常自动召回；active 与 locked 正常参与。
 */
export function isEntryAllowedForAutoRecall(entry: Pick<MemoryEntry, "metadata">): boolean {
    return !isPalaceCold(entry);
}

/**
 * 宫殿内手动搜索 / 点名回查：
 * 明确绕过冷存限制，即使 status === "finished_cold" 只要命中关键词也能查回。
 */
export function filterPalaceEntries(
    entries: MemoryEntry[],
    options: {
        query?: string;
        status?: PalaceStatus | "all";
        layer?: PalaceLayer | "all";
    },
): MemoryEntry[] {
    const q = (options.query ?? "").trim().toLowerCase();
    const statusFilter = options.status ?? "all";
    const layerFilter = options.layer ?? "all";

    return entries.filter(entry => {
        if (statusFilter !== "all" && palaceStatusOf(entry) !== statusFilter) return false;
        if (layerFilter !== "all" && palaceLayerOf(entry) !== layerFilter) return false;
        if (!q) return true;
        if (entry.content.toLowerCase().includes(q)) return true;
        // 允许按来源消息 ID 精确回溯
        if (entry.sourceMessageIds?.some(id => id.toLowerCase().includes(q))) return true;
        return false;
    });
}
