"use client";

import { ChatSession } from "@/lib/chat-storage";

import { Character } from "@/lib/character-types";

import { loadChatSettings } from "@/features/chat-settings/store";
import { ChevronLeft, ChevronRight, History, MoreHorizontal, Phone, Video } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

type HeaderProps = {
    session: ChatSession;
    character: Character | null;
    isGenerating: boolean;
    showCallMenu: boolean;
    setShowCallMenu: Dispatch<SetStateAction<boolean>>;
    setActiveCall: (call: { mode: "voice" | "video"; incoming: boolean }) => void;
    onBack: () => void;
    onSettings: () => void;
    onHistory: () => void;
};

export function ChatRoomHeader({
    session, character, isGenerating, showCallMenu, setShowCallMenu,
    setActiveCall, onBack, onSettings, onHistory,
}: HeaderProps) {
    return !session.isGroup ? (
            <header className="im-header chat-room-main-pane" data-ui="header">
                <button
                    type="button"
                    onClick={onBack}
                    className="im-back-btn im-glass-pill"
                    aria-label="返回"
                >
                    <ChevronLeft size={21} strokeWidth={2.3} />
                </button>

                <button
                    type="button"
                    onClick={() => { setShowCallMenu(false); onSettings(); }}
                    className="im-center-profile"
                    title="点击打开聊天设置"
                >
                    <div className="im-center-avatar">
                        {character?.avatar ? (
                            <img src={character.avatar} alt={session.alias || character.name} />
                        ) : (
                            <span>{(session.alias || character?.name || "C").slice(0, 1)}</span>
                        )}
                    </div>
                    <span className="im-center-name im-glass-pill">
                        <span className="truncate max-w-[140px]">
                            {session.alias || character?.name || `User_${session.contactId.slice(-4)}`}
                        </span>
                        <ChevronRight size={13} strokeWidth={2.2} className="opacity-55 shrink-0" />
                    </span>
                    {isGenerating && (
                        <span className="im-header-typing">对方正在输入...</span>
                    )}
                </button>

                <div className="im-call-anchor">
                    <button
                        type="button"
                        onClick={() => setShowCallMenu((v) => !v)}
                        className="im-call-btn im-glass-pill"
                        aria-label="通话"
                        title="语音 / 视频 / 通话记录"
                    >
                        <Video size={19} strokeWidth={1.9} />
                    </button>
                    {showCallMenu && (
                        <div
                            className="im-call-menu"
                            onPointerDown={(e) => e.stopPropagation()}
                        >
                            {character && loadChatSettings(character.id).callEnabled && (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => { setShowCallMenu(false); setActiveCall({ mode: "voice", incoming: false }); }}
                                        className="im-call-menu-item"
                                    >
                                        <Phone size={15} />
                                        <span>语音通话</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { setShowCallMenu(false); setActiveCall({ mode: "video", incoming: false }); }}
                                        className="im-call-menu-item"
                                    >
                                        <Video size={15} />
                                        <span>视频通话</span>
                                    </button>
                                </>
                            )}
                            <button
                                type="button"
                                onClick={() => { setShowCallMenu(false); onHistory(); }}
                                className="im-call-menu-item"
                            >
                                <History size={15} />
                                <span>通话记录</span>
                            </button>
                        </div>
                    )}
                </div>
            </header>
        ) : (
            <header className="page-header chat-room-main-pane" data-ui="header">
                <div className="page-header-safe-area" />
                <div className="page-header-content">
                    <button className="page-back-btn" type="button" onClick={onBack} aria-label="返回">
                        <ChevronLeft size={24} strokeWidth={1.5} />
                    </button>
                    <span className="page-title" style={{ position: 'relative' }}>
                        {`${session.groupName || "群聊"}(${(session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1)})`}
                        {isGenerating && (
                            <span className="chat-typing-indicator">
                                对方正在输入<span className="chat-typing-dots"><i/><i/><i/></span>
                            </span>
                        )}
                    </span>
                    <span className="page-header-right">
                        <button className="page-back-btn" type="button" onClick={() => onSettings()} aria-label="更多">
                            <MoreHorizontal size={22} strokeWidth={1.5} />
                        </button>
                    </span>
                </div>
            </header>
    );
}
