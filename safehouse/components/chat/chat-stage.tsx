"use client";
import { getRegisteredApp } from "@/lib/core/app-registry";

import { useRef, useState } from "react";
import { openApp } from "@/lib/core/app-navigation";
import { ThoughtCard } from "./thought-card";
import { ChatSession, ChatMessage, deleteChatMessage, isSystemInstructionMessage } from "@/lib/chat-storage";
import { MessageBubble, BilingualTextBlock, isStandaloneHtmlPreviewContent } from "./message-bubble";
import { StateValuesPanel } from "./state-values-panel";
import { getStatusRegionConfig } from "@/lib/chat-status-region";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";

import { Character } from "@/lib/character-types";

import { loadAllReactions, toggleMessageReaction } from "@/features/message-actions/store";
import { CallSummaryCard } from "@/features/phone-call/call-summary-card";
import { type RerollSlotState } from "@/features/chat-settings/reroll-versions";
import { splitActionNarration } from "@/features/chat-settings/chat-settings-bridge";
import { loadChatSettings } from "@/features/chat-settings/store";
import type { UserIdentity } from "@/components/settings/user-identity";
import { Check, User, ChevronRight, Clock } from "lucide-react";
import { formatChatUiTime } from "@/lib/chat-time";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";
import { getGroupRole } from "@/lib/group-admin";
import { MemoryWriteRequestCard, SystemInstructionCard } from "./chat-notices";
import { useChatTimeline } from "./use-chat-timeline";
import {
    RenderChatMessage,
    useChatProjection,
    uiRole,
    getChatFlowVisibleContent,
    isHiddenChatFlowMessage,
    isChatVisualMedia,
    reasoningPreviewLine,
    shouldShowTimestamp,
} from "./use-chat-projection";
import { createChatDelivery } from "./chat-delivery";
import { useChatDisplay } from "./use-chat-display";
import { useChatMessageMenu, getStoredActionMessageId } from "./use-chat-message-menu";

const CHAT_MEDIA_BUBBLE_TYPES = new Set([
    "sticker",
    "dice",
    "red_packet",
    "transfer",
    "payment_request",
    "gift",
    "contact_card",
    "image",
    "location",
    "music_share",
    "xiaohongshu_note_share",
    "app_card",
    "media_file",
]);

const STANDALONE_CARD_BUBBLE_STYLE = {
    background: "transparent",
    border: "none",
    boxShadow: "none",
    backdropFilter: "none",
    WebkitBackdropFilter: "none",
    padding: 0,
    overflow: "visible",
} as const;

type StageProps = {
    expandTranslation: boolean;
    session: ChatSession;
    character: Character | null;
    userIdentity: UserIdentity | null;
    display: Pick<ReturnType<typeof useChatDisplay>, "groupCharMap" | "renderDisplayText">;
    projection: ReturnType<typeof useChatProjection>;
    timeline: Pick<ReturnType<typeof useChatTimeline>,
        "syncMessagesFromStorage" | "scrollRef" | "hasMore" | "hasNewer" | "newerSentinelRef" | "loadNewer" | "loadMoreSentinelRef" | "loadMore" | "highlightMessageId" | "removeMessages">;
    menu: ReturnType<typeof useChatMessageMenu>;
    activeMessageId: string | null;
    editingMessageId: string | null;
    isGenerating: boolean;
    showThinkingChain: boolean;
    onlineActionDesc?: boolean;
    showChatAvatars?: boolean;
    effectiveUserAvatar?: string | null;
    statusRegionCfg: ReturnType<typeof getStatusRegionConfig>;
    rerollSlot: RerollSlotState | null;
    handleSwitchRerollVersion: (index: number) => void;
    isMultiSelectMode: boolean;
    selectedMessageIds: Set<string>;
    toggleMultiSelectedMessage: (id: string) => void;
    startMultiSelectFromMessage: (msg: RenderChatMessage) => void;
    reactionsMap: Record<string, string[]>;
    setReactionsMap: (value: Record<string, string[]>) => void;
    setReasoningSheetText: (text: string | null) => void;
    setQuotingMessage: (message: ChatMessage) => void;
    setMediaDetailMsg: (message: ChatMessage) => void;
    showChatToast: (text: string) => void;
    closePanels: () => void;
    onOpenCallNote?: (callHistoryId: string) => void;
    actions: {
        handleApproveMemoryWrite: (message: ChatMessage) => Promise<void>;
        handleIgnoreMemoryWrite: (message: ChatMessage) => void;
        sendRichMessage: ReturnType<typeof createChatDelivery>["sendRichMessage"];
        handleBubbleUpdate: (message: ChatMessage) => void;
        handleMusicCardPlay: (title: string, artist?: string) => Promise<void>;
        handleBubbleActionSelect: (text: string) => void;
        handleMeetingInviteAction: (message: ChatMessage, action: "accept" | "decline") => Promise<void>;
        handleFriendRequestAction: (message: ChatMessage, action: "accept" | "decline") => void;
    };
};

