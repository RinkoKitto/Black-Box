"use client";

// features/phone-call/call-history-modal.tsx — iOS 风格全屏「通话记录」页（P3）+ 内联跳转「通话详情」（P4）

import { useState } from "react";
import { ArrowUpRight, ChevronLeft, MinusCircle, Phone, Video } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { CallDetailView } from "./call-detail-view";
import { deleteCallHistoryRecord, loadCallHistory, type CallHistoryRecord } from "./call-history-store";
import { loadActiveCallSnapshot, type ActiveCallSnapshot } from "./call-recovery-store";
import { formatCallDuration, type CallMode } from "./types";

type CallHistoryModalProps = {
    characterId: string;
    characterName: string;
    characterAvatar?: string;
    sessionId?: string;
    userName?: string;
    initialRecordId?: string;
    onClose: () => void;
    onStartCall?: (mode: CallMode) => void;
    onResumeInterrupted?: (snapshot: ActiveCallSnapshot) => void;
};

function formatSmartDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((today - target) / 86_400_000);
    if (diffDays === 0) {
        return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
    }
    if (diffDays === 1) return "昨天";
    if (diffDays > 1 && diffDays < 7) {
        const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
        return weekdays[d.getDay()];
    }
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export function CallHistoryModal({
    characterId,
    characterName,
    characterAvatar,
    sessionId,
    userName = "我",
    initialRecordId,
    onClose,
    onStartCall,
    onResumeInterrupted,
}: CallHistoryModalProps) {
    const [records, setRecords] = useState<CallHistoryRecord[]>(() => loadCallHistory(characterId));
    const [editing, setEditing] = useState(false);
    const [selectedRecordId, setSelectedRecordId] = useState<string | null>(initialRecordId ?? null);

    const snapshot = sessionId ? loadActiveCallSnapshot(sessionId) : null;
    const interrupted = snapshot?.characterId === characterId ? snapshot : null;

    if (selectedRecordId) {
        return (
            <CallDetailView
                recordId={selectedRecordId}
                characterName={characterName}
                characterAvatar={characterAvatar}
                userName={userName}
                onBack={() => {
                    if (initialRecordId) {
                        onClose();
                    } else {
                        setSelectedRecordId(null);
                        setRecords(loadCallHistory(characterId));
                    }
                }}
                onStartCall={
                    onStartCall
                        ? (mode) => {
                            onClose();
                            onStartCall(mode);
                        }
                        : undefined
                }
            />
        );
    }

    const handleDelete = (id: string) => {
        deleteCallHistoryRecord(id);
        setRecords(loadCallHistory(characterId));
    };

    return (
        <div
            className="absolute inset-0 z-[115] bg-white"
            style={{ ["--c-page-body-bg" as string]: "#ffffff" }}
        >
            <PageShell
                title={<span className="text-[15.5px] font-semibold text-slate-900">{characterName}</span>}
                className="bg-white [&>.page-header]:bg-white [&>.page-header]:border-b [&>.page-header]:border-slate-100 [&>.page-header]:shadow-none [&>.page-body]:!bg-white"
                leftAction={
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="返回"
                        className="w-8 h-8 rounded-full bg-white border border-slate-200/80 shadow-[0_1px_4px_rgba(15,23,42,0.06)] flex items-center justify-center text-slate-800 active:scale-95 transition-transform cursor-pointer"
                    >
                        <ChevronLeft className="w-[18px] h-[18px]" strokeWidth={2} />
                    </button>
                }
                rightAction={
                    records.length > 0 ? (
                        <button
                            type="button"
                            onClick={() => setEditing((v) => !v)}
                            className="px-3.5 py-1 rounded-full bg-white border border-slate-200/80 shadow-[0_1px_4px_rgba(15,23,42,0.06)] text-[12.5px] font-medium text-slate-800 cursor-pointer whitespace-nowrap active:scale-95 transition-transform"
                        >
                            {editing ? "完成" : "编辑"}
                        </button>
                    ) : undefined
                }
            >
                <div className="px-4 pt-2 pb-10 bg-white">
                    <h1 className="text-[24px] font-bold tracking-tight text-slate-900 mb-2">
                        通话记录
                    </h1>

                    {interrupted && (
                        <button
                            type="button"
                            onClick={() => onResumeInterrupted?.(interrupted)}
                            className="w-full flex items-center gap-3 py-2.5 border-b border-[#efefef] text-left cursor-pointer hover:bg-amber-50/40 rounded-lg px-1 -mx-1"
                        >
                            <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-100 shrink-0 flex items-center justify-center">
                                {characterAvatar ? (
                                    <img src={characterAvatar} alt={characterName} className="w-full h-full object-cover" />
                                ) : (
                                    <span className="text-[13.5px] font-semibold text-slate-500">
                                        {characterName.slice(0, 1)}
                                    </span>
                                )}
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="text-[14.5px] font-semibold text-slate-900 truncate">
                                    {characterName}
                                </div>
                                <div className="mt-0.5 flex items-center gap-1 text-[12px] text-amber-600 truncate">
                                    <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                        {interrupted.mode === "video" ? "视频" : "语音"} · 通话意外中断 · {formatCallDuration(interrupted.durationSec)}
                                    </span>
                                </div>
                            </div>
                            <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-700 text-[11px] font-medium shrink-0">
                                继续
                            </span>
                        </button>
                    )}

                    {records.length === 0 && !interrupted ? (
                        <div className="py-20 text-center space-y-4">
                            <p className="text-[13.5px] text-slate-400">
                                还没有和 {characterName} 的通话记录
                            </p>
                            {onStartCall && (
                                <div className="flex items-center justify-center gap-2.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onClose();
                                            onStartCall("voice");
                                        }}
                                        className="px-4 py-2 rounded-full bg-[#1677ff] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <Phone className="w-4 h-4" />
                                        <span>语音通话</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onClose();
                                            onStartCall("video");
                                        }}
                                        className="px-4 py-2 rounded-full bg-slate-100 text-slate-700 text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <Video className="w-4 h-4" />
                                        <span>视频通话</span>
                                    </button>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="divide-y divide-[#efefef]">
                            {records.map((rec) => {
                                const isMissed = rec.endedBy === "declined";
                                const modeLabel = rec.mode === "video" ? "视频" : "语音";
                                return (
                                    <div key={rec.id} className="flex items-center gap-3 py-2.5">
                                        {editing && (
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(rec.id)}
                                                className="text-rose-500 shrink-0 cursor-pointer"
                                                aria-label="删除通话记录"
                                            >
                                                <MinusCircle className="w-5 h-5" />
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            onClick={() => setSelectedRecordId(rec.id)}
                                            className="flex-1 flex items-center gap-3 text-left min-w-0 cursor-pointer"
                                        >
                                            <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-100 shrink-0 flex items-center justify-center">
                                                {characterAvatar ? (
                                                    <img src={characterAvatar} alt={characterName} className="w-full h-full object-cover" />
                                                ) : (
                                                    <span className="text-[13.5px] font-semibold text-slate-500">
                                                        {characterName.slice(0, 1)}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div
                                                    className={`text-[14.5px] font-semibold truncate ${
                                                        isMissed ? "text-rose-500" : "text-slate-900"
                                                    }`}
                                                >
                                                    {characterName}
                                                </div>
                                                <div className="mt-0.5 flex items-center gap-1 text-[12px] text-slate-400 truncate">
                                                    <ArrowUpRight className={`w-3.5 h-3.5 shrink-0 ${isMissed ? "text-rose-400" : "text-slate-400"}`} />
                                                    <span>
                                                        {isMissed
                                                            ? "未接通"
                                                            : `${modeLabel} · 呼出通话 · ${formatCallDuration(rec.durationSec)}`}
                                                    </span>
                                                </div>
                                            </div>
                                        </button>

                                        <span className="text-[12px] text-slate-400 shrink-0">
                                            {formatSmartDate(rec.createdAt)}
                                        </span>

                                        {!editing && onStartCall && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    onClose();
                                                    onStartCall(rec.mode);
                                                }}
                                                className="w-8 h-8 rounded-full bg-[#f2f4f7] hover:bg-[#e5ecf6] text-[#007aff] flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform"
                                                title={rec.mode === "video" ? "回拨视频通话" : "回拨语音通话"}
                                                aria-label={rec.mode === "video" ? "回拨视频通话" : "回拨语音通话"}
                                            >
                                                {rec.mode === "video" ? (
                                                    <Video className="w-[15px] h-[15px] fill-current" strokeWidth={1.6} />
                                                ) : (
                                                    <Phone className="w-[14px] h-[14px] fill-current" strokeWidth={1.6} />
                                                )}
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </PageShell>
        </div>
    );
}
