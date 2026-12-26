"use client";

import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ChatMessage } from "@/lib/chat-storage";
import { EmojiPanel, StickerPanel } from "./emoji-panel";
import { loadChatSettings } from "@/features/chat-settings/store";
import { onAppEvent } from "@/lib/core/event-bus";
import { StickerSearchSuggest } from "./sticker-search-suggest";

import { ChatConsoleDrawer } from "@/features/chat-settings/chat-console-drawer";
import { AlertCircle, Clapperboard, X } from "lucide-react";

export type RichModalKind = "photo" | "text_photo" | "red_packet" | "transfer" | "location" | "voice_msg" | "system_instruction";
export type ChatTextInputHandle = {
    appendText: (text: string, options?: { focus?: boolean }) => void;
    clear: () => void;
};
export const ChatTextInputBar = memo(forwardRef<ChatTextInputHandle, {
    characterName: string;
    characterId: string;
    sessionId?: string;
    stickerCharacterIds?: string[];
    isGroup: boolean;
    isSpectator: boolean;
    muteUntilMs: number;
    isGenerating: boolean;
    theaterMode: boolean;
    quotingMessage: ChatMessage | null;
    showEmojiPanel: boolean;
    showStickerPanel: boolean;
    showPlusMenu: boolean;
    onClearQuote: () => void;
    onClosePanels: () => void;
    onToggleStickerPanel: () => void;
    onTogglePlusMenu: () => void;
    onToggleTheaterMode: () => void;
    onCloseTheaterMode: () => void;
    onOpenRichModal: (modal: RichModalKind) => void;
    onRerollLastReply?: () => void;
    onSendText: (text: string, options?: { autoReply?: boolean }) => boolean;
    onStopGeneration: () => void;
    onTriggerAIResponse: () => void;
	onSendSticker: (name: string, url?: string, stickerId?: string) => void;
}>(function ChatTextInputBar({
    characterName,
    characterId,
    sessionId,
    stickerCharacterIds,
    isGroup,
    isSpectator,
    muteUntilMs,
    isGenerating,
    theaterMode,
    quotingMessage,
    showEmojiPanel,
    showStickerPanel,
    showPlusMenu,
    onClearQuote,
    onClosePanels,
    onToggleStickerPanel,
    onTogglePlusMenu,
    onToggleTheaterMode,
    onCloseTheaterMode,
    onOpenRichModal,
    onRerollLastReply,
    onSendText,
    onStopGeneration,
    onTriggerAIResponse,
    onSendSticker,
}, ref) {
    const [inputText, setInputText] = useState("");
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    // 表情包搜索联想：ESC/失焦置 true 隐藏，输入变化重新开启
    const [suggestClosed, setSuggestClosed] = useState(false);
    // 围观群/被禁言：输入与富媒体入口全部锁定，只留线下切换和生成按钮
    const [muteNowTick, setMuteNowTick] = useState(() => Date.now());
    useEffect(() => {
        if (!muteUntilMs || muteUntilMs <= Date.now()) return;
        const timer = window.setInterval(() => setMuteNowTick(Date.now()), 30000);
        return () => window.clearInterval(timer);
    }, [muteUntilMs]);
    const muteRemainingMs = muteUntilMs > muteNowTick ? muteUntilMs - muteNowTick : 0;
    const inputLocked = isSpectator || muteRemainingMs > 0;

    const resetTextareaHeight = () => {
        if (textareaRef.current) textareaRef.current.style.height = "auto";
    };

    const appendText = useCallback((text: string, options?: { focus?: boolean }) => {
        setInputText(prev => prev + text);
        requestAnimationFrame(() => {
            const ta = textareaRef.current;
            if (!ta) return;
            ta.style.height = "auto";
            ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
            if (options?.focus !== false) ta.focus();
        });
    }, []);

    useImperativeHandle(ref, () => ({
        appendText,
        clear: () => {
            setInputText("");
            resetTextareaHeight();
        },
    }), [appendText]);

    const handleEnterSend = () => {
        if (inputLocked || isGenerating) return;
        const trimmed = inputText.trim();
        if (!trimmed) return;
        if (!onSendText(trimmed)) return;
        setInputText("");
        resetTextareaHeight();
        onClosePanels();
    };

    const handlePlaneClick = () => {
        if (inputLocked) return;
        if (isGenerating) {
            onStopGeneration();
            return;
        }
        const trimmed = inputText.trim();
        if (trimmed) {
            if (!onSendText(trimmed, { autoReply: true })) return;
            setInputText("");
            resetTextareaHeight();
            onClosePanels();
            return;
        }
        onTriggerAIResponse();
        onClosePanels();
    };

    const panelOpen = showEmojiPanel || showStickerPanel || showPlusMenu;
    const suggestCharacterIds = useMemo(
        () => (isGroup ? (stickerCharacterIds || []) : characterId ? [characterId] : []),
        [isGroup, stickerCharacterIds, characterId],
    );
    const [suggestions, setSuggestions] = useState(() => loadChatSettings(characterId).stickerSuggestions);
    useEffect(() => {
        const sync = () => setSuggestions(suggestCharacterIds.every(id => loadChatSettings(id).stickerSuggestions));
        sync();
        return onAppEvent("chat-settings-updated", sync);
    }, [suggestCharacterIds]);
    const suggestEnabled = suggestions && !inputLocked && !panelOpen && !suggestClosed && inputText.trim().length > 0;
    const plusMenuItems = [
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>, label: "照片墙", onClick: () => onOpenRichModal("photo") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><line x1="7" y1="8" x2="17" y2="8" /><line x1="7" y1="12" x2="14" y2="12" /><line x1="7" y1="16" x2="11" y2="16" /></svg>, label: "文字图片", onClick: () => onOpenRichModal("text_photo") },
        { icon: <AlertCircle size={22} strokeWidth={1.5} color="var(--c-text)" />, label: "提示", onClick: () => onOpenRichModal("system_instruction") },
        ...(onRerollLastReply
            ? [{
                icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>,
                label: "重 Roll",
                onClick: onRerollLastReply,
            }]
            : []),
        { icon: <Clapperboard size={22} strokeWidth={1.5} color={theaterMode ? "var(--c-icon-active)" : "var(--c-text)"} />, label: "番外指令模式", active: theaterMode, onClick: onToggleTheaterMode },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></svg>, label: "红包", onClick: () => onOpenRichModal("red_packet") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><text x="12" y="16" textAnchor="middle" fontSize="12" fill="var(--c-text)" stroke="none">¥</text></svg>, label: "转账", onClick: () => onOpenRichModal("transfer") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>, label: "位置", onClick: () => onOpenRichModal("location") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="22" /><line x1="8" y1="22" x2="16" y2="22" /></svg>, label: "语音条", onClick: () => onOpenRichModal("voice_msg") },
    ];

    return (
        <div className="chat-input-bar chat-room-main-pane flex flex-col" data-ui="input">
            {!isGroup && <ChatConsoleDrawer characterId={characterId} sessionId={sessionId} />}
            {theaterMode && (
                <div className="chat-theater-mode-strip" role="status">
                    <span className="chat-theater-mode-icon" aria-hidden="true">
                        <Clapperboard size={16} strokeWidth={1.8} />
                    </span>
                    <span className="chat-theater-mode-title">番外指令模式</span>
                    <button
                        type="button"
                        className="chat-theater-mode-close"
                        onClick={onCloseTheaterMode}
                        aria-label="关闭番外指令模式"
                        title="关闭番外指令模式"
                    >
                        <X size={14} strokeWidth={2} />
                    </button>
                </div>
            )}
            {quotingMessage && (
                <div className="chat-quote-bar">
                    <div className="flex-1 ts-12 text-[var(--c-icon)] overflow-hidden text-ellipsis whitespace-nowrap">
                        引用 {quotingMessage.role === "user" ? "你" : characterName}: {quotingMessage.content.slice(0, 40)}
                    </div>
                    <button onClick={onClearQuote} className="ui-bare-btn text-[var(--c-icon)] ts-16 leading-none p-[2px]">✕</button>
                </div>
            )}

            {suggestEnabled && (
                <StickerSearchSuggest
                    sessionId={sessionId}
                    query={inputText}
                    characterIds={suggestCharacterIds}
                    onSend={onSendSticker}
                    onClose={() => setSuggestClosed(true)}
                />
            )}
            <div className="im-input-row">
                <button
                    type="button"
                    onClick={onTogglePlusMenu}
                    disabled={inputLocked}
                    className="im-plus-btn im-glass-pill"
                    style={inputLocked ? { opacity: 0.35 } : undefined}
                    aria-label="更多功能"
                    title="更多功能"
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="12" y1="5" x2="12" y2="19" />
                        <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                </button>

                <div className="im-input-pill im-glass-pill">
                    <textarea
                        ref={textareaRef}
                        rows={1}
                        value={inputText}
                        onChange={e => {
                            setInputText(e.target.value);
                            setSuggestClosed(false);
                            e.target.style.height = "auto";
                            e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
                        }}
                        onFocus={(e) => {
                            if (panelOpen) {
                                e.target.blur();
                                onClosePanels();
                                const target = e.target as HTMLTextAreaElement;
                                requestAnimationFrame(() => requestAnimationFrame(() => target.focus()));
                            }
                            setSuggestClosed(false);
                        }}
                        onBlur={() => setSuggestClosed(true)}
                        onKeyDown={e => {
                            if (e.key === "Escape") {
                                setSuggestClosed(true);
                                return;
                            }
                            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                handleEnterSend();
                            }
                        }}
                        enterKeyHint="send"
                        className="chat-input-textarea im-input-textarea"
                        disabled={inputLocked}
                        placeholder={inputLocked
                            ? (isSpectator ? "围观中，你不在这个群里" : `禁言中，剩余${Math.ceil(muteRemainingMs / 60000)}分钟`)
                            : (theaterMode ? "写下番外指令..." : "iMessage 信息")}
                    />
                    <div className="im-input-right-btns">
                        <button
                            type="button"
                            onClick={() => onOpenRichModal("voice_msg")}
                            disabled={inputLocked}
                            className="im-inline-icon-btn"
                            style={inputLocked ? { opacity: 0.35 } : undefined}
                            aria-label="发送语音"
                            title="发送语音消息"
                        >
                            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
                                <line x1="4.5" y1="10" x2="4.5" y2="14" />
                                <line x1="8.2" y1="7" x2="8.2" y2="17" />
                                <line x1="12" y1="4" x2="12" y2="20" />
                                <line x1="15.8" y1="7.5" x2="15.8" y2="16.5" />
                                <line x1="19.5" y1="10.5" x2="19.5" y2="13.5" />
                            </svg>
                        </button>
                        <button
                            type="button"
                            onClick={onToggleStickerPanel}
                            disabled={inputLocked}
                            className="im-inline-icon-btn"
                            style={inputLocked ? { opacity: 0.35 } : undefined}
                            aria-label="表情包"
                            title="表情包"
                        >
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="12" cy="12" r="9.5" />
                                <path d="M8.5 14.2s1.3 1.8 3.5 1.8 3.5-1.8 3.5-1.8" />
                                <line x1="9" y1="9.5" x2="9.01" y2="9.5" strokeWidth="2.2" />
                                <line x1="15" y1="9.5" x2="15.01" y2="9.5" strokeWidth="2.2" />
                            </svg>
                        </button>
                        <button
                            type="button"
                            onClick={handlePlaneClick}
                            disabled={inputLocked && !isGenerating}
                            style={inputLocked && !isGenerating ? { opacity: 0.35 } : undefined}
                            className={`im-send-plane-btn${isGenerating ? " is-stop" : ""}`}
                            aria-label={isGenerating ? "停止本轮生成" : "发送并让对方回复"}
                            title={isGenerating ? "停止本轮生成" : "发送并让对方回复（回车仅发消息可连发）"}
                        >
                            {isGenerating ? (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                    <rect x="6" y="6" width="12" height="12" rx="2.5" />
                                </svg>
                            ) : (
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="22" y1="2" x2="11" y2="13" />
                                    <polygon points="22 2 15 22 11 13 2 9 22 2" />
                                </svg>
                            )}
                        </button>
                    </div>
                </div>
            </div>

            {showPlusMenu && (
                <div className="chat-plus-menu">
                    {plusMenuItems.map((item, i) => (
                        <div key={`${item.label}-${i}`} onClick={item.onClick} className="chat-plus-menu-item flex flex-col items-center gap-1.5 cursor-pointer" {...("active" in item && item.active ? { "data-active": "" } : {})}>
                            <div className="chat-plus-icon-box">
                                {item.icon}
                            </div>
                            <span className="ts-11 text-[var(--c-text)]">{item.label}</span>
                        </div>
                    ))}
                </div>
            )}

            {showEmojiPanel && (
                <EmojiPanel
                    onSelect={(emoji) => appendText(emoji, { focus: false })}
                />
            )}

            {showStickerPanel && (
                <StickerPanel
                    onSend={onSendSticker}
                    characterId={characterId}
                    characterIds={stickerCharacterIds}
                />
            )}
        </div>
    );
}));
