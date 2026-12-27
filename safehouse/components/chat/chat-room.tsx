"use client";
import { openApp } from "@/lib/core/app-navigation";
import { autoTranslateMessages } from "@/lib/chat-auto-translate";
import { chatLanguageSettings } from "@/lib/chat-language";
import { isTransientMessage } from "./chat-message-window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ChatSession,
    ChatMessage,
    CHAT_APP_SETTINGS_UPDATED_EVENT,
    CHAT_REQUEST_REPLY_EVENT,
    loadChatAppSettings,
    loadChatContacts,
    loadChatMessages,
    loadChatSessions,
    saveChatSessions,
    pushChatMessage,
    deleteChatMessagesFrom,
    updateMessageMediaData,
    resolveChatBackgroundImage,
    resolveChatUserAvatar,
} from "@/lib/chat-storage";
import { MediaDetailModal } from "./message-bubble";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";
import { PhotoInputModal, TextPhotoModal, VoiceRecordModal, RedPacketModal, LocationInputModal, SystemInstructionModal } from "./rich-input-modals";
import { getStatusRegionConfig, isCustomStatusRegionActive, STATUS_REGION_UPDATED_EVENT } from "@/lib/chat-status-region";
import { useChatBottomReserve } from "./use-chat-bottom-reserve";
import { createPortal } from "react-dom";
import { CHARACTERS_UPDATED_EVENT, loadCharacters } from "@/lib/character-storage";
import { Character } from "@/lib/character-types";
import { HistoryHeader } from "@/features/chat-history/interaction";
import { SafehouseChatSettings } from "@/features/chat-settings/chat-settings-view";
import { loadChatSettings } from "@/features/chat-settings/store";
import { CallHost, useCallHost } from "@/features/phone-call/call-host";
import { useDelayedReply } from "./use-delayed-reply";
import { loadAllReactions } from "@/features/message-actions/store";
import { ForwardModal } from "@/features/message-actions/forward-modal";
import {
    appendNewRerollVersion,
    getRerollSlot,
    savePreviousVersionBeforeReroll,
    selectRerollVersion,
    type RerollSlotState,
} from "@/features/chat-settings/reroll-versions";
import { onAppEvent } from "@/lib/core/event-bus";
import { resolveUserIdentity, USER_IDENTITIES_UPDATED_EVENT } from "@/lib/settings-storage";
import { cancelFollowUp } from "@/lib/follow-up-service";
import { useKeyboardDismissAutoSend } from "@/components/chat/use-keyboard-dismiss-auto-send";
import { PENDING_REPLY_PREFIX } from "@/lib/friend-request-engine";
import type { UserIdentity } from "@/components/settings/user-identity";
import { setDebugChatState } from "@/lib/debug-store";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { getMusicControlBridge } from "@/lib/music-control-bridge";
import { findPlayableMatch, getNeteaseLyrics, getNeteaseSongDetail } from "@/lib/music-service";
import { approveMemoryWriteRequest } from "@/lib/tool-executor";
import type { MemoryWriteRequest } from "@/lib/tool-executor";
import { kvGet, kvRemove } from "@/lib/kv-db";
import { hasActiveGenerationLock } from "@/lib/chat-generation-lock";
import { GROUP_SELF_KEY } from "@/lib/group-admin";
import { hasActiveRun } from "./chat-generation-run";
import { RichModalKind, ChatTextInputHandle, ChatTextInputBar } from "./chat-text-input-bar";
import { RetryHintDialog } from "./chat-notices";
import { useChatTimeline } from "./use-chat-timeline";
import { useChatProjection } from "./use-chat-projection";
import { createChatDelivery } from "./chat-delivery";
import { createChatGeneration } from "./chat-generation";
import { ChatRoomHeader } from "./chat-room-header";
import { ChatReasoningSheet } from "./chat-reasoning-sheet";
import { AttachmentDialog } from "./attachment-dialog";
import { useChatEditor } from "./use-chat-editor";
import { useChatDisplay } from "./use-chat-display";
import { useChatEvents } from "./use-chat-events";
import { useChatMessageMenu } from "./use-chat-message-menu";
import { ChatStage } from "./chat-stage";
import { useChatSelection } from "./use-chat-selection";

