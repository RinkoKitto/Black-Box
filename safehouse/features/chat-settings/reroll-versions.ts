// features/chat-settings/reroll-versions.ts — 重 Roll 多版本历史管理（内存级，不污染主库）

import type { ChatMessage } from "@/lib/chat-storage";

export type RerollSlotState = {
    /** 本轮重 Roll 之前的上下文末尾消息 ID（用于判断是否仍是同一轮） */
    anchorMessageId: string;
    /** 保留的所有回复版本，每个版本包含该轮生成的 1..N 条气泡快照 */
    versions: ChatMessage[][];
    /** 当前正在展示的版本索引 */
    activeIndex: number;
};

const sessionRerollMap = new Map<string, RerollSlotState>();

export function getRerollSlot(sessionId: string): RerollSlotState | null {
    return sessionRerollMap.get(sessionId) ?? null;
}

export function clearRerollSlot(sessionId: string): void {
    sessionRerollMap.delete(sessionId);
}

/**
 * 开始一次重 Roll 前，把当前展示的旧回复版本存进版本槽。
 * 如果 anchorMessageId 变了（开启了新一轮对话），则重置旧槽位。
 */
export function savePreviousVersionBeforeReroll(
    sessionId: string,
    anchorMessageId: string,
    oldTailMessages: ChatMessage[],
): RerollSlotState {
    if (oldTailMessages.length === 0) {
        const empty: RerollSlotState = { anchorMessageId, versions: [], activeIndex: -1 };
        sessionRerollMap.set(sessionId, empty);
        return empty;
    }

    const existing = sessionRerollMap.get(sessionId);
    const snapshot = oldTailMessages.map((m) => ({ ...m }));

    if (!existing || existing.anchorMessageId !== anchorMessageId) {
        const created: RerollSlotState = {
            anchorMessageId,
            versions: [snapshot],
            activeIndex: 0,
        };
        sessionRerollMap.set(sessionId, created);
        return created;
    }

    // 避免重复保存完全一样的版本
    const firstId = snapshot[0]?.id;
    const alreadyExists = existing.versions.some((v) => v[0]?.id === firstId);
    if (!alreadyExists) {
        existing.versions.push(snapshot);
    }
    return existing;
}

/** 重 Roll 新版本生成完毕后，把新生成的消息列表作为最新版本追加进去并选中 */
export function appendNewRerollVersion(
    sessionId: string,
    anchorMessageId: string,
    newTailMessages: ChatMessage[],
): RerollSlotState | null {
    if (newTailMessages.length === 0) return sessionRerollMap.get(sessionId) ?? null;
    const existing = sessionRerollMap.get(sessionId);
    if (!existing || existing.anchorMessageId !== anchorMessageId) return null;

    const snapshot = newTailMessages.map((m) => ({ ...m }));
    existing.versions.push(snapshot);
    existing.activeIndex = existing.versions.length - 1;
    return existing;
}

/** 切换到指定版本，返回该版本的消息数组 */
export function selectRerollVersion(sessionId: string, nextIndex: number): ChatMessage[] | null {
    const existing = sessionRerollMap.get(sessionId);
    if (!existing || existing.versions.length === 0) return null;
    const clamped = Math.max(0, Math.min(existing.versions.length - 1, nextIndex));
    existing.activeIndex = clamped;
    return existing.versions[clamped].map((m) => ({ ...m }));
}
