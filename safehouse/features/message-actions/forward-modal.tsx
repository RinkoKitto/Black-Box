"use client";
import { emitAppEvent } from "@/lib/core/event-bus";

// features/message-actions/forward-modal.tsx — 转发消息给其他联系人/群聊

import { useMemo } from "react";
import { Send, Users, X } from "lucide-react";
import { loadChatSessions, pushChatMessage, type ChatSession } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";

type ForwardModalProps = {
    sourceSessionId: string;
    messagesToForward: Array<{ senderLabel: string; content: string }>;
    onClose: () => void;
    onForwarded: (targetName: string, count: number) => void;
};

export function ForwardModal({
    sourceSessionId,
    messagesToForward,
    onClose,
    onForwarded,
}: ForwardModalProps) {
    const targets = useMemo(() => {
        const sessions = loadChatSessions().filter((s) => s.id !== sourceSessionId);
        const chars = loadCharacters();
        return sessions.map((s) => {
            const ch = !s.isGroup ? chars.find((c) => c.id === s.contactId) : undefined;
            const name = s.isGroup
                ? (s.groupName || "群聊")
                : (s.alias || ch?.name || s.contactId);
            return { session: s, name, avatar: ch?.avatar };
        });
    }, [sourceSessionId]);

    const handleSelectTarget = (target: { session: ChatSession; name: string }) => {
        const cleanItems = messagesToForward.filter((m) => m.content.trim());
        if (cleanItems.length === 0) {
            onClose();
            return;
        }
        const text = cleanItems.length === 1
            ? `[转发自 ${cleanItems[0].senderLabel}]\n${cleanItems[0].content}`
            : `[转发的 ${cleanItems.length} 条聊天记录]\n${cleanItems.map((m) => `${m.senderLabel}：${m.content}`).join("\n")}`;

        pushChatMessage({
            sessionId: target.session.id,
            role: "user",
            content: text,
        });
        emitAppEvent("chat-messages-updated", { sessionId: target.session.id });
        onForwarded(target.name, cleanItems.length);
        onClose();
    };

    return (
        <div
            className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-black/35 backdrop-blur-sm p-3"
            onClick={onClose}
        >
            <div
                className="w-full max-w-sm max-h-[70vh] flex flex-col rounded-3xl bg-white/95 backdrop-blur-xl border border-white shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
                    <div>
                        <h3 className="text-[15px] font-semibold text-slate-900">转发给</h3>
                        <p className="text-[11.5px] text-slate-400 mt-0.5">将转发 {messagesToForward.length} 条消息</p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
                    {targets.length === 0 ? (
                        <div className="py-10 text-center text-[13px] text-slate-400">
                            暂无其他可转发的聊天会话
                        </div>
                    ) : (
                        targets.map((t) => (
                            <button
                                key={t.session.id}
                                type="button"
                                onClick={() => handleSelectTarget(t)}
                                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-slate-100/80 text-left transition-colors"
                            >
                                <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-200 flex items-center justify-center shrink-0">
                                    {t.avatar ? (
                                        <img src={t.avatar} alt={t.name} className="w-full h-full object-cover" />
                                    ) : t.session.isGroup ? (
                                        <Users className="w-4 h-4 text-slate-500" />
                                    ) : (
                                        <span className="text-[13px] font-semibold text-slate-600">{t.name.slice(0, 1)}</span>
                                    )}
                                </div>
                                <span className="flex-1 text-[14px] font-medium text-slate-800 truncate">{t.name}</span>
                                <Send className="w-4 h-4 text-slate-400 shrink-0" />
                            </button>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
}
