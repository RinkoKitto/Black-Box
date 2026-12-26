"use client";

import { InteractionBadge } from "@/features/chat-history/interaction";
import type { JumpToHistory } from "@/features/chat-history/use-history";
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
    confirmDial: boolean;
    toggleConfirm: () => void;
    setActiveCall: (call: { mode: "voice" | "video"; incoming: boolean }) => void;
    onBack: () => void;
    onSettings: () => void;
    onHistory: () => void;
    onJump: JumpToHistory;
};

export function ChatRoomHeader({
    session, character, isGenerating, showCallMenu, setShowCallMenu,
    setActiveCall, confirmDial, toggleConfirm, onBack, onSettings, onHistory, onJump,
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

                <div className="im-center-profile">
                    <button type="button" className="im-center-avatar" aria-label="聊天设置"
                        onClick={() => { setShowCallMenu(false); onSettings(); }}>
                        {character?.avatar ? (
                            <img src={character.avatar} alt={session.alias || character.name} />
                        ) : (
                            <span>{(session.alias || character?.name || "C").slice(0, 1)}</span>
                        )}
                    </button>
                    <span className="im-center-name im-glass-pill max-w-[72vw]">
                        <button type="button" className="truncate max-w-[140px] min-h-7"
                            onClick={() => { setShowCallMenu(false); onSettings(); }}>
                            {session.alias || character?.name || `User_${session.contactId.slice(-4)}`}
                        </button>
                        <InteractionBadge key={session.id} sessionId={session.id} characterId={character?.id || session.contactId} onJump={onJump} />
                        <ChevronRight size={13} strokeWidth={2.2} className="opacity-55 shrink-0" />
                    </span>
                    {isGenerating && (
                        <span className="im-header-typing">对方正在输入...</span>
                    )}
                </div>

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
                            <button type="button" role="switch" aria-checked={confirmDial} onClick={toggleConfirm}
                                className="im-call-menu-item border-t border-slate-200/70 justify-between">
                                <span>拨打前二次确认</span>
                                <span className={"w-9 h-5 p-0.5 rounded-full " + (confirmDial ? "bg-blue-500" : "bg-slate-300")}>
                                    <span className={"block w-4 h-4 rounded-full bg-white shadow transition-transform " + (confirmDial ? "translate-x-4" : "")} />
                                </span>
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
                        <InteractionBadge key={session.id} sessionId={session.id} characterId={"group:" + session.id} onJump={onJump} />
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
