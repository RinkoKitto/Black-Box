"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ChatSession,
    ChatMessage,
    CHAT_APP_SETTINGS_UPDATED_EVENT,
    CHAT_REQUEST_REPLY_EVENT,
    loadChatAppSettings,
    loadChatMessages,
    loadChatSessions,
    saveChatSessions,
    pushChatMessage,
    deleteChatMessage,
    deleteChatMessagesFrom,
    deleteChatMessagesByIds,
    updateMessageMediaData,
    resolveChatBackgroundImage,
    resolveChatUserAvatar,
} from "@/lib/chat-storage";
import { MediaDetailModal, prewarmStickerCache } from "./message-bubble";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";
import {
    PhotoInputModal,
    TextPhotoModal,
    VoiceRecordModal,
    RedPacketModal,
    LocationInputModal,
    SystemInstructionModal,
} from "./rich-input-modals";
import { getStatusRegionConfig, isCustomStatusRegionActive, STATUS_REGION_UPDATED_EVENT } from "@/lib/chat-status-region";
import { useChatBottomReserve } from "./use-chat-bottom-reserve";
import { createPortal } from "react-dom";

import { CHARACTERS_UPDATED_EVENT, loadCharacters } from "@/lib/character-storage";
import { Character } from "@/lib/character-types";

import { SafehouseChatSettings } from "@/features/chat-settings/chat-settings-view";
import { loadChatSettings } from "@/features/chat-settings/store";
import { PhoneCallOverlay } from "@/features/phone-call/phone-call-overlay";
import { archiveCall } from "@/features/phone-call/archive";
import { CallHistoryModal } from "@/features/phone-call/call-history-modal";
import type { CallMode } from "@/features/phone-call/types";
import { cleanupDeletedMessageMeta, loadAllReactions } from "@/features/message-actions/store";
import { ForwardModal } from "@/features/message-actions/forward-modal";
import {
    appendNewRerollVersion,
    getRerollSlot,
    savePreviousVersionBeforeReroll,
    selectRerollVersion,
    type RerollSlotState,
} from "@/features/chat-settings/reroll-versions";
import { onAppEvent } from "@/lib/core/event-bus";
import { ConfirmDialog } from "@/components/ui/modal";
import { resolveUserIdentity, USER_IDENTITIES_UPDATED_EVENT } from "@/lib/settings-storage";
import { cancelFollowUp } from "@/lib/follow-up-service";
import { useKeyboardDismissAutoSend } from "@/components/chat/use-keyboard-dismiss-auto-send";
import { PENDING_REPLY_PREFIX } from "@/lib/friend-request-engine";
import type { UserIdentity } from "@/components/settings/user-identity";
import { AlertCircle, Trash2, Forward, X } from "lucide-react";
import { setDebugChatState } from "@/lib/debug-store";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { getMusicControlBridge } from "@/lib/music-control-bridge";
import { findPlayableMatch, getNeteaseLyrics, getNeteaseSongDetail } from "@/lib/music-service";
import { approveMemoryWriteRequest } from "@/lib/tool-executor";
import type { MemoryWriteRequest } from "@/lib/tool-executor";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";
import { hasActiveGenerationLock } from "@/lib/chat-generation-lock";
import { GROUP_SELF_KEY } from "@/lib/group-admin";
import { hasActiveRun } from "./chat-generation-run";
import { RichModalKind, ChatTextInputHandle, ChatTextInputBar } from "./chat-text-input-bar";
import { RetryHintDialog } from "./chat-notices";
import { isTransientMessage } from "./chat-message-window";
import { useChatTimeline } from "./use-chat-timeline";
import { RenderChatMessage, useChatProjection } from "./use-chat-projection";
import { createChatDelivery } from "./chat-delivery";
import { createChatGeneration } from "./chat-generation";
import { ChatRoomHeader } from "./chat-room-header";
import { ChatReasoningSheet } from "./chat-reasoning-sheet";
import { useChatEditor } from "./use-chat-editor";
import { getDeleteTargets } from "./chat-delete-targets";
import { useChatDisplay } from "./use-chat-display";
import { useChatEvents } from "./use-chat-events";
import { useChatMessageMenu, getStoredActionMessageId } from "./use-chat-message-menu";
import { ChatStage } from "./chat-stage";

const CHAT_THEATER_MODE_PREFIX = "chat-theater-mode:";

// ── Rich media reprocessing on mount ──────────────────────────

type ChatRoomProps = {
    session: ChatSession;
    onBack: () => void;
    /** 会话在设置页被删除后回调：由外层卸载本聊天室并回到列表 */
    onDeleted?: () => void;
};