const CHAT_THEATER_MODE_PREFIX = "chat-theater-mode:";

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
        updateTransientMessage, resetTransientMessages,
    } = timeline;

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
    const openedForTranslation = useRef("");
    useEffect(() => {
        if (openedForTranslation.current === session.id || messages.at(-1)?.sessionId !== session.id) return;
        openedForTranslation.current = session.id;
        autoTranslateMessages(session.id, messages.slice(-12));
    }, [messages, session.id]);
    const expandTranslation = useMemo(() => chatLanguageSettings(
        loadChatSessions().find(s => s.id === session.id) ?? session
    ).autoExpandTranslate, [session, showSettings]);
    const [userIdentity, setUserIdentity] = useState<UserIdentity | null>(null);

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
        const refresh = () => setChatAppSettingsRevision(value => value + 1);
        window.addEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, refresh);
        window.addEventListener(STATUS_REGION_UPDATED_EVENT, refresh);
        return () => {
            window.removeEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, refresh);
            window.removeEventListener(STATUS_REGION_UPDATED_EVENT, refresh);
        };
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

    const [showThinkingChain, setShowThinkingChain] = useState<boolean>(() =>
        !session.isGroup && session.contactId ? loadChatSettings(session.contactId).showThinkingChain : true
    );
    const [onlineActionDesc, setOnlineActionDesc] = useState<boolean>(() =>
        !session.isGroup && session.contactId ? loadChatSettings(session.contactId).onlineActionDesc : false
    );
    const [appearanceCfg, setAppearanceCfg] = useState<{ showChatAvatars: boolean; fontSize: number; avatarSize: number }>(() => {
        if (session.isGroup || !session.contactId) return { showChatAvatars: false, fontSize: 15, avatarSize: 38 };
        const s = loadChatSettings(session.contactId);
        return { showChatAvatars: !!s.showChatAvatars, fontSize: s.fontSize || 15, avatarSize: s.avatarSize || 38 };
    });
    const [rerollSlot, setRerollSlot] = useState<RerollSlotState | null>(() => getRerollSlot(session.id));

    useEffect(() => {
        if (session.isGroup || !session.contactId) return;
        const sync = () => {
            const s = loadChatSettings(session.contactId);
            setShowThinkingChain(s.showThinkingChain);
            setOnlineActionDesc(s.onlineActionDesc);
            setAppearanceCfg({
                showChatAvatars: !!s.showChatAvatars,
                fontSize: s.fontSize || 15,
                avatarSize: s.avatarSize || 38,
            });
        };
        sync();
        return onAppEvent("chat-settings-updated", (detail) => {
            if (detail.characterId === session.contactId) sync();
        });
    }, [session.isGroup, session.contactId]);
    // 思维链底部弹窗：存当前查看的 reasoning 文本，null = 关闭
    const [reasoningSheetText, setReasoningSheetText] = useState<string | null>(null);

    const calls = useCallHost();
    const { dial: setActiveCall } = calls;
    const [showCallMenu, setShowCallMenu] = useState(false);
    const [reactionsMap, setReactionsMap] = useState<Record<string, string[]>>(() => loadAllReactions());
    const [forwardQueue, setForwardQueue] = useState<Array<{ senderLabel: string; content: string }> | null>(null);

    useEffect(() => {
        return onAppEvent("message-actions-updated", (detail) => {
            if (detail.sessionId !== session.id) return;
            setReactionsMap(loadAllReactions());
            if (detail.systemMessage && typeof detail.systemMessage === "object") {
                appendMessages(detail.systemMessage as ChatMessage);
            }
        });
    }, [session.id, appendMessages]);

    const mountedRef = useRef(true);
    const isGeneratingRef = useRef(false);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            clearTimeout(chatToastTimer.current);
        };
    }, []);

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

    useEffect(() => onAppEvent("sticker-vision-error", detail => {
        if (detail.sessionId === session.id) showChatToast(detail.message, 4000);
    }), [session.id, showChatToast]);

    const showPersistentChatToast = useCallback((text: string) => {
        clearTimeout(chatToastTimer.current);
        setChatToast(text);
    }, []);
    const display = useChatDisplay(session, character, userIdentity, regexRevision);
    const { groupCharacters, renderDisplayText, applyEditTextRegex, stripInvalidStickerParts } = display;
    const noticeOwner = useMemo(() => session.isGroup ? "" :
        loadChatContacts().find(contact => contact.id === session.contactId)?.characterId || session.contactId,
        [session.isGroup, session.contactId]);
    const projection = useChatProjection(displayMessages, renderDisplayText, character, userIdentity, noticeOwner);
    const closePanels = useCallback(() => {
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setShowPlusMenu(false);
    }, []);
    const {
        isMultiSelectMode, selectedMessageIds, startMultiSelectFromMessage,
        toggleMultiSelectedMessage, handleDeleteMessage, controls: selectionControls,
    } = useChatSelection({
        session, character, userIdentity, timeline, projection, setActiveMessageId,
        setForwardQueue, setReactionsMap, closePanels, showChatToast,
    });

    useChatBottomReserve(
        wrapperRef,
        scrollRef,
        `${session.id}:${isMultiSelectMode}:${showEmojiPanel}:${showStickerPanel}:${showPlusMenu}:${theaterMode}:${!!quotingMessage}`,
    );

    useChatEvents(session, timeline, isGeneratingRef, setIsGenerating, setLiveCSS);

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

        const msgs = prepareInitialWindow();
        showInitialWindow(msgs);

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

    }, [session.id]);

    // Sync current session+messages to debug store for DebugPromptPanel
    useEffect(() => {
        setDebugChatState({ session, messages });
        return () => { setDebugChatState(null); };
    }, [session, messages]);

    // 传给 memo(MessageBubble) 的回调必须稳定，否则每条可见气泡每次渲染都重跑
    // markdown/富文本解析。全部 useCallback 化。
    const handleBubbleUpdate = useCallback((updated: ChatMessage) => {
        updateMessage(updated.id, () => updated);
    }, []);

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

    const resolveMemoryRequest = (msg: ChatMessage, memoryRequestStatus: "approved" | "ignored") => {
        const data = { ...msg.mediaData, memoryRequestStatus };
        if (isTransientMessage(msg)) {
            updateTransientMessage(msg.id, current => ({ ...current, mediaData: data }));
        } else {
            updateMessageMediaData(msg.id, data);
            updateMedia(msg.id, data);
        }
    };

    const handleApproveMemoryWrite = async (msg: ChatMessage) => {
        if (msg.mediaType !== "memory_write_request") return;
        persistHiddenToolResult("确认写入记忆");
        const request: MemoryWriteRequest = {
            capabilityId: "memory_write",
            sessionId: session.id,
            characterId: session.isGroup ? msg.senderCharacterId || session.contactId : session.contactId,
            content: msg.mediaData?.memoryContent || msg.content,
            importance: msg.mediaData?.memoryImportance ?? 0.8,
            ...(msg.mediaData?.memoryReason ? { reason: msg.mediaData.memoryReason } : {}),
        };

        const result = await approveMemoryWriteRequest(request);
        if (result.success) {
            resolveMemoryRequest(msg, "approved");
        }

        persistToolNotice(result.userNotice || (result.success ? "已写入长期记忆" : (result.error || "记忆写入失败")));
    };

    const handleIgnoreMemoryWrite = (msg: ChatMessage) => {
        if (msg.mediaType !== "memory_write_request") return;
        persistHiddenToolResult("忽略写入记忆");
        resolveMemoryRequest(msg, "ignored");
        persistToolNotice("已忽略本次记忆写入");
    };

    // 自定义状态栏：custom 生效时新消息盖戳，折叠区改走用户渲染代码；旧消息按原生渲染
    const statusRegionCfg = getStatusRegionConfig(session.id, !session.isGroup);
    const customStatusActive = isCustomStatusRegionActive(statusRegionCfg);

    const {
        clearStuckGeneration, runManagedGeneration, triggerReply, triggerAIResponse, handleToolExecution,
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

    const scheduleReply = useDelayedReply(session, isGenerating || !!calls.activeCall, triggerReply, isGeneratingRef);
    const delivery = createChatDelivery({
        session, character, userIdentity, isGenerating, quotingMessage, setQuotingMessage,
        setPendingGenerate, showChatToast, triggerAIResponse,
        appendMessages: message => {
            appendMessages(message);
            scheduleReply(message);
        },
        getPokeOptions: () => {
            if (session.isGroup || !session.contactId) return {};
            const s = loadChatSettings(session.contactId);
            return { remarkTarget: s.charNickname, templates: s.pokeUserTemplates };
        },
    });
    const { handleSendText, sendRichMessage, sendSystemInstruction } = delivery;


    const handleMeetingInviteAction = async (invite: ChatMessage, action: "accept" | "decline") => {
        if (action==="accept") {
            try {
                const opened = await openApp("feature:meet", { session: invite.sessionId, accept: invite.id });
                if (!opened) showChatToast("暂时无法进入线下");
            } catch(e){showChatToast(e instanceof Error?e.message:"打开见面失败")}
            return;
        }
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
            if(invite.role==="assistant")handleSendText("不同意", { autoReply: true });
            return;
        }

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
        session, setActiveMessageId, applyEditTextRegex, timeline,
    });

    const menu = useChatMessageMenu({
        session, character, userIdentity, wrapperRef, setActiveMessageId, isMultiSelectMode,
        startMultiSelectFromMessage, setForwardQueue, showChatToast, handleDeleteMessage, editor,
        reactionsMap, setReactionsMap, appendMessages,
    });

    const chatRoomRootStyle = {
        ...(bgImageResolved ? {
            backgroundColor: "#fff",
            backgroundImage: `url(${bgImageResolved})`,
            backgroundPosition: "center",
            backgroundSize: "cover",
            backgroundRepeat: "no-repeat",
        } : {}),
        "--chat-bubble-font-size": `${appearanceCfg.fontSize}px`,
        "--chat-avatar-size": `${appearanceCfg.avatarSize}px`,
    } as React.CSSProperties;

    return (
        <div ref={wrapperRef} className={`session-${session.id} chat-room-wrapper im-chat-room page-shell inset-0 flex flex-col z-20`} style={chatRoomRootStyle} {...(!session.isGroup ? { "data-imessage-private": "" } : {})} {...(!session.isGroup && appearanceCfg.showChatAvatars ? { "data-show-avatars": "1" } : {})} {...(bgLoading ? { "data-loading": "" } : {})} {...(bgImageResolved ? { "data-has-bg-image": "" } : {})} {...(timeline.historyDay ? { "data-history-open": "" } : {})} {...(showSettings && !timeline.historyDay ? { "data-settings-open": "" } : {})}>
            {/* CSS priority: session > global chat info > homepage appearance CSS. */}
            {globalChatCSS && (
                <SessionCustomCSS css={globalChatCSS} scope={`.session-${session.id}`} />
            )}
            {liveCSS && (
                <SessionCustomCSS css={liveCSS} scope={`.session-${session.id}`} />
            )}

            {timeline.historyDay ? <HistoryHeader day={timeline.historyDay} sessionId={session.id} error={timeline.historyError}
                characterId={session.isGroup ? "group:" + session.id : character?.id || session.contactId}
                onBack={showSettings ? timeline.leaveHistory : undefined}
                onLatest={() => { setShowSettings(false); timeline.leaveHistory(); }}/>
              : <ChatRoomHeader
                onJump={jumpToStoredMessage}
                session={session} character={character} isGenerating={isGenerating}
                showCallMenu={showCallMenu} setShowCallMenu={setShowCallMenu}
                setActiveCall={setActiveCall} confirmDial={calls.confirmDial} toggleConfirm={calls.toggleConfirm} onBack={onBack}
                onSettings={() => setShowSettings(true)}
                onHistory={() => calls.openHistory()}
            />}

            <ChatStage
                expandTranslation={expandTranslation}
                session={session} character={character} userIdentity={userIdentity}
                display={display} projection={projection} timeline={timeline} menu={menu}
                activeMessageId={activeMessageId} editingMessageId={editor.editingMessageId}
                isGenerating={isGenerating} showThinkingChain={showThinkingChain}
                onlineActionDesc={onlineActionDesc}
                showChatAvatars={appearanceCfg.showChatAvatars}
                effectiveUserAvatar={effectiveUserAvatar} statusRegionCfg={statusRegionCfg}
                rerollSlot={rerollSlot} handleSwitchRerollVersion={handleSwitchRerollVersion}
                isMultiSelectMode={isMultiSelectMode} selectedMessageIds={selectedMessageIds}
                toggleMultiSelectedMessage={toggleMultiSelectedMessage}
                startMultiSelectFromMessage={startMultiSelectFromMessage}
                reactionsMap={reactionsMap} setReactionsMap={setReactionsMap}
                setReasoningSheetText={setReasoningSheetText} setQuotingMessage={setQuotingMessage}
                setMediaDetailMsg={setMediaDetailMsg} showChatToast={showChatToast}
                closePanels={() => {
                    closePanels();
                    if (showCallMenu) setShowCallMenu(false);
                }}
                onOpenCallNote={calls.setActiveCallNoteId}
                actions={{
                    handleApproveMemoryWrite, handleIgnoreMemoryWrite, sendRichMessage, handleBubbleUpdate,
                    handleMusicCardPlay, handleBubbleActionSelect,
                    handleMeetingInviteAction, handleFriendRequestAction,
                }}
            />

            {!session.isGroup && character && (
                <CallHost state={calls} session={session} character={character}
                    parent={wrapperRef.current?.parentElement ?? null} selecting={isMultiSelectMode}
                    userName={userIdentity?.name || "我"} appendSavedMessage={timeline.appendSavedMessage}
                    notify={showChatToast} memoryWriteScope="main" onMemoryResult={handleToolExecution} />
            )}

            {/* Input Bar — absolute at bottom, same layer as header */}
            {selectionControls}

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

                quotingMessage={quotingMessage}
                showEmojiPanel={showEmojiPanel}
                showStickerPanel={showStickerPanel}
                showPlusMenu={showPlusMenu}
                onClearQuote={() => setQuotingMessage(null)}
                    onClosePanels={closePanels}
                onToggleStickerPanel={() => { setShowStickerPanel(!showStickerPanel); setShowEmojiPanel(false); setShowPlusMenu(false); }}
                onTogglePlusMenu={() => { setShowPlusMenu(!showPlusMenu); setShowEmojiPanel(false); setShowStickerPanel(false); }}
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
                onSendSticker={(name, url, stickerId) => { setShowStickerPanel(false); sendRichMessage("sticker", { label: name, stickerUrl: url, stickerId }); }}
            />
            )}

            {/* Settings Panel — portaled outside session-scoped CSS, preserves chat room mount */}
            {showSettings && wrapperRef.current?.parentElement && createPortal(
                <div className="chat-settings-layer absolute inset-0 z-50" style={{display: timeline.historyDay ? "none" : undefined}}>
                    <SafehouseChatSettings
                        session={session}
                        onClose={() => {
                            setShowSettings(false);
                            // Reload messages in case history was cleared
                            syncMessagesFromStorage();
                        }}
                        onJumpToMessage={jumpToStoredMessage}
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

            {(richModal === "file" || richModal === "video" || richModal === "gift") && (
                <AttachmentDialog key={session.id} kind={richModal} send={sendRichMessage} close={() => setRichModal(null)} />
            )}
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
