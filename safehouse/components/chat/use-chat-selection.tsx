"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChatSession, loadChatMessages, deleteChatMessage, deleteChatMessagesByIds } from "@/lib/chat-storage";
import { Character } from "@/lib/character-types";
import { cleanupDeletedMessageMeta, loadAllReactions } from "@/features/message-actions/store";
import { ConfirmDialog } from "@/components/ui/modal";
import type { UserIdentity } from "@/components/settings/user-identity";
import { AlertCircle, Trash2, Forward, X } from "lucide-react";
import { isTransientMessage } from "./chat-message-window";
import { useChatTimeline } from "./use-chat-timeline";
import { RenderChatMessage, useChatProjection } from "./use-chat-projection";
import { getDeleteTargets } from "./chat-delete-targets";
import { getStoredActionMessageId } from "./use-chat-message-menu";

type SelectionOptions = {
    session: ChatSession;
    character: Character | null;
    userIdentity: UserIdentity | null;
    timeline: Pick<ReturnType<typeof useChatTimeline>, "messages" | "syncMessagesFromStorage" | "removeTransientMessage">;
    projection: Pick<ReturnType<typeof useChatProjection>, "getSelectableStoredMessageId" | "visibleSelectableMessageIds">;
    setActiveMessageId: (id: string | null) => void;
    setForwardQueue: (items: { senderLabel: string; content: string }[]) => void;
    setReactionsMap: (value: Record<string, string[]>) => void;
    closePanels: () => void;
    showChatToast: (text: string) => void;
};

export function useChatSelection({
    session, character, userIdentity, timeline, projection, setActiveMessageId,
    setForwardQueue, setReactionsMap, closePanels, showChatToast,
}: SelectionOptions) {
    const { messages, syncMessagesFromStorage, removeTransientMessage } = timeline;
    const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
    const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
    const [showConfirmMultiDelete, setShowConfirmMultiDelete] = useState(false);
    const handleDeleteMessage = (msgId: string) => {
        if (isTransientMessage(msgId)) {
            removeTransientMessage(msgId);
            setActiveMessageId(null);
            return;
        }
        setActiveMessageId(null);
        const targetMsg = loadChatMessages(session.id).find(m => m.id === msgId);
        if (!targetMsg) return;
        deleteChatMessage(msgId);
        cleanupDeletedMessageMeta([msgId]);
        setReactionsMap(loadAllReactions());
        syncMessagesFromStorage();
    };

    const { visibleSelectableMessageIds, getSelectableStoredMessageId } = projection;

    const multiDeleteTargetIds = useMemo(() => {
        if (selectedMessageIds.size === 0) return [];
        const storedMessages = loadChatMessages(session.id);
        return getDeleteTargets(storedMessages, visibleSelectableMessageIds, selectedMessageIds);
    }, [selectedMessageIds, session.id, visibleSelectableMessageIds]);

    const cancelMultiSelect = useCallback(() => {
        setIsMultiSelectMode(false);
        setSelectedMessageIds(new Set());
        setShowConfirmMultiDelete(false);
    }, []);

    const toggleMultiSelectedMessage = useCallback((messageId: string) => {
        setSelectedMessageIds(prev => {
            const next = new Set(prev);
            if (next.has(messageId)) next.delete(messageId);
            else next.add(messageId);
            return next;
        });
    }, []);

    const startMultiSelectFromMessage = useCallback((msg: RenderChatMessage) => {
        const storedId = getSelectableStoredMessageId(msg);
        if (!storedId) return;
        setActiveMessageId(null);
        closePanels();
        setIsMultiSelectMode(true);
        setSelectedMessageIds(new Set([storedId]));
    }, [getSelectableStoredMessageId, closePanels, setActiveMessageId]);

    const confirmMultiDelete = useCallback(() => {
        if (multiDeleteTargetIds.length === 0) {
            showChatToast("请选择要删除的消息");
            return;
        }
        setShowConfirmMultiDelete(true);
    }, [multiDeleteTargetIds.length, showChatToast]);

    const handleMultiDeleteConfirmed = () => {

        const deletedCount = deleteChatMessagesByIds(session.id, multiDeleteTargetIds);
        cleanupDeletedMessageMeta(multiDeleteTargetIds);
        setReactionsMap(loadAllReactions());
        syncMessagesFromStorage();
        cancelMultiSelect();
        if (deletedCount > 0) showChatToast(`已删除 ${deletedCount} 条历史`);
    };

    useEffect(() => { cancelMultiSelect(); }, [session.id, cancelMultiSelect]);

    const controls = (
        <>
            {isMultiSelectMode && (
                <div className="im-multi-select-bar chat-room-main-pane" data-ui="multi-select">
                    <div className="im-multi-select-pill im-glass-pill">
                        <button
                            type="button"
                            className="im-multi-close-btn"
                            onClick={cancelMultiSelect}
                            aria-label="退出多选"
                            title="退出多选"
                        >
                            <X size={18} strokeWidth={2} />
                        </button>
                        <span className="im-multi-count">已选 {selectedMessageIds.size} 条</span>
                        <div className="im-multi-actions">
                            <button
                                type="button"
                                className="im-multi-act-btn"
                                disabled={selectedMessageIds.size === 0}
                                onClick={() => {
                                    const picked = messages.filter((m) => selectedMessageIds.has(getStoredActionMessageId(m)));
                                    const charLabel = session.alias || character?.name || "对方";
                                    setForwardQueue(
                                        picked.map((m) => ({
                                            senderLabel: m.role === "user" ? (userIdentity?.name || "我") : (session.isGroup ? (m.senderName || charLabel) : charLabel),
                                            content: m.content?.trim() || m.mediaData?.label || "[媒体消息]",
                                        })),
                                    );
                                    cancelMultiSelect();
                                }}
                                title="批量转发"
                            >
                                <Forward size={16} />
                                <span>转发</span>
                            </button>
                            <button
                                type="button"
                                className="im-multi-act-btn is-danger"
                                disabled={selectedMessageIds.size === 0 || multiDeleteTargetIds.length === 0}
                                onClick={confirmMultiDelete}
                                title="批量删除"
                            >
                                <Trash2 size={16} />
                                <span>删除</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {showConfirmMultiDelete && (
                <ConfirmDialog
                    title="删除选中消息？"
                    message={
                        multiDeleteTargetIds.length > selectedMessageIds.size
                            ? `将删除已选消息，并一并删除相邻已选消息之间的隐藏历史。实际删除 ${multiDeleteTargetIds.length} 条，删除后无法恢复。`
                            : `将删除已选的 ${multiDeleteTargetIds.length} 条消息，删除后无法恢复。`
                    }
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="删除"
                    cancelLabel="取消"
                    onConfirm={handleMultiDeleteConfirmed}
                    onCancel={() => setShowConfirmMultiDelete(false)}
                />
            )}
        </>
    );
    return {
        isMultiSelectMode, selectedMessageIds, startMultiSelectFromMessage,
        toggleMultiSelectedMessage, handleDeleteMessage, controls,
    };
}
