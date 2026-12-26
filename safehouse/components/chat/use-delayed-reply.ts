import { useEffect, useRef, type RefObject } from "react";
import { loadChatMessages, type ChatMessage, type ChatSession } from "@/lib/chat-storage";
import { loadChatSettings } from "@/features/chat-settings/store";
import { onAppEvent } from "@/lib/core/event-bus";

// Only a new local send arms the timer. Rendering history or leaving busy state cannot rearm it.
export function useDelayedReply(session: ChatSession, busy: boolean, reply: () => Promise<void>,
    generating: RefObject<boolean>) {
    const { id, contactId, isGroup } = session;
    const latest = useRef(reply);
    latest.current = reply;
    const timer = useRef<number | undefined>(undefined);

    useEffect(() => {
        const cancel = () => window.clearTimeout(timer.current);
        const unsubscribe = onAppEvent("chat-settings-updated", detail => {
            if (detail.characterId === contactId && !loadChatSettings(contactId).delayedAutoReply) cancel();
        });
        return () => { unsubscribe(); cancel(); };
    }, [id, contactId, busy]);

    return (message: ChatMessage) => {
        window.clearTimeout(timer.current);
        if (busy || message.role !== "user" || message.sessionId !== id || isGroup || !contactId) return;
        const settings = loadChatSettings(contactId);
        if (!settings.delayedAutoReply) return;
        const min = Math.min(60, Math.max(1, settings.delayMinMinutes || 1));
        const max = Math.min(120, Math.max(min, settings.delayMaxMinutes || 5));
        timer.current = window.setTimeout(() => {
            if (!generating.current && loadChatMessages(id, 1)[0]?.id === message.id
                && loadChatSettings(contactId).delayedAutoReply) void latest.current();
        }, (min + Math.random() * (max - min)) * 60000);
    };
}
