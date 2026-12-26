"use client";

import { ChatMessage } from "@/lib/chat-storage";

// Adjacent displayed rows can enclose stored tool events. Preserve the existing
// deletion range only when both endpoints are selected.
export function getDeleteTargets(
    storedMessages: readonly Pick<ChatMessage, "id">[],
    visibleSelectableMessageIds: readonly string[],
    selectedMessageIds: ReadonlySet<string>,
): string[] {
    const storedIndexById = new Map(storedMessages.map((msg, index) => [msg.id, index]));
    const targets = new Set<string>();

    selectedMessageIds.forEach(id => {
        if (storedIndexById.has(id)) targets.add(id);
    });

    for (let i = 0; i < visibleSelectableMessageIds.length - 1; i += 1) {
        const leftId = visibleSelectableMessageIds[i];
        const rightId = visibleSelectableMessageIds[i + 1];
        if (!selectedMessageIds.has(leftId) || !selectedMessageIds.has(rightId)) continue;

        const leftIndex = storedIndexById.get(leftId);
        const rightIndex = storedIndexById.get(rightId);
        if (leftIndex === undefined || rightIndex === undefined || rightIndex <= leftIndex) continue;

        for (let storedIndex = leftIndex + 1; storedIndex < rightIndex; storedIndex += 1) {
            targets.add(storedMessages[storedIndex].id);
        }
    }

    return [...targets];
}
