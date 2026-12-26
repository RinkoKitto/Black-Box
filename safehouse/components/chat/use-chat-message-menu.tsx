"use client";

import { useEffect, useRef, useState } from "react";
import { ChatSession, ChatMessage, isSystemInstructionMessage } from "@/lib/chat-storage";
import { createPortal } from "react-dom";

import { Character } from "@/lib/character-types";

import { translateStoredMessage } from "@/lib/chat-auto-translate";
import { splitBilingualText } from "@/lib/bilingual-text";
import { copyTextToClipboard } from "@/lib/clipboard";
import { toggleUserFavorite, isMessageFavorited, loadAllReactions, toggleMessageReaction } from "@/features/message-actions/store";
import { MessageActionSheet } from "@/features/message-actions/message-action-sheet";
import type { UserIdentity } from "@/components/settings/user-identity";
import { RenderChatMessage } from "./use-chat-projection";
import { useChatEditor } from "./use-chat-editor";

type ContextMenuAnchor = {
    x: number;
    y: number;
};

export const getStoredActionMessageId = (msg: ChatMessage | RenderChatMessage): string => {
    return "displaySourceId" in msg && msg.displaySourceId ? msg.displaySourceId : msg.id;
};

type MenuOptions = {
    session: ChatSession;
    character: Character | null;
    userIdentity: UserIdentity | null;
    wrapperRef: React.RefObject<HTMLDivElement | null>;
    setActiveMessageId: (id: string | null) => void;
    isMultiSelectMode: boolean;
    startMultiSelectFromMessage: (msg: RenderChatMessage) => void;
    setForwardQueue: (items: { senderLabel: string; content: string }[]) => void;
    showChatToast: (text: string) => void;
    handleDeleteMessage: (id: string) => void;
    editor: Pick<ReturnType<typeof useChatEditor>, "handleEditResponseStart" | "handleEditMessageStart">;
    reactionsMap: Record<string, string[]>;
    setReactionsMap: (value: Record<string, string[]>) => void;
    appendMessages: (message: ChatMessage) => void;
};

