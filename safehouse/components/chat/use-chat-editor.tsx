"use client";

import { useState } from "react";
import {
    ChatSession,
    ChatMessage,
    loadChatMessages,
    editBubble,
    isSystemInstructionMessage,
} from "@/lib/chat-storage";
import { useChatTimeline } from "./use-chat-timeline";

type EditorContext = {
    session: ChatSession;
    setActiveMessageId: (id: string | null) => void;
    applyEditTextRegex: (text: string, placement: 1 | 2 | 5 | 6, isOffline?: boolean) => string;
    timeline: Pick<ReturnType<typeof useChatTimeline>,
        "messages" | "syncMessagesFromStorage">;
};

export function useChatEditor({
    session, setActiveMessageId,
    applyEditTextRegex, timeline,
}: EditorContext) {
    const { messages, syncMessagesFromStorage } = timeline;
    const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
    const [editingContent, setEditingContent] = useState("");
    const handleEditMessageStart = (msg: ChatMessage) => {
        setEditingMessageId(msg.id);
        // 语音条的文字存在 mediaData.label 里，content 是空的
        setEditingContent(msg.mediaType === "audio" ? (msg.mediaData?.label || msg.content) : msg.content);
        setActiveMessageId(null);
    };

    const handleEditMessageSave = () => {
        if (!editingMessageId || !editingContent.trim()) {
            setEditingMessageId(null);
            setEditingContent("");
            return;
        }

        const originalMessage = messages.find(m => m.id === editingMessageId) || loadChatMessages(session.id).find(m => m.id === editingMessageId);
        const isEditingSystemInstruction = originalMessage ? isSystemInstructionMessage(originalMessage) : false;
        const placement = originalMessage?.role === "user" ? 1 : 2;
        const nextContent = isEditingSystemInstruction
            ? editingContent.trim()
            : applyEditTextRegex(editingContent.trim(), placement, false);
        const mediaData = originalMessage?.mediaData;
        const clean = mediaData ? { ...mediaData, manualTranslation: undefined } : undefined;
        editBubble(editingMessageId, originalMessage?.mediaType === "audio"
            ? { mediaData: { ...clean, label: nextContent } }
            : { content: nextContent, mediaData: clean });
        setEditingMessageId(null);
        setEditingContent("");
        syncMessagesFromStorage();
        const ta = document.querySelector<HTMLTextAreaElement>(".chat-input-textarea");
        if (ta) ta.style.height = "auto";
    };

    const editingMessage = editingMessageId ? messages.find(m => m.id === editingMessageId) : null;
    const editingSystemInstruction = editingMessage ? isSystemInstructionMessage(editingMessage) : false;

    const dialogs = (
        <>
            {editingMessageId && (
                <div className="chat-html-overlay" onClick={() => { setEditingMessageId(null); setEditingContent(""); }}>
                    <div
                        className="g-card w-[min(84vw,420px)] max-h-[78vh] p-4 flex flex-col gap-3"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-col gap-1">
                                <span className="menu-label">{editingSystemInstruction ? "编辑系统指令" : "编辑消息"}</span>
                                <span className="menu-desc !mt-0">{editingSystemInstruction ? "保存后会按当前位置更新后续上下文" : "保存后会同步更新聊天记录和后续上下文"}</span>
                            </div>
                            <button
                                onClick={() => { setEditingMessageId(null); setEditingContent(""); }}
                                className="ui-bare-btn text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                            >✕</button>
                        </div>
                        <textarea
                            autoFocus
                            value={editingContent}
                            onChange={(e) => setEditingContent(e.target.value)}
                            className="w-full min-h-[180px] max-h-[52vh] resize-none rounded-2xl border border-[var(--c-border)] bg-[var(--c-input)] px-4 py-3 ts-14 text-[var(--c-text)] outline-none"
                        />
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => { setEditingMessageId(null); setEditingContent(""); }}
                                className="ui-btn ui-btn-outline"
                                type="button"
                            >取消</button>
                            <button
                                onClick={handleEditMessageSave}
                                disabled={!editingContent.trim()}
                                className="ui-btn ui-btn-primary"
                                type="button"
                            >保存</button>
                        </div>
                    </div>
                </div>
            )}

        </>
    );
    return { editingMessageId, handleEditMessageStart, dialogs };
}
