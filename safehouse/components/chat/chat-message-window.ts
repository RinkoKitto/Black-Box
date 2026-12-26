"use client";

import { ChatMessage } from "@/lib/chat-storage";

export const TRANSIENT_MESSAGE_PREFIX = "ui-transient-";
export function isTransientMessage(msg: Pick<ChatMessage, "id"> | string): boolean {
    return (typeof msg === "string" ? msg : msg.id).startsWith(TRANSIENT_MESSAGE_PREFIX);
}

// Keep the first visible stored message anchored when incoming events refresh history.
export function selectStoredMessageWindow(
    allMsgs: ChatMessage[],
    visible: ChatMessage[],
    hasMore: boolean,
    initialLoad: number,
) {
    if (allMsgs.length <= initialLoad) {
        return { nextMessages: allMsgs, nextHasMore: false };
    }

    const visibleStoredMessages = visible.filter(msg => !isTransientMessage(msg));
    const currentVisibleCount = Math.max(visibleStoredMessages.length, initialLoad);

    if (!hasMore && visibleStoredMessages.length >= allMsgs.length) {
        return { nextMessages: allMsgs, nextHasMore: false };
    }

    const firstVisibleId = visibleStoredMessages[0]?.id;
    const firstVisibleIndex = firstVisibleId
        ? allMsgs.findIndex(msg => msg.id === firstVisibleId)
        : -1;
    const startIndex = firstVisibleIndex >= 0
        ? firstVisibleIndex
        : Math.max(0, allMsgs.length - currentVisibleCount);

    return {
        nextMessages: allMsgs.slice(startIndex),
        nextHasMore: startIndex > 0,
    };
}