export function ChatStage({
    expandTranslation,
    session, character, userIdentity, display, projection, timeline, menu, actions,
    activeMessageId, editingMessageId, isGenerating, showThinkingChain, onlineActionDesc = false, showChatAvatars = false, effectiveUserAvatar,
    statusRegionCfg, rerollSlot, handleSwitchRerollVersion, isMultiSelectMode, selectedMessageIds,
    toggleMultiSelectedMessage, startMultiSelectFromMessage, reactionsMap, setReactionsMap,
    setReasoningSheetText, setQuotingMessage, setMediaDetailMsg, showChatToast, closePanels, onOpenCallNote,
}: StageProps) {
    const { groupCharMap, renderDisplayText } = display;
    const { scrollRef, hasMore, loadMoreSentinelRef, loadMore, highlightMessageId, removeMessages } = timeline;
    const {
        projectedMessages, voiceCallGroups, prevVisibleByIndex, getMessageDisplayContent, getSelectableStoredMessageId,
    } = projection;
    const {
        startPosRef, longPressTriggeredRef, openMessageContextMenu, closeContextMenu,
        handleMessagePointerDown, handleMessagePointerUp, handleMessagePointerCancel,
        renderBubbleContextMenu, renderDeleteOnlyContextMenu, renderSystemContextMenu, handleDeleteMessage,
    } = menu;
    const {
        handleApproveMemoryWrite, handleIgnoreMemoryWrite, sendRichMessage, handleBubbleUpdate,
        handleMusicCardPlay, handleBubbleActionSelect, handleMeetingInviteAction,
        handleFriendRequestAction,
    } = actions;
    const [expandedMonologueId, setExpandedThinkingId] = useState<string | null>(null);
    const [expandedVoiceCallIds, setExpandedVoiceCallIds] = useState<Set<string>>(new Set());
    const [expandedBlacklistEventIds, setExpandedBlacklistEventIds] = useState<Set<string>>(new Set());
    const swipeReplyRef = useRef<{ msgId: string; startX: number; startY: number; triggered: boolean } | null>(null);
    // Helper: transform stored system message to UI display text
    // Stored (prompt): [XX向YY发起了语音通话] / [我向XX发起了语音通话]
    // UI: XX向群聊发起了视频通话 / 你向XX发起了语音通话 / XX向你发起了语音通话
    const formatSysMsgForUI = (content: string, msg?: ChatMessage): string => {
        let text = content;
        const charN = character?.name || "对方";
        const userN = userIdentity?.name;
        // Call initiation: [我向XX发起了语音/视频通话]
        text = text.replace(/\[我向(.+?)发起了((?:群?(?:语音|视频)通话))\]/, (_, target, callType) => {
            // 单聊：target=用户名 → 角色发起；target=角色名 → 用户发起
            // 群聊：target=群聊，用 role 判断
            if (userN && target === userN) return `${charN}向你发起了${callType}`;
            if (target === "群聊" && msg?.role === "assistant") {
                const sender = msg.senderName || charN;
                return `${sender}向群聊发起了${callType}`;
            }
            return `你向${target}发起了${callType}`;
        });
        // Follow-up AI initiated: [我发起了语音/视频通话]
        text = text.replace(/\[我发起了((?:语音|视频)通话)\]/, `${charN}发起了$1`);
        // Hangup: [我挂断了XX通话] (duration now in mediaData, not content)
        text = text.replace(/\[我挂断了(.+?通话)\](?:\(时长\s*(.+?)\))?/, (_, callType, dur) =>
            dur ? `你挂断了${callType}，时长 ${dur}` : `你挂断了${callType}`
        );
        // Reject: [我拒绝了XX通话]
        text = text.replace(/\[我拒绝了(.+?通话)\]/, `你拒绝了$1`);
        // Cancel: [我取消了XX通话]
        text = text.replace(/\[我取消了(.+?通话)\]/, `你取消了$1`);
        // General user name → "你"
        if (userN) text = text.replace(new RegExp(userN, "g"), "你");
        // Friend add normalization
        text = text.replace(/^.+(?=已添加了)/, "你");
        text = text.replace(/^.+向(.+)发起了好友申请\n.+通过了好友申请$/, "你已添加了$1，现在可以开始聊天了。");
        text = text.replace(/，备注：[\s\S]*$/, "");
        return text;
    };

    // QQ 式头衔徽标：群主/管理员，按当前群身份实时计算（被踢/卸任后旧消息不再显示）
    const renderGroupRoleBadge = (senderCharacterId?: string) => {
        if (!session.isGroup || !senderCharacterId) return null;
        if (!(session.participantIds || []).includes(senderCharacterId)) return null;
        const role = getGroupRole(session, senderCharacterId);
        if (role === "owner") return <span className="chat-role-badge chat-role-badge-owner">群主</span>;
        if (role === "admin") return <span className="chat-role-badge chat-role-badge-admin">管理员</span>;
        return null;
    };

    return (
        <div
            ref={scrollRef}
            className="page-body chat-room-main-pane flex flex-col gap-4 chat-scroll-anchored"
            onScroll={() => {
                if (activeMessageId) closeContextMenu();
            }}
            onPointerDown={() => {
                if (activeMessageId) closeContextMenu();
                closePanels();
            }}
        >
            {hasMore && (
                <button
                    ref={loadMoreSentinelRef}
                    type="button"
                    className="chat-sys-msg chat-load-more-button"
                    onClick={loadMore}
                >
                    <span>查看更多消息</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="18 15 12 9 6 15" />
                    </svg>
                </button>
            )}
            {projectedMessages.map((msg, idx) => {
                // ── Voice call group: collapsed widget ──
                const vcGroup = voiceCallGroups.byStart.get(idx);
                if (vcGroup) {
                    const isExpanded = expandedVoiceCallIds.has(vcGroup.startId);
                    const groupMessages = projectedMessages.slice(vcGroup.startIdx, vcGroup.endIdx + 1);
                    const chatCount = groupMessages.filter(m => uiRole(m) !== "system").length;
                    return (
                        <div key={`vc-${vcGroup.startId}`} className="flex flex-col gap-2">
                            <div
                                onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, `vc-${vcGroup.startId}`); }}
                                onPointerUp={(e) => handleMessagePointerUp(e)}
                                onPointerCancel={handleMessagePointerCancel}
                                onPointerLeave={handleMessagePointerCancel}
                                onPointerMove={(e) => {
                                    if (startPosRef.current) {
                                        const dx = Math.abs(e.clientX - startPosRef.current.x);
                                        const dy = Math.abs(e.clientY - startPosRef.current.y);
                                        if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                    }
                                }}
                                onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(`vc-${vcGroup.startId}`, { x: e.clientX, y: e.clientY }); }}
                                onClick={() => {
                                    if (activeMessageId === `vc-${vcGroup.startId}`) return;
                                    setExpandedVoiceCallIds(prev => {
                                        const next = new Set(prev);
                                        if (next.has(vcGroup.startId)) next.delete(vcGroup.startId);
                                        else next.add(vcGroup.startId);
                                        return next;
                                    });
                                }}
                                className="chat-sys-msg flex items-center justify-center gap-[6px] py-[6px] px-[14px] mx-auto rounded-2xl cursor-pointer relative"
                                {...(activeMessageId === `vc-${vcGroup.startId}` ? { "data-active": "" } : {})}
                            >
                                {vcGroup.callType === "video" ? (
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                                    </svg>
                                ) : (
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
                                    </svg>
                                )}
                                <span>{vcGroup.callType === "video" ? "视频通话" : "语音通话"}{vcGroup.duration ? ` ${vcGroup.duration}` : ""}{chatCount > 0 ? ` · ${chatCount}条消息` : ""}</span>
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                                    className="ui-chevron-down-flip" {...(isExpanded ? { "data-open": "" } : {})}>
                                    <polyline points="6 9 12 15 18 9" />
                                </svg>
                                {activeMessageId === `vc-${vcGroup.startId}` && renderDeleteOnlyContextMenu(() => {
                                    const groupMsgIds = groupMessages.map(m => m.id);
                                    groupMsgIds.forEach(id => deleteChatMessage(id));
                                    removeMessages(groupMsgIds);
                                })}
                            </div>
                            {isExpanded && (
                                <div className="chat-vc-group-border">
                                    {groupMessages.map((gMsg) => (
                                        uiRole(gMsg) === "system" ? (
                                            <div key={gMsg.id} className="flex justify-center">
                                                <div
                                                    onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, gMsg.id); }}
                                                    onPointerUp={(e) => handleMessagePointerUp(e)}
                                                    onPointerCancel={handleMessagePointerCancel}
                                                    onPointerLeave={handleMessagePointerCancel}
                                                    onPointerMove={(e) => {
                                                        if (startPosRef.current) {
                                                            const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                            const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                            if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                        }
                                                    }}
                                                    onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(gMsg.id, { x: e.clientX, y: e.clientY }); }}
                                                    className="chat-sys-msg relative cursor-pointer"
                                                    {...(activeMessageId === gMsg.id ? { "data-active": "" } : {})}
                                                >
                                                    {formatSysMsgForUI(gMsg.content, gMsg)}
                                                    {activeMessageId === gMsg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(gMsg)))}
                                                </div>
                                            </div>
                                        ) : (
                                            <div key={gMsg.id} className={`flex ${gMsg.role === "user" ? "justify-end" : "justify-start"}`}>
                                                <div className="flex flex-col min-w-0 max-w-[75%]">
                                                    {session.isGroup && gMsg.role !== "user" && (
                                                        <span className="chat-group-sender-name">{gMsg.senderName || ""}{renderGroupRoleBadge(gMsg.senderCharacterId)}</span>
                                                    )}
                                                    <div
                                                        onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, gMsg.id); }}
                                                        onPointerUp={(e) => handleMessagePointerUp(e)}
                                                        onPointerCancel={handleMessagePointerCancel}
                                                        onPointerLeave={handleMessagePointerCancel}
                                                        onPointerMove={(e) => {
                                                            if (startPosRef.current) {
                                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                                if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                            }
                                                        }}
                                                        onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(gMsg.id, { x: e.clientX, y: e.clientY }); }}
                                                        className={`chat-bubble-role-${gMsg.role} py-2 px-3 rounded-md break-words relative cursor-pointer`}
                                                        {...(activeMessageId === gMsg.id ? { "data-active": "" } : {})}
                                                    >
                                                        <BilingualTextBlock
                                                            text={gMsg.displayProjected ? gMsg.content : renderDisplayText(gMsg.content, gMsg.role === "user" ? 1 : 2, false)}
                                                            mode="markdown"
                                                            defaultExpanded={expandTranslation}
                                                        />
                                                        {activeMessageId === gMsg.id && renderBubbleContextMenu(gMsg, { allowMultiSelect: false })}
                                                    </div>
                                                </div>
                                            </div>
                                        )
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                }

                // Skip messages that belong to a voice call group (rendered above)
                if (voiceCallGroups.memberSet.has(idx)) return null;

                const renderMsg = msg;
                const isSystemInstruction = isSystemInstructionMessage(renderMsg);
                const bubbleDisplayContent = getMessageDisplayContent(renderMsg);
                const prevVisibleMsg = prevVisibleByIndex[idx];
                const showTime = shouldShowTimestamp(msg.createdAt, prevVisibleMsg?.createdAt ?? null);
                const isConsecutive = prevVisibleMsg && !showTime && uiRole(prevVisibleMsg) === uiRole(msg) && uiRole(msg) !== "system"
                    && (!session.isGroup || prevVisibleMsg.senderCharacterId === msg.senderCharacterId);
                // 仅同一发送者连续气泡的最后一条显示 iMessage 小尾巴
                let nextVisibleMsg: RenderChatMessage | null = null;
                for (let j = idx + 1; j < projectedMessages.length; j += 1) {
                    const cand = projectedMessages[j];
                    if (voiceCallGroups.memberSet.has(j)) continue;
                    const candDisplay = getMessageDisplayContent(cand);
                    if (isHiddenChatFlowMessage(cand, candDisplay)) continue;
                    nextVisibleMsg = cand;
                    break;
                }
                const isLastInSenderRun = !nextVisibleMsg
                    || uiRole(nextVisibleMsg) !== uiRole(msg)
                    || uiRole(nextVisibleMsg) === "system"
                    || shouldShowTimestamp(nextVisibleMsg.createdAt, msg.createdAt)
                    || (session.isGroup && nextVisibleMsg.senderCharacterId !== msg.senderCharacterId);
                // Hide bubbles with no visible content (empty text, stripped music tags, etc.)
                const visibleContent = getChatFlowVisibleContent(renderMsg, bubbleDisplayContent);
                const isVisualMedia = isChatVisualMedia(renderMsg);
                const hiddenEmpty = isHiddenChatFlowMessage(renderMsg, bubbleDisplayContent);
                const hasFoldedPanel = !!(renderMsg.statusPanel || renderMsg.innerMonologue);
                // 内心卡片只展示本轮实际输出的状态值；旧数据没有 freshStateValues 时回退到合并快照
                const cardStateValues = msg.freshStateValues ?? msg.stateValues;
                const isSilentThought = !visibleContent && !renderMsg.mediaType && hasFoldedPanel && msg.role !== "user";
                const isStandaloneHtmlPreview = !renderMsg.mediaType && isStandaloneHtmlPreviewContent(bubbleDisplayContent);
                const isMediaBubble = (renderMsg.mediaType && CHAT_MEDIA_BUBBLE_TYPES.has(renderMsg.mediaType)) || isStandaloneHtmlPreview;
                // Empty bubble: no visible content AND no visual media AND no folded panel.
                const isEmptyBubble = !isVisualMedia && !visibleContent && uiRole(msg) !== "system" && !hasFoldedPanel;
                const selectableStoredId = getSelectableStoredMessageId(msg);
                const isMultiSelectable = isMultiSelectMode && !!selectableStoredId && !hiddenEmpty;
                const isMultiSelected = !!selectableStoredId && selectedMessageIds.has(selectableStoredId);
                const blacklistEvent = msg.mediaData?.blacklistEvent;
                const isBlacklistEventExpanded = Boolean(blacklistEvent && expandedBlacklistEventIds.has(msg.id));
                const multiSelectWrapperProps = isMultiSelectable ? {
                    onClickCapture: (e: React.MouseEvent) => {
                        e.preventDefault();
                        e.stopPropagation();
                        toggleMultiSelectedMessage(selectableStoredId!);
                    },
                    "data-multi-select": "",
                    ...(isMultiSelected ? { "data-selected": "" } : {}),
                } : {};

                const msgStoredId = getStoredActionMessageId(msg);
                return (
                    <div key={msg.id} className="chat-msg-item flex flex-col gap-4" {...(hiddenEmpty ? { style: { display: "none" } } : {})} {...(isEmptyBubble && renderMsg.reasoningText && !showTime ? { "data-reasoning-only": "" } : {})}>
                        {showTime && (
                            <div className="flex justify-center w-full">
                                <span className="chat-sys-msg py-[2px] px-2 rounded select-none">
                                    {formatChatUiTime(msg.createdAt)}
                                </span>
                            </div>
                        )}
                        {/* 思维链触发条（纯原生 reasoningText，受「显示思维链」开关控制） */}
                        {showThinkingChain && renderMsg.reasoningText && msg.role !== "user" && uiRole(msg) !== "system" && (
                            <div className="chat-msg-wrapper" data-role={uiRole(msg)} data-reasoning-row="" style={{ marginBottom: -8 }}>
                                <div className="chat-msg-avatar shrink-0" style={{ width: "var(--chat-avatar-size, 38px)", height: 1 }} aria-hidden="true" />
                                <button
                                    type="button"
                                    className="chat-reasoning-trigger"
                                    onClick={(e) => { e.stopPropagation(); setReasoningSheetText(renderMsg.reasoningText || null); }}
                                    aria-label="查看思考过程"
                                >
                                    <Clock size={13} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                    <span className="chat-reasoning-trigger-text">{reasoningPreviewLine(renderMsg.reasoningText)}</span>
                                    <ChevronRight size={14} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                </button>
                            </div>
                        )}
                        <div
                            id={`message-${msg.id}`}
                            className="chat-msg-wrapper"
                            data-role={uiRole(msg)}
                            {...(isEmptyBubble && renderMsg.reasoningText ? { "data-reasoning-empty": "" } : {})}
                            {...(isConsecutive ? { "data-consecutive": "" } : {})}
                            {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                            {...(highlightMessageId === msg.id ? { "data-highlight": "" } : {})}
                            {...multiSelectWrapperProps}
                        >
                            {isMultiSelectable && (
                                <span className="chat-multi-select-check" aria-hidden="true">
                                    {isMultiSelected && <Check size={14} strokeWidth={2.5} />}
                                </span>
                            )}
                            {uiRole(msg) === "system" ? (
                                <div
                                    onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, msg.id); }}
                                    onPointerUp={(e) => {
                                        const wasLongPress = longPressTriggeredRef.current;
                                        handleMessagePointerUp(e);
                                        if (blacklistEvent && !wasLongPress) {
                                            setExpandedBlacklistEventIds(prev => {
                                                const next = new Set(prev);
                                                if (next.has(msg.id)) next.delete(msg.id);
                                                else next.add(msg.id);
                                                return next;
                                            });
                                        }
                                    }}
                                    onPointerCancel={handleMessagePointerCancel}
                                    onPointerLeave={handleMessagePointerCancel}
                                    onPointerMove={(e) => {
                                        if (startPosRef.current) {
                                            const dx = Math.abs(e.clientX - startPosRef.current.x);
                                            const dy = Math.abs(e.clientY - startPosRef.current.y);
                                            if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                        }
                                    }}
                                    onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}
                                    className={msg.callHistoryId
                                        ? "relative cursor-pointer"
                                        : isSystemInstruction
                                            ? "chat-system-instruction-card relative cursor-pointer"
                                            : `chat-sys-msg break-all max-w-[90%] relative cursor-pointer${blacklistEvent ? " chat-blacklist-event" : ""}${
                                                // 骰子旁白：等骰子落定再淡入，避免剧透点数
                                                msg.content.startsWith("🎲 掷出了") && Date.now() - new Date(msg.createdAt).getTime() < 6000
                                                    ? " dice-aside-reveal"
                                                    : ""
                                            }`}
                                    {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                >
                                    {msg.callHistoryId ? (
                                        <CallSummaryCard
                                            callHistoryId={msg.callHistoryId}
                                            fallbackText={msg.content}
                                            createdAt={msg.createdAt}
                                            onOpen={onOpenCallNote}
                                        />
                                    ) : isSystemInstruction ? (
                                        <SystemInstructionCard content={msg.content} />
                                    ) : msg.mediaType === "memory_write_request" ? (
                                        <MemoryWriteRequestCard
                                            msg={msg}
                                            onApprove={handleApproveMemoryWrite}
                                            onIgnore={handleIgnoreMemoryWrite}
                                        />
                                    ) : blacklistEvent ? (
                                        <div className="chat-blacklist-event-content">
                                            <span className="chat-blacklist-event-summary">
                                                {blacklistEvent === "block"
                                                    ? `${msg.mediaData?.blacklistCharacterName || character?.name || "对方"}被你拉黑了`
                                                    : `你解除了对${msg.mediaData?.blacklistCharacterName || character?.name || "对方"}的拉黑`}
                                            </span>
                                            {isBlacklistEventExpanded && (
                                                <span className="chat-blacklist-event-detail">
                                                    <span>时间：{formatChatUiTime(msg.createdAt)}</span>
                                                    <span>{blacklistEvent === "block"
                                                        ? `${msg.mediaData?.blacklistUserName || userIdentity?.name || "用户"}把${msg.mediaData?.blacklistCharacterName || character?.name || "对方"}私聊拉黑了，${msg.mediaData?.blacklistCharacterName || character?.name || "对方"}发出的消息会被拒收`
                                                        : `${msg.mediaData?.blacklistUserName || userIdentity?.name || "用户"}解除了对${msg.mediaData?.blacklistCharacterName || character?.name || "对方"}的私聊拉黑，${msg.mediaData?.blacklistCharacterName || character?.name || "对方"}发出的消息恢复正常接收`}</span>
                                                </span>
                                            )}
                                        </div>
                                    ) : (
                                        <>
                                            {msg.mediaType === "poke"
                                                ? (() => {
                                                    const remarkName = !session.isGroup && session.contactId
                                                        ? (loadChatSettings(session.contactId).charNickname.trim() || character?.name || "对方")
                                                        : (msg.senderName || (msg.senderCharacterId ? groupCharMap.get(msg.senderCharacterId)?.name : undefined) || character?.name || "对方");
                                                    if (msg.mediaData?.pokeAction) {
                                                        const actor = msg.role === "user" ? "我" : remarkName;
                                                        return `${actor}${msg.mediaData.pokeAction}`;
                                                    }
                                                    if (msg.role === "user" && msg.content.trim()) {
                                                        return msg.content.trim();
                                                    }
                                                    const sender = msg.mediaData?.pokeSender || (msg.role === "user" ? "我" : remarkName);
                                                    const target = msg.mediaData?.pokeTarget || (msg.role === "user" ? remarkName : "你");
                                                    const displaySender = (sender === userIdentity?.name || sender === "你") ? "我" : (msg.role === "assistant" && !session.isGroup ? remarkName : sender);
                                                    const displayTarget = (target === userIdentity?.name || target === "我") ? "你" : (msg.role === "user" && !session.isGroup ? remarkName : target);
                                                    return `${displaySender}拍了拍 ${displayTarget}`;
                                                })()
                                                : formatSysMsgForUI(msg.content, msg)}
                                        </>
                                    )}
                                    {activeMessageId === msg.id && renderSystemContextMenu(msg)}
                                </div>
                            ) : msg.isRetracted ? (
                                <div
                                    onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, msg.id); }}
                                    onPointerUp={(e) => handleMessagePointerUp(e)}
                                    onPointerCancel={handleMessagePointerCancel}
                                    onPointerLeave={handleMessagePointerCancel}
                                    onPointerMove={(e) => {
                                        if (startPosRef.current) {
                                            const dx = Math.abs(e.clientX - startPosRef.current.x);
                                            const dy = Math.abs(e.clientY - startPosRef.current.y);
                                            if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                        }
                                    }}
                                    onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}
                                    className="chat-sys-msg mx-auto relative cursor-pointer"
                                    {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                >
                                    {msg.role === "user" ? "你" : (character?.name || "对方")}撤回了一条消息
                                    {activeMessageId === msg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(msg)), () => startMultiSelectFromMessage(msg))}
                                </div>
                            ) : (
                                <>
                                    {msg.role !== "user" && !isEmptyBubble && (
                                        isSilentThought ? (
                                            /* Silent + inner monologue: no avatar, just heart */
                                            <div
                                                onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, msg.id); }}
                                                onPointerUp={(e) => handleMessagePointerUp(e)}
                                                onPointerCancel={handleMessagePointerCancel}
                                                onPointerLeave={handleMessagePointerCancel}
                                                onPointerMove={(e) => {
                                                    if (startPosRef.current) {
                                                        const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                        const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                        if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                    }
                                                }}
                                                onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}
                                                onClick={(e) => {
                                                    if (activeMessageId === msg.id) return;
                                                    e.stopPropagation();
                                                    setExpandedThinkingId(prev => prev === msg.id ? null : msg.id);
                                                }}
                                                className="chat-monologue-heart flex items-center justify-center shrink-0 w-[40px] h-[24px] relative cursor-pointer"
                                                title={session.isGroup ? `${msg.senderName || "群成员"}的折叠状态` : "查看折叠状态"}
                                                aria-label={session.isGroup ? `${msg.senderName || "群成员"}的折叠状态` : "查看折叠状态"}
                                                {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                            >
                                                <span className="chat-monologue-heart ts-18 leading-none inline-block" {...(expandedMonologueId === msg.id ? { "data-active": "" } : {})}><svg viewBox="0 0 16 16" width="18" height="18" style={{display:"block"}}><path d="M8 14s-6-4-6-8c0-2.5 1.5-4 3.5-4 1 0 2 .5 2.5 1.5C8.5 2.5 9.5 2 10.5 2 12.5 2 14 3.5 14 6c0 4-6 8-6 8z" fill="currentColor"/></svg></span>
                                                {activeMessageId === msg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(msg)), () => startMultiSelectFromMessage(msg))}
                                            </div>
                                        ) : !session.isGroup && showChatAvatars && !isLastInSenderRun ? (
                                            <div className="chat-msg-avatar shrink-0" style={{ width: "var(--chat-avatar-size, 38px)", height: 1 }} aria-hidden="true" />
                                        ) : (
                                            <div className="chat-msg-avatar flex flex-col items-center gap-1 shrink-0">
                                                {(() => {
                                                    const senderChar = session.isGroup && msg.senderCharacterId
                                                        ? groupCharMap.get(msg.senderCharacterId) || character
                                                        : character;
                                                    return (
                                                        <>
                                                <div onDoubleClick={() => {
                                                    const targetChar = session.isGroup && msg.senderCharacterId
                                                        ? groupCharMap.get(msg.senderCharacterId) || character
                                                        : character;
                                                    if (targetChar) sendRichMessage("poke", { pokeTarget: targetChar.name });
                                                }} className="rounded-full bg-[var(--c-input)] overflow-hidden cursor-pointer" style={{ width: "var(--chat-avatar-size, 38px)", height: "var(--chat-avatar-size, 38px)" }}>
                                                    {senderChar?.avatar ? (
                                                        <img decoding="async" src={senderChar.avatar} className="w-full h-full object-cover" alt="" />
                                                    ) : (
                                                        <ChatFallbackAvatar name={senderChar?.name || msg.senderName || character?.name} />
                                                    )}
                                                </div>
                                                        </>
                                                    );
                                                })()}
                                            </div>
                                        )
                                    )}
                                    {!isSilentThought && !isEmptyBubble && (() => {
                                        const canSplitAction = !isMediaBubble && !isStandaloneHtmlPreview && (!renderMsg.mediaType || renderMsg.mediaType === "quote");
                                        const rawBubbleText = msg.displayProjected ? renderMsg.content : (bubbleDisplayContent ?? renderMsg.content);
                                        const parsedAction = canSplitAction
                                            ? splitActionNarration(rawBubbleText || "", onlineActionDesc)
                                            : { actionsBefore: [], body: rawBubbleText || "", actionsAfter: [] };
                                        const hasActionStrips = parsedAction.actionsBefore.length > 0 || parsedAction.actionsAfter.length > 0;
                                        const finalMsgForBubble = hasActionStrips ? { ...renderMsg, content: parsedAction.body } : renderMsg;
                                        const finalDisplayText = hasActionStrips ? parsedAction.body : (msg.displayProjected ? undefined : bubbleDisplayContent);
                                        const showMainBubble = !hasActionStrips || Boolean(parsedAction.body) || Boolean(renderMsg.mediaType);

                                        return (
                                    <div
                                        className={`chat-msg-content-wrap relative flex flex-col min-w-0 max-w-[70%] ${msg.role === "user" ? "items-end" : "items-start"} ${isStandaloneHtmlPreview ? "chat-msg-content-wrap-html" : ""}`}
                                        data-role={msg.role}
                                        {...(isStandaloneHtmlPreview ? { "data-html": "true" } : {})}
                                        {...((reactionsMap[msgStoredId]?.length || 0) > 0 ? { "data-has-reactions": "" } : {})}
                                    >
                                        {session.isGroup && msg.role !== "user" && (
                                            <span className="chat-group-sender-name">{msg.senderName || ""}{renderGroupRoleBadge(msg.senderCharacterId)}</span>
                                        )}
                                        {parsedAction.actionsBefore.map((act, idx) => (
                                            <div key={`ab_${idx}`} className="im-action-strip is-before">
                                                {act}
                                            </div>
                                        ))}
                                        {showMainBubble && <div
                                        {...(editingMessageId !== msg.id ? {
                                            onPointerDown: (e: React.PointerEvent) => {
                                                e.stopPropagation();
                                                handleMessagePointerDown(e, msg.id);
                                                swipeReplyRef.current = { msgId: msg.id, startX: e.clientX, startY: e.clientY, triggered: false };
                                            },
                                            onPointerUp: (e: React.PointerEvent) => {
                                                swipeReplyRef.current = null;
                                                handleMessagePointerUp(e);
                                            },
                                            onPointerCancel: () => {
                                                swipeReplyRef.current = null;
                                                handleMessagePointerCancel();
                                            },
                                            onPointerLeave: () => {
                                                swipeReplyRef.current = null;
                                                handleMessagePointerCancel();
                                            },
                                            onPointerMove: (e: React.PointerEvent) => {
                                                const sw = swipeReplyRef.current;
                                                if (sw && sw.msgId === msg.id && !sw.triggered) {
                                                    const dx = e.clientX - sw.startX;
                                                    const dy = e.clientY - sw.startY;
                                                    if (dx > 45 && dx > Math.abs(dy) * 1.4) {
                                                        sw.triggered = true;
                                                        handleMessagePointerCancel();
                                                        setQuotingMessage(msg);
                                                        showChatToast("已引用，输入内容回复");
                                                        return;
                                                    }
                                                }
                                                if (startPosRef.current) {
                                                    const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                    const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                    if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                }
                                            },
                                            onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); },
                                        } : {})}
                                        className={`chat-bubble-role-${msg.role} ${isMediaBubble ? "chat-bubble-media" : ""} ${isStandaloneHtmlPreview ? "chat-bubble-html-preview" : ""} ${renderMsg.mediaType === "music_share" ? "chat-bubble-music-share" : ""} ${renderMsg.mediaType === "gift" || renderMsg.mediaType === "image" || isStandaloneHtmlPreview ? "rounded-none" : "rounded-md"} break-words relative cursor-pointer select-none`}
                                        style={isStandaloneHtmlPreview ? STANDALONE_CARD_BUBBLE_STYLE : undefined}
                                        data-ui={msg.role === "user" ? "bubble-user" : "bubble-bot"}
                                        data-msg-id={msg.id}
                                        {...(isLastInSenderRun && !isMediaBubble && !isStandaloneHtmlPreview ? { "data-tail": "1" } : {})}
                                        {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                        >
                                        {/* Message Actions Popup */}
                                        {activeMessageId === msg.id && renderBubbleContextMenu(msg)}

                                        <MessageBubble
                                            msg={finalMsgForBubble}
                                            displayContent={finalDisplayText}
                                            charName={character?.name}
                                            userName={userIdentity?.name || "你"}
                                            onShowDetail={setMediaDetailMsg}
                                            characterId={msg.senderCharacterId || session.contactId}
                                            onUpdate={handleBubbleUpdate}
                                            onMusicPlay={handleMusicCardPlay}
                                            onActionSelect={handleBubbleActionSelect}
                                            onMeetingInviteAction={handleMeetingInviteAction}
                                            onFriendRequestAction={handleFriendRequestAction}
                                            defaultTranslationExpanded={expandTranslation}
                                        />
                                    </div>}
                                        {msg.meetingRecord && getRegisteredApp("feature:meet") && <button type="button" className="block mt-2 text-xs underline" onClick={e=>{e.stopPropagation();void openApp("feature:meet",{story:msg.meetingRecord})}}>查看线下全文 →</button>}
                                        {parsedAction.actionsAfter.map((act, idx) => (
                                            <div key={`aa_${idx}`} className="im-action-strip is-after">
                                                {act}
                                            </div>
                                        ))}
                                        {(reactionsMap[msgStoredId]?.length || 0) > 0 && (
                                            <div className="im-reaction-row" onPointerDown={(e) => e.stopPropagation()}>
                                                {reactionsMap[msgStoredId].map((emoji) => (
                                                    <button
                                                        key={emoji}
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            toggleMessageReaction(msgStoredId, emoji);
                                                            setReactionsMap(loadAllReactions());
                                                        }}
                                                        className="im-reaction-chip"
                                                        title="点击取消贴表情"
                                                    >
                                                        {emoji}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                        );
                                    })()}
                                    {msg.role !== "user" && !isSilentThought && !isEmptyBubble && hasFoldedPanel && (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); setExpandedThinkingId(prev => prev === msg.id ? null : msg.id); }}
                                            className="chat-monologue-heart bg-none border-none cursor-pointer p-1 ts-14 leading-none self-end shrink-0 -ml-2"
                                            {...(expandedMonologueId === msg.id ? { "data-active": "" } : {})}
                                            title="查看折叠状态"
                                            aria-label="查看折叠状态"
                                        >
                                            <svg viewBox="0 0 16 16" width="14" height="14" style={{display:"block"}}>
                                                <path d="M8 14s-6-4-6-8c0-2.5 1.5-4 3.5-4 1 0 2 .5 2.5 1.5C8.5 2.5 9.5 2 10.5 2 12.5 2 14 3.5 14 6c0 4-6 8-6 8z" fill="currentColor"/>
                                            </svg>
                                        </button>
                                    )}
                                    {/* 仿真拉黑：角色消息被用户拒收的仿微信红色感叹号（角色气泡右侧） */}
                                    {msg.role === "assistant" && !isSilentThought && !isEmptyBubble && msg.status === "rejected" && (
                                        <span
                                            className="chat-msg-rejected-mark"
                                            role="img"
                                            aria-label="消息已发出，但被对方拒收了"
                                            title="消息已发出，但被对方拒收了"
                                        >
                                            <svg viewBox="0 0 20 20" width="18" height="18" style={{ display: "block" }}>
                                                <circle cx="10" cy="10" r="9" fill="#fa5151" />
                                                <rect x="9" y="4.6" width="2" height="7.4" rx="1" fill="#fff" />
                                                <circle cx="10" cy="14.9" r="1.15" fill="#fff" />
                                            </svg>
                                        </span>
                                    )}
                                    {msg.role === "user" && !isEmptyBubble && (
                                        !session.isGroup && showChatAvatars && !isLastInSenderRun ? (
                                            <div className="chat-msg-avatar shrink-0" style={{ width: "var(--chat-avatar-size, 38px)", height: 1 }} aria-hidden="true" />
                                        ) : (
                                            <div className="chat-msg-avatar rounded-full bg-[var(--c-page-body-bg)] shrink-0 flex items-center justify-center overflow-hidden" style={{ width: "var(--chat-avatar-size, 38px)", height: "var(--chat-avatar-size, 38px)" }}>
                                                {effectiveUserAvatar ? (
                                                    <img decoding="async" src={effectiveUserAvatar} alt="Me" className="w-full h-full object-cover rounded-full" />
                                                ) : (
                                                    <ChatFallbackAvatar name={userIdentity?.name || "我"} className="rounded-full" />
                                                )}
                                            </div>
                                        )
                                    )}
                                </>
                            )}
                        </div>
                        {/* 仿真拉黑：拒收提示（仿微信灰字，靠角色一侧） */}
                        {msg.role === "assistant" && msg.status === "rejected" && (
                            <div className="chat-msg-rejected-note">消息已发出，但被对方拒收了</div>
                        )}
                        {/* 状态栏：一律裸渲染，不套便利贴外框（自定义模式下交给用户的渲染代码，
                            否则 [状态栏] 原文直接走 markdown/内联 HTML，让 AI 直出的卡片自己当外框）。
                            状态值跟内心独白走（留在便利贴里）；这轮没有内心独白时便利贴不出现，
                            数值裸放在状态栏上方。 */}
                        {hasFoldedPanel && expandedMonologueId === msg.id
                            && (renderMsg.statusPanel || (!renderMsg.innerMonologue && cardStateValues && cardStateValues.length > 0)) && (
                            <div className="chat-status-bare">
                                {!renderMsg.innerMonologue && cardStateValues && cardStateValues.length > 0 && (
                                    <StateValuesPanel stateValues={cardStateValues} />
                                )}
                                {renderMsg.statusPanel && (
                                    msg.statusRegionMode === "custom" && statusRegionCfg.renderHtml.trim() ? (
                                        <CustomStatusFrame html={statusRegionCfg.renderHtml} raw={renderMsg.statusPanel} />
                                    ) : (
                                        <BilingualTextBlock text={msg.displayProjected ? renderMsg.statusPanel : renderDisplayText(renderMsg.statusPanel, 6, false)} mode="markdown" defaultExpanded={expandTranslation} />
                                    )
                                )}
                            </div>
                        )}
                        {/* Inner monologue card (sticky note / journal style) */}
                        {hasFoldedPanel && expandedMonologueId === msg.id && renderMsg.innerMonologue && (
                            <ThoughtCard key={msg.id} message={renderMsg} sourceId={getStoredActionMessageId(msg)}
                                name={session.isGroup ? (msg.senderName || "群成员") : (character?.name || "TA")}
                                actor={session.isGroup ? msg.senderCharacterId : session.contactId}
                                close={()=>setExpandedThinkingId(null)} sync={timeline.syncMessagesFromStorage} toast={showChatToast}>
                                {cardStateValues && cardStateValues.length > 0 && <StateValuesPanel stateValues={cardStateValues} />}
                                <div className="chat-thought-body">
                                    <BilingualTextBlock text={msg.displayProjected ? renderMsg.innerMonologue : renderDisplayText(renderMsg.innerMonologue, 6, false)} mode="markdown" defaultExpanded={expandTranslation} />
                                </div>
                            </ThoughtCard>
                        )}
                        {!isMultiSelectMode && !isGenerating && rerollSlot && rerollSlot.versions.length > 1 && (() => {
                            const activeVer = rerollSlot.versions[rerollSlot.activeIndex] || [];
                            const targetId = activeVer[activeVer.length - 1]?.id;
                            const isMatch = targetId
                                ? msg.id === targetId
                                : (idx === projectedMessages.length - 1 && msg.role === "assistant");
                            if (!isMatch) return null;
                            return (
                                <div className="flex justify-start pl-1 -mt-2">
                                    <div className="im-reroll-pill im-glass-pill">
                                        <button
                                            type="button"
                                            disabled={rerollSlot.activeIndex <= 0}
                                            onClick={() => handleSwitchRerollVersion(rerollSlot.activeIndex - 1)}
                                            className="im-reroll-nav-btn"
                                            aria-label="上一版"
                                        >
                                            ‹
                                        </button>
                                        <span className="im-reroll-counter">
                                            {rerollSlot.activeIndex + 1} / {rerollSlot.versions.length}
                                        </span>
                                        <button
                                            type="button"
                                            disabled={rerollSlot.activeIndex >= rerollSlot.versions.length - 1}
                                            onClick={() => handleSwitchRerollVersion(rerollSlot.activeIndex + 1)}
                                            className="im-reroll-nav-btn"
                                            aria-label="下一版"
                                        >
                                            ›
                                        </button>
                                    </div>
                                </div>
                            );
                        })()}
                    </div>
                );
            })}
            {timeline.hasNewer && <button ref={timeline.newerSentinelRef} type="button"
                className="chat-sys-msg chat-load-more-button" onClick={timeline.loadNewer}>查看更晚的消息</button>}
            {/* Scroll anchor: browser keeps this in view when content above changes height */}
            <div style={{ overflowAnchor: 'auto', height: 1 }} />
        </div>
    );
}
