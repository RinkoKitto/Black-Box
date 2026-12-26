"use client";

// features/phone-call/call-history-modal.tsx — 通话记录查看面板

import { useState } from "react";
import { ChevronDown, ChevronRight, Phone, Trash2, Video, X } from "lucide-react";
import { deleteCallHistoryRecord, loadCallHistory, type CallHistoryRecord } from "./call-history-store";
import { formatCallDuration } from "./types";

type CallHistoryModalProps = {
    characterId: string;
    characterName: string;
    onClose: () => void;
    onStartCall?: (mode: "voice" | "video") => void;
};

export function CallHistoryModal({
    characterId,
    characterName,
    onClose,
    onStartCall,
}: CallHistoryModalProps) {
    const [records, setRecords] = useState<CallHistoryRecord[]>(() => loadCallHistory(characterId));
    const [expandedId, setExpandedId] = useState<string | null>(null);

    const handleDelete = (id: string) => {
        if (!window.confirm("仅从通话列表移除这条记录？聊天中的通话摘要和已形成的记忆会保留。")) return;
        deleteCallHistoryRecord(id);
        setRecords(loadCallHistory(characterId));
        if (expandedId === id) setExpandedId(null);
    };

    return (
        <div
            className="fixed inset-0 z-[115] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm p-3"
            onClick={onClose}
        >
            <div
                className="w-full max-w-sm max-h-[78vh] flex flex-col rounded-3xl bg-white/95 backdrop-blur-xl border border-white/80 shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
                    <div>
                        <h3 className="text-[15px] font-semibold text-slate-900">通话记录</h3>
                        <p className="text-[11.5px] text-slate-400 mt-0.5">{characterName} · 共 {records.length} 通</p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500"
                        aria-label="关闭"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-2">
                    {records.length === 0 ? (
                        <div className="py-12 text-center space-y-3">
                            <p className="text-[13px] text-slate-400">还没有和 {characterName} 的通话记录</p>
                            {onStartCall && (
                                <div className="flex items-center justify-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => { onClose(); onStartCall("voice"); }}
                                        className="px-3.5 py-1.5 rounded-full bg-slate-900 text-white text-[12px] font-medium flex items-center gap-1.5"
                                    >
                                        <Phone className="w-3.5 h-3.5" /> 语音通话
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { onClose(); onStartCall("video"); }}
                                        className="px-3.5 py-1.5 rounded-full bg-slate-100 text-slate-700 text-[12px] font-medium flex items-center gap-1.5"
                                    >
                                        <Video className="w-3.5 h-3.5" /> 视频通话
                                    </button>
                                </div>
                            )}
                        </div>
                    ) : (
                        records.map((rec) => {
                            const expanded = expandedId === rec.id;
                            const timeLabel = new Date(rec.createdAt).toLocaleString("zh-CN", {
                                month: "numeric",
                                day: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                            });
                            const spoken = rec.turns.filter((t) => t.role === "user" || t.role === "assistant");
                            return (
                                <div key={rec.id} className="rounded-2xl bg-slate-50/90 border border-slate-200/70 overflow-hidden">
                                    <div className="flex items-center justify-between px-3.5 py-3 gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setExpandedId(expanded ? null : rec.id)}
                                            className="flex-1 flex items-center gap-2.5 text-left min-w-0"
                                        >
                                            <span className="w-8 h-8 rounded-full bg-white border border-slate-200/80 flex items-center justify-center text-slate-700 shrink-0">
                                                {rec.mode === "video" ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
                                            </span>
                                            <div className="min-w-0 flex-1">
                                                <div className="text-[13px] font-medium text-slate-800 flex items-center gap-1.5">
                                                    <span>{rec.mode === "video" ? "视频通话" : "语音通话"}</span>
                                                    <span className="text-[11px] font-mono text-slate-500">
                                                        {rec.endedBy === "declined" ? "未接听" : formatCallDuration(rec.durationSec)}
                                                    </span>
                                                </div>
                                                <div className="text-[11px] text-slate-400">
                                                    {timeLabel}
                                                    {rec.endedBy === "ai" ? ` · ${characterName}挂断` : ""}
                                                    {spoken.length > 0 ? ` · ${spoken.length} 句` : ""}
                                                </div>
                                            </div>
                                            {spoken.length > 0 && (
                                                expanded ? <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                            )}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleDelete(rec.id)}
                                            className="p-1.5 text-slate-300 hover:text-rose-500 shrink-0"
                                            aria-label="仅从通话列表移除"
                                        >
                                            <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                    </div>
                                    {expanded && spoken.length > 0 && (
                                        <div className="px-3.5 pb-3 pt-1 border-t border-slate-200/60 space-y-1.5 max-h-52 overflow-y-auto">
                                            {spoken.map((t) => (
                                                <div key={t.id} className="text-[12px] leading-relaxed">
                                                    <span className="font-medium text-slate-500 mr-1.5">
                                                        {t.role === "user" ? "我:" : `${characterName}:`}
                                                    </span>
                                                    <span className="text-slate-700">{t.text}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>
            </div>
        </div>
    );
}
