"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { InteractionBadge } from "@/features/chat-history/interaction";
import type { JumpToHistory } from "@/features/chat-history/use-history";
import { ChatSession, loadChatSessions } from "@/lib/chat-storage";
import { onAppEvent } from "@/lib/core/event-bus";

import { Character } from "@/lib/character-types";

import { loadChatSettings } from "@/features/chat-settings/store";
import { ChevronLeft, History, MoreHorizontal, Phone, Settings, Video } from "lucide-react";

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
    const displayName = session.alias || character?.name || `User_${session.contactId.slice(-4)}`;
    const [otherUnread, setOtherUnread] = useState<number>(() =>
        loadChatSessions()
            .filter((s) => s.id !== session.id)
            .reduce((sum, s) => sum + (s.unreadCount || 0), 0),
    );
    useEffect(() => {
        const refresh = () => {
            setOtherUnread(
                loadChatSessions()
                    .filter((s) => s.id !== session.id)
                    .reduce((sum, s) => sum + (s.unreadCount || 0), 0),
            );
        };
        refresh();
        const off1 = onAppEvent("chat-messages-updated", refresh);
        const off2 = onAppEvent("chat-message-pushed", refresh);
        return () => { off1(); off2(); };
    }, [session.id]);

    return !session.isGroup ? (
            <header className="im-header chat-room-main-pane" data-ui="header">
                <div className="im-header-bar">
                    {/* 左侧：返回 + 未读数胶囊 + 淡蓝环头像 + 名字与互动标识平铺 */}
                    <div className="im-header-left">
                        <button
                            type="button"
                            onClick={onBack}
                            className="im-header-back-group"
                            aria-label="返回"
                        >
                            <ChevronLeft size={22} strokeWidth={2.2} />
                            {otherUnread > 0 && (
                                <span className="im-header-unread-pill">
                                    {otherUnread > 99 ? "99+" : otherUnread}
                                </span>
                            )}
                        </button>

                        <div className="im-left-avatar-ring">
                            <div className="im-left-avatar">
                                {character?.avatar ? (
                                    <img src={character.avatar} alt={displayName} />
                                ) : (
                                    <span>{Array.from(displayName)[0]?.toUpperCase() || "C"}</span>
                                )}
                            </div>
                        </div>

                        <div className="im-left-inline-row">
                            <span className="im-left-name">{displayName}</span>
                            <InteractionBadge
                                key={session.id}
                                sessionId={session.id}
                                characterId={character?.id || session.contactId}
                                onJump={onJump}
                            />
                            {isGenerating && (
                                <span className="im-header-typing">输入中…</span>
                            )}
                        </div>
                    </div>

                    {/* 右侧：电话入口（左一点） + 设置入口（最右侧） */}
                    <div className="im-header-right">
                        <div className="im-call-anchor">
                            <button
                                type="button"
                                onClick={() => setShowCallMenu((v) => !v)}
                                className="im-header-icon-btn"
                                aria-label="通话"
                                title="语音 / 视频 / 通话记录"
                            >
                                <Phone size={18} strokeWidth={2} />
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

                        <button
                            type="button"
                            onClick={() => { setShowCallMenu(false); onSettings(); }}
                            className="im-header-icon-btn"
                            aria-label="聊天设置"
                            title="聊天设置"
                        >
                            <Settings size={19} strokeWidth={1.9} />
                        </button>
                    </div>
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