export function useChatMessageMenu({
    session, character, userIdentity, wrapperRef, setActiveMessageId, isMultiSelectMode,
    startMultiSelectFromMessage, setForwardQueue, showChatToast, handleDeleteMessage, editor,
    reactionsMap, setReactionsMap, appendMessages,
}: MenuOptions) {
    const { handleEditResponseStart, handleEditMessageStart } = editor;
    const [contextMenuAnchor, setContextMenuAnchor] = useState<ContextMenuAnchor | null>(null);
    const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
    const startPosRef = useRef<{ x: number, y: number } | null>(null);
    const longPressTriggeredRef = useRef(false);

    useEffect(() => () => {
        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
    }, [session.id]);

    const closeContextMenu = () => {
        setActiveMessageId(null);
        setContextMenuAnchor(null);
    };

    const openMessageContextMenu = (msgId: string, anchor: ContextMenuAnchor) => {
        setContextMenuAnchor(anchor);
        setActiveMessageId(msgId);
    };

    const getContextMenuInitialStyle = () => {
        const anchor = contextMenuAnchor;
        if (!anchor) return { left: 0, top: 0 };
        return { left: anchor.x, top: Math.max(8, anchor.y - 90) };
    };

    const positionFloatingContextMenu = (el: HTMLDivElement | null) => {
        if (!el || !contextMenuAnchor) return;
        const margin = 8;
        const gap = 12;
        const anchor = contextMenuAnchor;
        const menuW = el.offsetWidth;
        const menuH = el.offsetHeight;
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        let left = anchor.x - menuW / 2;
        left = Math.max(margin, Math.min(left, viewportW - menuW - margin));
        const placeBelow = anchor.y - menuH - gap < margin;
        let top = placeBelow ? anchor.y + gap : anchor.y - menuH - gap;
        top = Math.max(margin, Math.min(top, viewportH - menuH - margin));
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        el.style.right = "auto";
        el.style.bottom = "auto";
        const tri = el.querySelector("[data-menu-triangle]") as HTMLElement | null;
        if (tri) {
            const triLeft = Math.max(14, Math.min(anchor.x - left, menuW - 14));
            tri.style.left = `${triLeft}px`;
            tri.style.right = "auto";
            tri.style.transform = "translateX(-50%)";
            if (placeBelow) {
                tri.style.top = "-6px";
                tri.style.bottom = "auto";
                tri.style.borderTop = "none";
                tri.style.borderBottom = "6px solid var(--ctx-menu-bg, #2c2c2c)";
            } else {
                tri.style.top = "auto";
                tri.style.bottom = "-6px";
                tri.style.borderBottom = "none";
                tri.style.borderTop = "6px solid var(--ctx-menu-bg, #2c2c2c)";
            }
        }
    };
    const handleMessagePointerDown = (e: React.PointerEvent, msgId: string) => {
        if (isMultiSelectMode) return;
        // Prevent right click from triggering the timer, as it has its own context menu handler
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        // Prevent text selection on long press
        e.preventDefault();
        // preventDefault 会连带取消"点按转移焦点"的默认行为——输入框若仍握着焦点，
        // 后续布局/滚动变化会让 WebView 把键盘重新弹出来（点"中文"弹键盘的根因）。
        // 点按目标不是可编辑元素时，主动把焦点从输入框收走。
        const activeEl = document.activeElement as HTMLElement | null;
        const downTarget = e.target as HTMLElement | null;
        const isEditable = (node: HTMLElement | null) =>
            !!node && (node.tagName === "TEXTAREA" || node.tagName === "INPUT" || node.isContentEditable);
        if (isEditable(activeEl) && !isEditable(downTarget)) activeEl!.blur();

        const anchor = { x: e.clientX, y: e.clientY };
        startPosRef.current = anchor;
        longPressTriggeredRef.current = false;

        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = setTimeout(() => {
            longPressTriggeredRef.current = true;
            openMessageContextMenu(msgId, anchor);
            longPressTimerRef.current = null;
        }, 500); // 500ms long press
    };

    const handleMessagePointerUp = (e: React.PointerEvent) => {
        startPosRef.current = null;
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
        // If a long press just triggered, stop the event from becoming a click
        if (longPressTriggeredRef.current) {
            e.stopPropagation();
            e.preventDefault();
            longPressTriggeredRef.current = false;
        }
    };

    const handleMessagePointerCancel = () => {
        startPosRef.current = null;
        longPressTriggeredRef.current = false;
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    };

    /** Reusable context menu for user/assistant bubbles — 三段式毛玻璃长按面板（6 项 + 可滑动/长按改表情栏） */
    const renderBubbleContextMenu = (m: ChatMessage, options?: { allowMultiSelect?: boolean }) => {
        const storedMessageId = getStoredActionMessageId(m);
        const charLabel = session.isGroup ? (m.senderName || "群成员") : (session.alias || character?.name || "对方");
        const senderLabel = m.role === "user" ? (userIdentity?.name || "我") : charLabel;
        const previewText = m.content?.trim() || m.mediaData?.label || "[媒体消息]";
        const activeReactions = reactionsMap[storedMessageId] || [];
        const favorited = isMessageFavorited(storedMessageId);

        const sheet = (
            <MessageActionSheet
                previewText={previewText}
                activeReactions={activeReactions}
                isFavorited={favorited}
                onClose={() => setActiveMessageId(null)}
                onToggleReaction={(emoji) => {
                    toggleMessageReaction(storedMessageId, emoji);
                    setReactionsMap(loadAllReactions());
                }}
                onTranslate={m.content && (!m.mediaType || m.mediaType === "quote")
                    && !splitBilingualText(m.content) ? () => {
                        showChatToast("正在翻译…");
                        void translateStoredMessage(session.id, storedMessageId)
                            .then(error => showChatToast(error || "已翻译"))
                            .catch(() => showChatToast("翻译失败，长按消息重试"));
                    } : undefined}
                onCopy={() => {
                    void copyTextToClipboard(m.content || previewText).then(ok => showChatToast(ok ? "已复制" : "复制失败"));
                }}
                onForward={() => {
                    setForwardQueue([{ senderLabel, content: previewText }]);
                }}
                onToggleFavorite={() => {
                    const notice = toggleUserFavorite({
                        messageId: storedMessageId, sessionId: session.id,
                        characterId: session.contactId, characterName: charLabel,
                        senderRole: m.role === "user" ? "user" : "assistant", content: previewText,
                    });
                    if (notice) appendMessages(notice);
                    else if (favorited) showChatToast("已取消收藏");
                }}
                onEdit={() => {
                    if (m.role === "assistant") handleEditResponseStart(m);
                    else handleEditMessageStart(m);
                }}
                onMultiSelect={() => {
                    if (options?.allowMultiSelect !== false) startMultiSelectFromMessage(m);
                }}
                onDelete={() => handleDeleteMessage(storedMessageId)}
            />
        );
        const portalHost = wrapperRef.current?.parentElement || wrapperRef.current;
        return portalHost ? createPortal(sheet, portalHost) : sheet;
    };

    const renderDeleteOnlyContextMenu = (onDelete: () => void, onMultiSelect?: () => void) => {
        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
            >
                {onMultiSelect && (
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            onMultiSelect();
                        }}
                        className="ctx-menu-btn"
                    >多选</button>
                )}
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        onDelete();
                        closeContextMenu();
                    }}
                    className="ctx-menu-btn ctx-menu-btn-danger"
                >删除</button>
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    const renderSystemContextMenu = (msg: ChatMessage) => {
        const storedMessageId = getStoredActionMessageId(msg);
        if (isSystemInstructionMessage(msg)) {
            const instructionMenu = (
                <div
                    onPointerDown={e => e.stopPropagation()}
                    ref={positionFloatingContextMenu}
                    style={getContextMenuInitialStyle()}
                    className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
                >
                    <button
                        onClick={() => {
                            copyTextToClipboard(msg.content);
                            closeContextMenu();
                        }}
                        className="ctx-menu-btn"
                    >复制</button>
                    <button
                        onClick={() => {
                            handleEditMessageStart(msg);
                        }}
                        className="ctx-menu-btn"
                    >编辑</button>
                    <button
                        onClick={() => {
                            handleDeleteMessage(storedMessageId);
                            closeContextMenu();
                        }}
                        className="ctx-menu-btn ctx-menu-btn-danger"
                    >删除</button>
                    <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
                </div>
            );
            return wrapperRef.current ? createPortal(instructionMenu, wrapperRef.current) : instructionMenu;
        }

        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
            >
                <button
                    onClick={() => {
                        const text = msg.mediaType === "memory_write_request"
                            ? (msg.mediaData?.memoryContent || msg.content)
                            : msg.content;
                        copyTextToClipboard(text);
                        closeContextMenu();
                    }}
                    className="ctx-menu-btn"
                >复制</button>
                {(msg.rawResponseText || msg.responseBatchId || msg.editableResponseText) && (
                    <button
                        onClick={() => {
                            handleEditResponseStart(msg);
                        }}
                        className="ctx-menu-btn"
                    >编辑</button>
                )}
                <button
                    onClick={() => {
                        startMultiSelectFromMessage(msg);
                    }}
                    className="ctx-menu-btn"
                >多选</button>
                <button
                    onClick={() => {
                        handleDeleteMessage(storedMessageId);
                        closeContextMenu();
                    }}
                    className="ctx-menu-btn ctx-menu-btn-danger"
                >删除</button>
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    return {
        startPosRef, longPressTriggeredRef, openMessageContextMenu, closeContextMenu,
        handleMessagePointerDown, handleMessagePointerUp, handleMessagePointerCancel,
        renderBubbleContextMenu, renderDeleteOnlyContextMenu, renderSystemContextMenu,
        handleDeleteMessage,
    };
}
