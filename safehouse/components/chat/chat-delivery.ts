"use client";

import { ChatSession, ChatMessage, pushChatMessage } from "@/lib/chat-storage";

import { Character } from "@/lib/character-types";

import { cancelFollowUp } from "@/lib/follow-up-service";
import type { UserIdentity } from "@/components/settings/user-identity";
import { GROUP_SELF_KEY, getGroupMuteRemainingMs, formatMuteRemainingLabel } from "@/lib/group-admin";

type DeliveryContext = {
    session: ChatSession;
    character: Character | null;
    userIdentity: UserIdentity | null;
    isGenerating: boolean;
    quotingMessage: ChatMessage | null;
    setQuotingMessage: (value: ChatMessage | null) => void;
    setPendingGenerate: (value: boolean) => void;
    appendMessages: (message: ChatMessage) => void;
    showChatToast: (text: string) => void;
    triggerAIResponse: () => Promise<void>;
};

export function createChatDelivery({
    session, character, userIdentity, isGenerating, quotingMessage, setQuotingMessage,
    setPendingGenerate, appendMessages, showChatToast, triggerAIResponse,
}: DeliveryContext) {
    // 围观群/被禁言时用户不能发言
    const ensureGroupSpeakPermission = (): boolean => {
        if (!session.isGroup) return true;
        if (session.isSpectator) {
            showChatToast("围观群不能发言，只能点生成");
            return false;
        }
        const muteMs = getGroupMuteRemainingMs(session, GROUP_SELF_KEY);
        if (muteMs > 0) {
            showChatToast(`你已被禁言，剩余${formatMuteRemainingLabel(muteMs)}`);
            return false;
        }
        return true;
    };

    const canSend = () => {
        if (!ensureGroupSpeakPermission()) return false;
        if (isGenerating) showChatToast("请先等待对方回复");
        return !isGenerating;
    };

    const publish = (message: ChatMessage) => {
        appendMessages(message);
        setPendingGenerate(true);
    };

    const handleSendText = (text: string, options?: { autoReply?: boolean }): boolean => {
        if (!canSend()) return false;
        const trimmed = text.trim();
        if (!trimmed) return false;

        // Cancel any pending follow-up for this session
        cancelFollowUp(session.id);

        // If quoting a message, send as quote type
        const isQuoting = !!quotingMessage;
        const quoteData = quotingMessage ? {
            quoteMessageId: quotingMessage.id,
            quotePreview: quotingMessage.content.slice(0, 50),
            quoteRole: quotingMessage.role,
        } : undefined;
        setQuotingMessage(null);

        const newMsg = pushChatMessage({
            sessionId: session.id,
            role: "user",
            content: trimmed,
            mediaType: isQuoting ? "quote" : undefined,
            mediaData: isQuoting ? quoteData : undefined,
        });
        publish(newMsg);
        if (options?.autoReply) void triggerAIResponse();
        return true;
    };
    // ── Rich media send helpers ──
    const sendRichMessage = (mediaType: ChatMessage["mediaType"], mediaData: ChatMessage["mediaData"], content: string = "", mediaUrl?: string): boolean => {
        if (!canSend()) return false;
        cancelFollowUp(session.id);

        if (mediaType === "poke") {
            const pokeSender = userIdentity?.name || "你";
            const pokeTarget = mediaData?.pokeTarget || character?.name || "对方";
            const sysMsg = pushChatMessage({
                sessionId: session.id,
                role: "user",
                content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                mediaType: "poke",
                mediaData: { pokeSender, pokeTarget },
            });
            publish(sysMsg);
            return true;
        }

        const newMsg = pushChatMessage({
            sessionId: session.id,
            role: "user",
            content,
            mediaType,
            mediaData,
            ...(mediaUrl ? { mediaUrl } : {}),
        });
        // 内联 dataURL 不常驻落库：外置媒体仓回写引用（异步，不阻塞发送）
        if (mediaUrl?.startsWith("data:") || mediaData?.stickerUrl?.startsWith("data:")) {
            void import("@/lib/chat-storage").then(m => m.externalizeChatMessageMedia(newMsg.id));
        }
        publish(newMsg);
        return true;
    };

    const sendSystemInstruction = (content: string): boolean => {
        if (isGenerating) {
            showChatToast("请先等待对方回复");
            return false;
        }
        const trimmed = content.trim();
        if (!trimmed) return false;

        cancelFollowUp(session.id);
        setQuotingMessage(null);

        const newMsg = pushChatMessage({
            sessionId: session.id,
            role: "system",
            content: trimmed,
            mediaType: "system_instruction",
        });
        publish(newMsg);
        return true;
    };

    return { handleSendText, sendRichMessage, sendSystemInstruction };
}