export function ChatRoom({ session, onBack, onDeleted }: ChatRoomProps) {
    const [liveCSS, setLiveCSS] = useState(session.customCSS || "");
    const timeline = useChatTimeline(session.id);
    const {
        messages, displayMessages, scrollRef,
        jumpToStoredMessage, prepareInitialWindow, showInitialWindow,
        syncMessagesFromStorage, appendMessages,
        updateMessage, updateMedia, truncateMessages,
        updateTransientMessage, removeTransientMessage, resetTransientMessages,
    } = timeline;
    const [stickerReady, setStickerReady] = useState(false);
    const [character, setCharacter] = useState<Character | null>(() => {
        const chars = loadCharacters();
        return chars.find(c => c.id === session.contactId) || null;
    });
    const [isGenerating, setIsGenerating] = useState(false);
    const [theaterMode, setTheaterMode] = useState(() => kvGet(CHAT_THEATER_MODE_PREFIX + session.id) === "1");
    const [regexRevision, setRegexRevision] = useState(0);
    // Whether there are unsent user messages waiting for AI generation
    const [pendingGenerate, setPendingGenerate] = useState(false);
    // 生成期间又来了一次回复请求（如拉黑/解除拉黑事件）且被判定为忙碌丢弃：
    // 记一笔，等当前这轮生成收尾后强制补跑一轮，不能靠 pendingGenerate（它只认「最后一条是用户消息」）
    const pendingReplyRequestRef = useRef(false);
    const [chatToast, setChatToast] = useState<string | null>(null);
    const chatToastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    // 自动生图失败：弹一次弹窗提示，关掉即消失（同一轮里多张失败只提示第一条）
    const [imageGenerationFailure, setImageGenerationFailure] = useState<string | null>(null);
    const [showPlusMenu, setShowPlusMenu] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [userIdentity, setUserIdentity] = useState<UserIdentity | null>(null);
    const [enterToSendEnabled, setEnterToSendEnabled] = useState(() => loadChatAppSettings().enterToSendEnabled === true);
    const [chatAppSettingsRevision, setChatAppSettingsRevision] = useState(0);

    // Rich media input modals
    const [richModal, setRichModal] = useState<RichModalKind | null>(null);
    // Media detail modal (red packet / transfer detail view)
    const [mediaDetailMsg, setMediaDetailMsg] = useState<ChatMessage | null>(null);
    // Quote reply
    const [quotingMessage, setQuotingMessage] = useState<ChatMessage | null>(null);
    // Emoji panel
    const [showEmojiPanel, setShowEmojiPanel] = useState(false);
    const [showStickerPanel, setShowStickerPanel] = useState(false);
    const chatTextInputRef = useRef<ChatTextInputHandle | null>(null);

    useEffect(() => {
        const syncEnterToSend = () => {
            setEnterToSendEnabled(loadChatAppSettings().enterToSendEnabled === true);
            setChatAppSettingsRevision(value => value + 1);
        };
        window.addEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnterToSend);
        return () => window.removeEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnterToSend);
    }, []);

    useEffect(() => {
        const syncStatusRegion = () => setChatAppSettingsRevision(value => value + 1);
        window.addEventListener(STATUS_REGION_UPDATED_EVENT, syncStatusRegion);
        return () => window.removeEventListener(STATUS_REGION_UPDATED_EVENT, syncStatusRegion);
    }, []);

    useEffect(() => {
        setTheaterMode(kvGet(CHAT_THEATER_MODE_PREFIX + session.id) === "1");
    }, [session.id]);

    const effectiveBackgroundImage = useMemo(
        () => resolveChatBackgroundImage(session),
        [session.backgroundImage, session.isGroup, chatAppSettingsRevision],
    );
    const effectiveUserAvatar = useMemo(
        () => resolveChatUserAvatar(session, userIdentity?.avatarUrl),
        [session.userAvatarOverride, session.isGroup, userIdentity?.avatarUrl, chatAppSettingsRevision],
    );
    const globalChatCSS = useMemo(
        () => loadChatAppSettings().globalChatCustomCSS || "",
        [chatAppSettingsRevision],
    );
    const [bgImageResolved, setBgImageResolved] = useState<string | null>(null);
    const [bgLoading, setBgLoading] = useState(!!effectiveBackgroundImage);

    const wrapperRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!effectiveBackgroundImage) {
            setBgImageResolved(null);
            setBgLoading(false);
            return;
        }
        if (effectiveBackgroundImage.startsWith("data:") || effectiveBackgroundImage.startsWith("http")) {
            setBgImageResolved(effectiveBackgroundImage);
            setBgLoading(false);
            return;
        }
        // It's an ID — load from IndexedDB
        setBgLoading(true);
        import("@/lib/chat-asset-storage").then(({ getChatImageFromIndexedDB }) => {
            getChatImageFromIndexedDB(effectiveBackgroundImage).then(dataUrl => {
                if (dataUrl) {
                    setBgImageResolved(dataUrl);
                }
                setBgLoading(false);
            });
        });
    }, [effectiveBackgroundImage]);

    // Message Actions state
    const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
    const [retryHintTargetId, setRetryHintTargetId] = useState<string | null>(null);

    const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
    const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
    const [showConfirmMultiDelete, setShowConfirmMultiDelete] = useState(false);

    const [showThinkingChain, setShowThinkingChain] = useState<boolean>(() =>
        !session.isGroup && session.contactId ? loadChatSettings(session.contactId).showThinkingChain : true
    );
    const [rerollSlot, setRerollSlot] = useState<RerollSlotState | null>(() => getRerollSlot(session.id));

    useEffect(() => {
        if (session.isGroup || !session.contactId) return;
        const sync = () => setShowThinkingChain(loadChatSettings(session.contactId).showThinkingChain);
        sync();
        return onAppEvent("chat-settings-updated", (detail) => {
            if (detail.characterId === session.contactId) sync();
        });
    }, [session.isGroup, session.contactId]);
    // 思维链底部弹窗：存当前查看的 reasoning 文本，null = 关闭
    const [reasoningSheetText, setReasoningSheetText] = useState<string | null>(null);

    const [activeCall, setActiveCall] = useState<{ mode: CallMode; incoming?: boolean } | null>(null);
    const [showCallMenu, setShowCallMenu] = useState(false);
    const [showCallHistory, setShowCallHistory] = useState(false);
    const [reactionsMap, setReactionsMap] = useState<Record<string, string[]>>(() => loadAllReactions());
    const [forwardQueue, setForwardQueue] = useState<Array<{ senderLabel: string; content: string }> | null>(null);

    const mountedRef = useRef(true);
    const isGeneratingRef = useRef(false);

    useEffect(() => () => { mountedRef.current = false; }, []);

    useChatBottomReserve(
        wrapperRef,
        scrollRef,
        `${session.id}:${isMultiSelectMode}:${showEmojiPanel}:${showStickerPanel}:${showPlusMenu}:${theaterMode}:${!!quotingMessage}`,
    );

    useChatEvents(session, timeline, isGeneratingRef, setIsGenerating, setLiveCSS);

    const display = useChatDisplay(session, character, userIdentity, regexRevision);
    const { groupCharacters, renderDisplayText, applyEditTextRegex, stripInvalidStickerParts } = display;

    useEffect(() => {
        const refreshRegexes = () => setRegexRevision(value => value + 1);
        window.addEventListener("settings-regexes-updated", refreshRegexes);
        window.addEventListener("settings-bindings-updated", refreshRegexes);
        return () => {
            window.removeEventListener("settings-regexes-updated", refreshRegexes);
            window.removeEventListener("settings-bindings-updated", refreshRegexes);
        };
    }, []);

    useEffect(() => {
        const refreshAvatars = () => {
            const latestCharacter = loadCharacters().find(item => item.id === session.contactId) || null;
            setCharacter(latestCharacter);
            setUserIdentity(resolveUserIdentity(session.contactId, "chat"));
        };
        window.addEventListener(CHARACTERS_UPDATED_EVENT, refreshAvatars);
        window.addEventListener(USER_IDENTITIES_UPDATED_EVENT, refreshAvatars);
        return () => {
            window.removeEventListener(CHARACTERS_UPDATED_EVENT, refreshAvatars);
            window.removeEventListener(USER_IDENTITIES_UPDATED_EVENT, refreshAvatars);
        };
    }, [session.contactId]);

    useEffect(() => {
        setUserIdentity(resolveUserIdentity(session.contactId, "chat"));
        resetTransientMessages();
        setActiveMessageId(null);
        setIsMultiSelectMode(false);
        setSelectedMessageIds(new Set());
        setShowConfirmMultiDelete(false);

        // Prewarm sticker cache for all relevant characters, then load messages
        const msgs = prepareInitialWindow();
        let cancelled = false;
        const charIds = session.isGroup && session.participantIds
            ? session.participantIds
            : [session.contactId];
        Promise.all(charIds.map(id => prewarmStickerCache(id))).then(() => {
            if (cancelled) return;
            setStickerReady(true);
            showInitialWindow(msgs);
        });

        // If a background generation is still in progress, show loading indicator.
        // Old or expired locks are cleared so the room cannot stay frozen forever.
        if (hasActiveGenerationLock(session.id)) {
            isGeneratingRef.current = true;
            setIsGenerating(true);
        } else {
            isGeneratingRef.current = false;
            setIsGenerating(false);
        }

        // Auto-reply logic for newly added friends with a greeting
        const freshSession = loadChatSessions().find(s => s.id === session.id);
        const alreadyReplied = freshSession?.autoReplied;

        if (session.isGroup && !alreadyReplied && msgs.length === 1 && msgs[0].role === "system") {
            // Group chat initial greeting: single API call for all members
            const sessions2 = loadChatSessions();
            const sessIdx2 = sessions2.findIndex(s => s.id === session.id);
            if (sessIdx2 !== -1) {
                sessions2[sessIdx2].autoReplied = true;
                saveChatSessions(sessions2);
            }

            void runManagedGeneration({ history: msgs });
        } else if (!session.isGroup && !alreadyReplied &&
            msgs.length === 2 &&
            msgs[0].role === "system" && msgs[0].content.includes("已添加了") &&
            msgs[1].role === "user") {

            const sessions = loadChatSessions();
            const sessIdx = sessions.findIndex(s => s.id === session.id);
            if (sessIdx !== -1) {
                sessions[sessIdx].autoReplied = true;
                saveChatSessions(sessions);
            }

            void runManagedGeneration({ history: msgs, onDecline: triggerReply });
        }

        // Friend request accepted: trigger AI reply (localStorage flag set by handleAcceptFriendRequest)
        const pendingKey = PENDING_REPLY_PREFIX + session.id;
        if (kvGet(pendingKey)) {
            kvRemove(pendingKey);
            void runManagedGeneration({ history: msgs, onDecline: triggerReply });
        }
        return () => { cancelled = true; };
    }, [session.id]);

    // Sync current session+messages to debug store for DebugPromptPanel
    useEffect(() => {
        setDebugChatState({ session, messages });
        return () => { setDebugChatState(null); };
    }, [session, messages]);

    // ── Toast helper ──
    // useCallback 稳定引用：这些函数会进入传给 memo 子组件的回调链，每帧新建会击穿 memo。
    const clearChatToast = useCallback(() => {
        clearTimeout(chatToastTimer.current);
        setChatToast(null);
    }, []);

    const showChatToast = useCallback((text: string, duration = 2000) => {
        clearTimeout(chatToastTimer.current);
        setChatToast(text);
        if (duration > 0) {
            chatToastTimer.current = setTimeout(() => setChatToast(null), duration);
        }
    }, []);

    const showPersistentChatToast = useCallback((text: string) => {
        clearTimeout(chatToastTimer.current);
        setChatToast(text);
    }, []);

    // 传给 memo(MessageBubble) 的回调必须稳定，否则每条可见气泡每次渲染都重跑
    // markdown/富文本解析。全部 useCallback 化。
    const handleBubbleUpdate = useCallback((updated: ChatMessage) => {
        updateMessage(updated.id, () => updated);
    }, []);

    const handleBubbleSystemMessage = useCallback((text: string) => {
        const sysMsg = pushChatMessage({
            sessionId: session.id,
            role: "system",
            content: text,
        });
        appendMessages(sysMsg);
    }, [session.id]);

    const handleBubbleActionSelect = useCallback((text: string) => {
        chatTextInputRef.current?.appendText(text);
    }, []);

    // ── Music Card Click-to-Play ──
    const handleMusicCardPlay = useCallback(async (title: string, artist?: string) => {
        const musicBridge = getMusicControlBridge();
        if (!musicBridge) { showChatToast("音乐播放器未就绪"); return; }
        showPersistentChatToast("加载音乐中...");
        try {
            const found = await findPlayableMatch(title, artist);
            if (!found) {
                showChatToast("没有找到该音乐哦~");
                return;
            }
            const { result: match, playUrl } = found;
            if (match.source === "local" && match.localTrack) {
                await musicBridge.playTrack(match.localTrack);
            } else if (match.source === "netease" && match.neteaseResult && playUrl) {
                const r = match.neteaseResult;
                const detail = await getNeteaseSongDetail(r.id);
                const lyrics = await getNeteaseLyrics(r.id);
                await musicBridge.playTrack({
                    id: `netease_${r.id}`,
                    title: detail?.name || r.name,
                    artist: detail?.artists || r.artists,
                    duration: r.duration / 1000,
                    coverUrl: detail?.coverUrl,
                    lyrics,
                    liked: false,
                    addedAt: new Date().toISOString(),
                });
            }
            clearChatToast();
        } catch {
            showChatToast("没有找到该音乐哦~");
        }
    }, [clearChatToast, showChatToast, showPersistentChatToast]);

    const handleApproveMemoryWrite = async (msg: ChatMessage) => {
        if (msg.mediaType !== "memory_write_request") return;
        persistHiddenToolResult("确认写入记忆");
        const request: MemoryWriteRequest = {
            capabilityId: "memory_write",
            sessionId: session.id,
            characterId: session.contactId,
            content: msg.mediaData?.memoryContent || msg.content,
            importance: msg.mediaData?.memoryImportance ?? 0.8,
            ...(msg.mediaData?.memoryReason ? { reason: msg.mediaData.memoryReason } : {}),
        };

        const result = await approveMemoryWriteRequest(request);
        if (result.success) {
            updateTransientMessage(msg.id, current => ({
                ...current,
                mediaData: {
                    ...current.mediaData,
                    memoryRequestStatus: "approved",
                },
            }));
        }

        persistToolNotice(result.userNotice || (result.success ? "已写入长期记忆" : (result.error || "记忆写入失败")));
    };

    const handleIgnoreMemoryWrite = (msg: ChatMessage) => {
        if (msg.mediaType !== "memory_write_request") return;
        persistHiddenToolResult("忽略写入记忆");
        updateTransientMessage(msg.id, current => ({
            ...current,
            mediaData: {
                ...current.mediaData,
                memoryRequestStatus: "ignored",
            },
        }));
        persistToolNotice("已忽略本次记忆写入");
    };

    // 自定义状态栏：custom 生效时新消息盖戳，折叠区改走用户渲染代码；旧消息按原生渲染
    const statusRegionCfg = getStatusRegionConfig(session.id, !session.isGroup);
    const customStatusActive = isCustomStatusRegionActive(statusRegionCfg);

    const {
        clearStuckGeneration, runManagedGeneration, triggerReply, triggerAIResponse,
        persistHiddenToolResult, persistToolNotice,
    } = createChatGeneration({
        session, character, groupCharacters, userIdentity, theaterMode, customStatusActive,
        isGeneratingRef, mountedRef, pendingReplyRequestRef, setIsGenerating, setPendingGenerate,
        setActiveCall, showChatToast, stripInvalidStickerParts, setImageGenerationFailure, timeline,
    });

    // 收起键盘（或关掉表情/加号面板）并安静 N 秒后自动触发回复，
    // 等价于替用户点一次「触发回复」。判定全在 hook 内部，配置关掉后与手动模式一致。
    useKeyboardDismissAutoSend(wrapperRef, {
        active: !isMultiSelectMode,
        pending: pendingGenerate,
        generating: isGenerating,
        panelOpen: showEmojiPanel || showStickerPanel || showPlusMenu,
        sessionId: session.id,
        onTrigger: () => { void triggerAIResponse(); },
    });

    useEffect(() => {
        const handleCustomAppReplyRequest = (event: Event) => {
            const detail = (event as CustomEvent<{
                sessionId?: string;
                characterId?: string;
                handled?: boolean;
                busy?: boolean;
            }>).detail;
            const requestSessionId = typeof detail?.sessionId === "string" ? detail.sessionId : "";
            const requestCharacterId = typeof detail?.characterId === "string" ? detail.characterId : "";
            const matches = requestSessionId
                ? requestSessionId === session.id
                : Boolean(requestCharacterId && !session.isGroup && requestCharacterId === session.contactId);
            if (!matches) return;

            if (detail) detail.handled = true;
            syncMessagesFromStorage();
            // 真在生成中：如实告知调用方（避免记成「已生成回应」）。
            // 注意：pendingGenerate 兜底只在「最后一条是用户消息」时才会补触发（见 finally 块），
            // 拉黑/解除拉黑等系统事件触发的回复请求最后一条是 role:"system"，走不到那条兜底——
            // 若这里直接丢弃，角色就会对生成期间发生的拉黑事件浑然不知（旧回复照常送达，
            // 且不会再补一轮「知情反应」）。用 pendingReplyRequestRef 记一笔，本轮结束后强制补跑。
            if (isGeneratingRef.current && hasActiveRun(session.id)) {
                if (detail) detail.busy = true;
                pendingReplyRequestRef.current = true;
                return;
            }
            void triggerAIResponse();
        };

        window.addEventListener(CHAT_REQUEST_REPLY_EVENT, handleCustomAppReplyRequest);
        return () => window.removeEventListener(CHAT_REQUEST_REPLY_EVENT, handleCustomAppReplyRequest);
    }, [session.contactId, session.id, session.isGroup, syncMessagesFromStorage, triggerAIResponse]);

    const delivery = createChatDelivery({
        session, character, userIdentity, isGenerating, quotingMessage, setQuotingMessage,
        setPendingGenerate, appendMessages, showChatToast, triggerAIResponse,
    });
    const { handleSendText, sendRichMessage, sendSystemInstruction } = delivery;

    const handleMeetingInviteAction = async (invite: ChatMessage, action: "accept" | "decline") => {
        if (invite.mediaData?.meetingInviteStatus && invite.mediaData.meetingInviteStatus !== "pending") return;
        const resolvedAt = new Date().toISOString();
        if (action === "decline") {
            const nextMediaData: ChatMessage["mediaData"] = {
                ...invite.mediaData,
                meetingInviteStatus: "declined",
                meetingInviteResolvedAt: resolvedAt,
            };
            updateMessageMediaData(invite.id, nextMediaData);
            updateMedia(invite.id, nextMediaData);
            // 按普通用户消息落库并立即触发回复，让角色真实收到拒绝而不是只改卡片外观。
            handleSendText("不同意", { autoReply: true });
            return;
        }

        const nextMediaData: ChatMessage["mediaData"] = {
            ...invite.mediaData,
            meetingInviteStatus: "accepted",
            meetingInviteResolvedAt: resolvedAt,
        };
        updateMessageMediaData(invite.id, nextMediaData);
        updateMedia(invite.id, nextMediaData);
        showChatToast("已同意线下见面邀请");
    };

    // 好友申请：被拉黑角色发 [好友申请:留言] → 卡片。接受=解除拉黑（与设置面板
    // 手动解除同语义：写系统事件进短期记忆），并补一轮让角色对"放出来了"做反应；
    // 忽略只标记卡片，不写事件——申请留在历史里，角色看得到它没被接受。
    const handleFriendRequestAction = (msg: ChatMessage, action: "accept" | "decline") => {
        if (msg.mediaData?.friendRequestStatus && msg.mediaData.friendRequestStatus !== "pending") return;
        const resolvedAt = new Date().toISOString();
        const nextMediaData: ChatMessage["mediaData"] = {
            ...msg.mediaData,
            friendRequestStatus: action === "accept" ? "accepted" : "declined",
            friendRequestResolvedAt: resolvedAt,
        };
        updateMessageMediaData(msg.id, nextMediaData);
        updateMedia(msg.id, nextMediaData);
        if (action !== "accept" || session.isGroup) return;

        const charLabel = character?.name || msg.mediaData?.label || "对方";
        const userLabel = userIdentity?.name || "用户";
        const sessions = loadChatSessions();
        const idx = sessions.findIndex(s => s.id === session.id);
        if (idx !== -1 && sessions[idx].isBlacklisted) {
            sessions[idx] = { ...sessions[idx], isBlacklisted: false };
            saveChatSessions(sessions);
            Object.assign(session, { isBlacklisted: false });
            const pad = (v: number) => String(v).padStart(2, "0");
            const now = new Date();
            const at = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
            pushChatMessage({
                sessionId: session.id,
                role: "system",
                content: `私聊：时间：${at}；${userLabel}接受了${charLabel}的好友申请，解除了对${charLabel}的私聊拉黑，${charLabel}发出的消息恢复正常接收`,
                mediaData: {
                    blacklistEvent: "unblock",
                    blacklistCharacterName: charLabel,
                    blacklistUserName: userLabel,
                },
            });
        }
        syncMessagesFromStorage();
        window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail: { sessionId: session.id } }));
    };

    const toggleTheaterMode = () => {
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setTheaterMode(prev => {
            const next = !prev;
            if (next) kvSet(CHAT_THEATER_MODE_PREFIX + session.id, "1");
            else kvRemove(CHAT_THEATER_MODE_PREFIX + session.id);
            return next;
        });
    };

    const closeTheaterMode = () => {
        kvRemove(CHAT_THEATER_MODE_PREFIX + session.id);
        setTheaterMode(false);
    };

    const handleRetry = async (msgId: string, regenerationHint?: string) => {
        const msgIndex = messages.findIndex(m => m.id === msgId);
        if (msgIndex === -1 || messages[msgIndex].role !== "assistant") return;

        const contextMessages = messages.slice(0, msgIndex);
        const oldTail = messages.slice(msgIndex);
        const anchorId = contextMessages[contextMessages.length - 1]?.id || "__root__";
        const useVersionPicker = !session.isGroup && loadChatSettings(session.contactId).rerollVersionPicker;

        if (useVersionPicker) {
            savePreviousVersionBeforeReroll(session.id, anchorId, oldTail);
        }

        // Delete this message and everything after it
        deleteChatMessagesFrom(msgId);
        truncateMessages(msgIndex);
        setActiveMessageId(null);

        // Cancel any pending follow-up for this session
        cancelFollowUp(session.id);

        await runManagedGeneration({
            history: contextMessages,
            errorPrefix: "重试失败",
            onDecline: triggerReply,
            regenerationHint,
        });

        if (useVersionPicker) {
            const latestAll = loadChatMessages(session.id);
            const anchorIdx = anchorId === "__root__" ? -1 : latestAll.findIndex(m => m.id === anchorId);
            const newTail = anchorIdx >= 0 ? latestAll.slice(anchorIdx + 1) : latestAll;
            const updatedSlot = appendNewRerollVersion(session.id, anchorId, newTail);
            setRerollSlot(updatedSlot ? { ...updatedSlot } : null);
        }
    };

    const handleSwitchRerollVersion = (nextIndex: number) => {
        const slot = getRerollSlot(session.id);
        if (!slot) return;
        const targetVersion = selectRerollVersion(session.id, nextIndex);
        if (!targetVersion || targetVersion.length === 0) return;

        const allStored = loadChatMessages(session.id);
        const anchorIdx = slot.anchorMessageId === "__root__" ? -1 : allStored.findIndex(m => m.id === slot.anchorMessageId);
        const firstAfterAnchor = anchorIdx >= 0 ? allStored[anchorIdx + 1] : allStored[0];
        if (firstAfterAnchor) {
            deleteChatMessagesFrom(firstAfterAnchor.id);
        }
        const reInserted = targetVersion.map((m) =>
            pushChatMessage({
                sessionId: session.id,
                role: m.role,
                content: m.content,
                mediaType: m.mediaType,
                mediaUrl: m.mediaUrl,
                mediaData: m.mediaData,
                reasoningText: m.reasoningText,
                innerMonologue: m.innerMonologue,
                statusPanel: m.statusPanel,
                stateValues: m.stateValues,
            })
        );
        slot.versions[slot.activeIndex] = reInserted.map((m) => ({ ...m }));
        setRerollSlot({ ...slot });
        syncMessagesFromStorage();
    };

    const editor = useChatEditor({
        session, character, groupCharacters, userIdentity, customStatusActive, setActiveMessageId,
        showChatToast, stripInvalidStickerParts, applyEditTextRegex, timeline,
    });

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

    const projection = useChatProjection(displayMessages, renderDisplayText, character, userIdentity);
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
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setShowPlusMenu(false);
        setIsMultiSelectMode(true);
        setSelectedMessageIds(new Set([storedId]));
    }, [getSelectableStoredMessageId]);

    const confirmMultiDelete = useCallback(() => {
        if (multiDeleteTargetIds.length === 0) {
            showChatToast("请选择要删除的消息");
            return;
        }
        setShowConfirmMultiDelete(true);
    }, [multiDeleteTargetIds.length]);

    const handleMultiDeleteConfirmed = () => {

        setShowConfirmMultiDelete(false);
        const deletedCount = deleteChatMessagesByIds(session.id, multiDeleteTargetIds);
        cleanupDeletedMessageMeta(multiDeleteTargetIds);
        setReactionsMap(loadAllReactions());
        syncMessagesFromStorage();
        cancelMultiSelect();
        if (deletedCount > 0) showChatToast(`已删除 ${deletedCount} 条历史`);
    };

    const menu = useChatMessageMenu({
        session, character, userIdentity, wrapperRef, setActiveMessageId, isMultiSelectMode,
        startMultiSelectFromMessage, setForwardQueue, showChatToast, handleDeleteMessage, editor,
        reactionsMap, setReactionsMap, appendMessages,
    });

    const chatRoomBackgroundStyle = bgImageResolved ? {
        backgroundColor: "#fff",
        backgroundImage: `url(${bgImageResolved})`,
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundRepeat: "no-repeat",
    } : undefined;

    return (
        <div ref={wrapperRef} className={`session-${session.id} chat-room-wrapper im-chat-room page-shell inset-0 flex flex-col z-20`} style={chatRoomBackgroundStyle} {...(!session.isGroup ? { "data-imessage-private": "" } : {})} {...(bgLoading ? { "data-loading": "" } : {})} {...(bgImageResolved ? { "data-has-bg-image": "" } : {})} {...(showSettings ? { "data-settings-open": "" } : {})}>
            {/* CSS priority: session > global chat info > homepage appearance CSS. */}
            {globalChatCSS && (
                <SessionCustomCSS css={globalChatCSS} scope={`.session-${session.id}`} />
            )}
            {liveCSS && (
                <SessionCustomCSS css={liveCSS} scope={`.session-${session.id}`} />
            )}

            <ChatRoomHeader
                session={session} character={character} isGenerating={isGenerating}
                showCallMenu={showCallMenu} setShowCallMenu={setShowCallMenu}
                setActiveCall={setActiveCall} onBack={onBack}
                onSettings={() => setShowSettings(true)} onHistory={() => setShowCallHistory(true)}
            />

            <ChatStage
                session={session} character={character} userIdentity={userIdentity}
                display={display} projection={projection} timeline={timeline} menu={menu}
                activeMessageId={activeMessageId} editingMessageId={editor.editingMessageId}
                isGenerating={isGenerating} showThinkingChain={showThinkingChain}
                effectiveUserAvatar={effectiveUserAvatar} statusRegionCfg={statusRegionCfg}
                rerollSlot={rerollSlot} handleSwitchRerollVersion={handleSwitchRerollVersion}
                isMultiSelectMode={isMultiSelectMode} selectedMessageIds={selectedMessageIds}
                toggleMultiSelectedMessage={toggleMultiSelectedMessage}
                startMultiSelectFromMessage={startMultiSelectFromMessage}
                reactionsMap={reactionsMap} setReactionsMap={setReactionsMap}
                setReasoningSheetText={setReasoningSheetText} setQuotingMessage={setQuotingMessage}
                setMediaDetailMsg={setMediaDetailMsg} showChatToast={showChatToast}
                closePanels={() => {
                    if (showEmojiPanel) setShowEmojiPanel(false);
                    if (showStickerPanel) setShowStickerPanel(false);
                    if (showPlusMenu) setShowPlusMenu(false);
                    if (showCallMenu) setShowCallMenu(false);
                }}
                actions={{
                    handleApproveMemoryWrite, handleIgnoreMemoryWrite, sendRichMessage, handleBubbleUpdate,
                    handleBubbleSystemMessage, handleMusicCardPlay, handleBubbleActionSelect,
                    handleMeetingInviteAction, handleFriendRequestAction,
                }}
            />

            {/* Input Bar — absolute at bottom, same layer as header */}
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

            {!isMultiSelectMode && (
            <ChatTextInputBar
                ref={chatTextInputRef}
                characterName={character?.name || "对方"}
                characterId={session.contactId}
                sessionId={session.id}
                stickerCharacterIds={session.isGroup ? session.participantIds : undefined}
                isGroup={!!session.isGroup}
                isSpectator={!!session.isGroup && !!session.isSpectator}
                muteUntilMs={session.isGroup && session.groupMutes?.[GROUP_SELF_KEY] ? new Date(session.groupMutes[GROUP_SELF_KEY]).getTime() : 0}
                isGenerating={isGenerating}
                theaterMode={theaterMode}
                enterToSendEnabled={enterToSendEnabled}
                quotingMessage={quotingMessage}
                showEmojiPanel={showEmojiPanel}
                showStickerPanel={showStickerPanel}
                showPlusMenu={showPlusMenu}
                onClearQuote={() => setQuotingMessage(null)}
                onClosePanels={() => { setShowEmojiPanel(false); setShowStickerPanel(false); setShowPlusMenu(false); }}
                onToggleEmojiPanel={() => { setShowEmojiPanel(!showEmojiPanel); setShowStickerPanel(false); setShowPlusMenu(false); }}
                onToggleStickerPanel={() => { setShowStickerPanel(!showStickerPanel); setShowEmojiPanel(false); setShowPlusMenu(false); }}
                onTogglePlusMenu={() => { setShowPlusMenu(!showPlusMenu); setShowEmojiPanel(false); setShowStickerPanel(false); }}
                onToggleTheaterMode={toggleTheaterMode}
                onCloseTheaterMode={closeTheaterMode}
                onOpenRichModal={(modal) => { setShowPlusMenu(false); setRichModal(modal); }}
                onRerollLastReply={() => {
                    setShowPlusMenu(false);
                    const lastAssistant = [...messages].reverse().find(m => m.role === "assistant" && !m.isRetracted);
                    if (lastAssistant) {
                        setRetryHintTargetId(lastAssistant.id);
                    } else {
                        void triggerAIResponse();
                    }
                }}
                onSendText={handleSendText}
                onStopGeneration={clearStuckGeneration}
                onTriggerAIResponse={triggerAIResponse}
                onSendSticker={(name, url) => { setShowStickerPanel(false); sendRichMessage("sticker", { label: name, stickerUrl: url }); }}
            />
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

            {/* Settings Panel — portaled outside session-scoped CSS, preserves chat room mount */}
            {showSettings && wrapperRef.current?.parentElement && createPortal(
                <div className="chat-settings-layer absolute inset-0 z-50">
                    <SafehouseChatSettings
                        session={session}
                        onClose={() => {
                            setShowSettings(false);
                            // Reload messages in case history was cleared
                            syncMessagesFromStorage();
                        }}
                        onJumpToMessage={(messageId) => {
                            setShowSettings(false);
                            jumpToStoredMessage(messageId);
                        }}
                        onToolHistoryCleared={syncMessagesFromStorage}
                        onDeleteFriend={() => onBack()}
                        onSessionDeleted={() => {
                            setShowSettings(false);
                            (onDeleted ?? onBack)();
                        }}
                    />
                </div>,
                wrapperRef.current.parentElement
            )}

            {/* Rich Media Input Modals */}
            {richModal === "voice_msg" && (
                <VoiceRecordModal
                    characterId={session.contactId}
                    onSend={(text, audioDataUrl) => {
                        setRichModal(null);
                        sendRichMessage("audio", { label: text }, "", audioDataUrl);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "text_photo" && (
                <TextPhotoModal
                    onSend={(text) => { setRichModal(null); sendRichMessage("image", { label: text }); }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "photo" && (
                <PhotoInputModal
                    onSend={(desc, imageDataUrl) => { setRichModal(null); sendRichMessage("image", { label: desc }, "", imageDataUrl); }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "red_packet" && (
                <RedPacketModal
                    mode="red_packet"
                    isGroup={session.isGroup}
                    onSend={(amount, label, count) => {
                        const sent = sendRichMessage("red_packet", { amount, label, status: "pending", count: count || 1 });
                        if (sent) setRichModal(null);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "transfer" && (
                <RedPacketModal
                    mode="transfer"
                    onSend={(amount, label) => {
                        const sent = sendRichMessage("transfer", { amount, label, status: "pending" });
                        if (sent) setRichModal(null);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "location" && (
                <LocationInputModal
                    onSend={(loc) => { setRichModal(null); sendRichMessage("location", { label: loc }); }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "system_instruction" && (
                <SystemInstructionModal
                    onSend={(text) => {
                        const sent = sendSystemInstruction(text);
                        if (sent) setRichModal(null);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {retryHintTargetId && (
                <RetryHintDialog
                    onCancel={() => setRetryHintTargetId(null)}
                    onConfirm={(hint) => {
                        const targetId = retryHintTargetId;
                        setRetryHintTargetId(null);
                        void handleRetry(targetId, hint || undefined);
                    }}
                />
            )}

            {reasoningSheetText !== null && (
                <ChatReasoningSheet
                    key={reasoningSheetText}
                    reasoningSheetText={reasoningSheetText}
                    onClose={() => setReasoningSheetText(null)}
                />
            )}

            {/* Red Packet / Transfer Detail Modal */}
            {mediaDetailMsg && (
                <MediaDetailModal
                    msg={mediaDetailMsg}
                    userName={userIdentity?.name || "你"}
                    groupSize={session.isGroup ? (session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1) : undefined}
                    onAccept={(updatedMsg, sysText, actionType) => {
                        updateMessage(updatedMsg.id, () => updatedMsg);
                        setMediaDetailMsg(null);
                        const claimerN = userIdentity?.name || "你";
                        const ownerN = updatedMsg.senderName || (updatedMsg.role === "assistant" ? (character?.name || "对方") : claimerN);
                        const sysMsg = pushChatMessage({
                            sessionId: session.id, role: "user", content: sysText,
                            mediaType: actionType as ChatMessage["mediaType"],
                            ...(session.isGroup ? { mediaData: { claimer: claimerN, owner: ownerN }, senderName: claimerN } : {}),
                        });
                        appendMessages(sysMsg);
                    }}
                    onClose={() => setMediaDetailMsg(null)}
                />
            )}

            {editor.dialogs}

            {imageGenerationFailure && (
                <GeneratedImageErrorDialog
                    message={imageGenerationFailure}
                    onClose={() => setImageGenerationFailure(null)}
                />
            )}

            {/* Chat toast notification (overlay, does not affect layout) */}
            {chatToast && (
                <div className="chat-toast-overlay">
                    <div className="wp-toast chat-toast-floating">
                        {chatToast === "加载音乐中..." ? (
                            <span className="ui-loading-toast-content">
                                <span className="ui-loading-spinner" />
                                <span>{chatToast}</span>
                            </span>
                        ) : chatToast}
                    </div>
                </div>
            )}

            {/* 单聊语音/视频通话：内联挂载（而非提前 return），使缩小为悬浮窗时通话组件
                不被卸载，计时/字幕等状态得以保留；组件内部依据 minimized 决定渲染
                全屏界面还是左侧悬浮窗 */}
            {/* 通话层挂到聊天室的父容器，脱离 session 自定义 CSS 的作用域。
                这样用户美化 header/footer、定位和 z-index 时不会遮挡通话顶栏/底栏。 */}
            {activeCall && !session.isGroup && character && wrapperRef.current?.parentElement && createPortal(
                <PhoneCallOverlay
                    character={character}
                    sessionId={session.id}
                    mode={activeCall.mode}
                    incoming={activeCall.incoming}
                    onEnded={({ mode, durationSec, turns, endedBy }) => {
                        setActiveCall(null);
                        const entries = archiveCall({
                            mode, durationSec, turns, endedBy, sessionId: session.id,
                            characterId: character.id, characterName: character.name,
                            userName: userIdentity?.name || "我",
                        });
                        appendMessages(...entries);
                    }}
                />,
                wrapperRef.current.parentElement,
            )}

            {showCallHistory && !session.isGroup && character && wrapperRef.current?.parentElement && createPortal(
                <CallHistoryModal
                    characterId={character.id}
                    characterName={session.alias || character.name}
                    onClose={() => setShowCallHistory(false)}
                    onStartCall={loadChatSettings(character.id).callEnabled
                        ? (mode) => setActiveCall({ mode, incoming: false })
                        : undefined}
                />,
                wrapperRef.current.parentElement,
            )}

            {forwardQueue && wrapperRef.current?.parentElement && createPortal(
                <ForwardModal
                    sourceSessionId={session.id}
                    messagesToForward={forwardQueue}
                    onClose={() => setForwardQueue(null)}
                    onForwarded={(targetName, count) => showChatToast(`已转发 ${count} 条消息给 ${targetName}`)}
                />,
                wrapperRef.current.parentElement,
            )}
        </div >
    );
}
