"use client";

// features/phone-call/call-note-modal.tsx — 浅蓝毛玻璃「通话笔记」弹窗（P2）

import { useRef, useState } from "react";
import { ChevronRight, Loader2, Pencil, Phone, RotateCw, Sparkles, Video, X } from "lucide-react";
import { getCallHistoryById, updateCallHistorySummary } from "./call-history-store";
import { generateCallSummary } from "./call-summary-service";
import { formatCallDuration } from "./types";

export type CallNoteModalProps = {
    callHistoryId: string;
    userName: string;
    onClose: () => void;
    onViewDetail: (callHistoryId: string) => void;
};

export function CallNoteModal({
    callHistoryId,
    userName,
    onClose,
    onViewDetail,
}: CallNoteModalProps) {
    const [record, setRecord] = useState(() => getCallHistoryById(callHistoryId));
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(record?.summary || "");
    const [generating, setGenerating] = useState(false);
    const [error, setError] = useState("");
    const abortRef = useRef<AbortController | null>(null);

    if (!record) {
        return (
            <div
                className="absolute inset-0 z-[118] flex items-center justify-center bg-slate-900/30 backdrop-blur-sm p-5"
                onClick={onClose}
            >
                <div
                    className="w-full max-w-[300px] rounded-3xl bg-white/95 backdrop-blur-xl border border-white p-5 text-center space-y-3 shadow-2xl"
                    onClick={(e) => e.stopPropagation()}
                >
                    <p className="text-[13.5px] text-slate-600">这条通话记录已被删除</p>
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-1.5 rounded-full bg-slate-900 text-white text-[12.5px] font-medium"
                    >
                        知道了
                    </button>
                </div>
            </div>
        );
    }

    const timeLabel = new Date(record.createdAt).toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    });
    const hasSpoken = record.turns.some(
        (t) => (t.role === "user" || t.role === "assistant") && t.text.trim(),
    );

    const handleClose = () => {
        abortRef.current?.abort();
        onClose();
    };

    const handleGenerate = async () => {
        if (generating) return;
        setError("");
        setEditing(false);
        setGenerating(true);
        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        try {
            const res = await generateCallSummary({ record, userName, signal: ctrl.signal });
            if (ctrl.signal.aborted) return;
            if (res.error) {
                setError(res.error);
            } else if (res.summary) {
                setRecord({ ...record, summary: res.summary });
                setDraft(res.summary);
            }
        } finally {
            setGenerating(false);
        }
    };

    const handleSaveEdit = () => {
        const clean = draft.trim();
        const updated = updateCallHistorySummary(record.id, clean);
        if (updated) setRecord(updated);
        setEditing(false);
    };

    return (
        <div
            className="absolute inset-0 z-[118] flex items-center justify-center bg-slate-900/28 backdrop-blur-md p-5"
            onClick={handleClose}
        >
            <div
                className="relative w-full max-w-[330px] rounded-[28px] bg-white/92 backdrop-blur-xl border border-white/90 shadow-[0_18px_48px_rgba(30,64,175,0.16)] px-5 pt-6 pb-5"
                onClick={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    onClick={handleClose}
                    className="absolute right-4 top-4 w-7 h-7 rounded-full bg-slate-100/90 hover:bg-slate-200/90 flex items-center justify-center text-slate-500 cursor-pointer"
                    aria-label="关闭"
                >
                    <X className="w-4 h-4" />
                </button>

                <div className="flex flex-col items-center">
                    <div className="w-14 h-14 rounded-full bg-gradient-to-br from-sky-200/90 via-blue-200/80 to-indigo-200/80 border border-white shadow-[0_6px_18px_rgba(59,130,246,0.22)] flex items-center justify-center text-sky-600">
                        <Sparkles className="w-6 h-6" />
                    </div>
                    <h3 className="mt-3 text-[17px] font-bold text-slate-800 tracking-tight">通话笔记</h3>
                    <div className="mt-1 flex items-center gap-1.5 text-[11.5px] font-mono text-slate-500">
                        {record.mode === "video" ? <Video className="w-3.5 h-3.5 text-sky-500" /> : <Phone className="w-3.5 h-3.5 text-sky-500" />}
                        <span>{timeLabel}</span>
                        <span>·</span>
                        <span>{record.endedBy === "declined" ? "未接通" : formatCallDuration(record.durationSec)}</span>
                    </div>
                </div>

                {/* 总结内容框 */}
                <div className="mt-4 rounded-2xl border border-dashed border-sky-200/90 bg-sky-50/55 px-3.5 py-3 min-h-[112px] max-h-[240px] overflow-y-auto">
                    {editing ? (
                        <textarea
                            autoFocus
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            rows={6}
                            placeholder="写下这次通话的小记..."
                            className="w-full bg-transparent text-[13px] leading-relaxed text-slate-700 outline-none resize-none"
                        />
                    ) : generating ? (
                        <div className="h-24 flex flex-col items-center justify-center gap-2 text-sky-600 text-[12.5px]">
                            <Loader2 className="w-5 h-5 animate-spin" />
                            <span>正在整理这次通话的笔记...</span>
                        </div>
                    ) : record.summary ? (
                        <p className="text-[13px] leading-relaxed text-slate-700 whitespace-pre-wrap break-words">
                            {record.summary}
                        </p>
                    ) : (
                        <p className="text-[12.5px] leading-relaxed text-slate-400 text-center py-6">
                            {hasSpoken
                                ? "还没有生成通话笔记，点下方「生成总结」即可自动整理。"
                                : "本次通话暂无对话内容。"}
                        </p>
                    )}
                </div>

                {error && (
                    <p className="mt-2 text-[11.5px] text-rose-500 text-center">{error}</p>
                )}

                {/* 操作按钮 */}
                <div className="mt-4 space-y-2.5">
                    {editing ? (
                        <div className="grid grid-cols-2 gap-2.5">
                            <button
                                type="button"
                                onClick={() => {
                                    setDraft(record.summary || "");
                                    setEditing(false);
                                }}
                                className="py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-[13px] font-medium cursor-pointer"
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                onClick={handleSaveEdit}
                                className="py-2.5 rounded-2xl bg-sky-500 hover:bg-sky-600 text-white text-[13px] font-medium cursor-pointer"
                            >
                                保存笔记
                            </button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 gap-2.5">
                            <button
                                type="button"
                                onClick={() => {
                                    setDraft(record.summary || "");
                                    setEditing(true);
                                    setError("");
                                }}
                                className="py-2.5 rounded-2xl bg-white border border-slate-200/90 hover:bg-slate-50 text-slate-700 text-[13px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>编辑</span>
                            </button>
                            <button
                                type="button"
                                disabled={generating || !hasSpoken}
                                onClick={() => void handleGenerate()}
                                className="py-2.5 rounded-2xl bg-sky-100/90 hover:bg-sky-200/80 disabled:opacity-45 text-sky-700 text-[13px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                                <RotateCw className={`w-3.5 h-3.5 ${generating ? "animate-spin" : ""}`} />
                                <span>{record.summary ? "重新总结" : "生成总结"}</span>
                            </button>
                        </div>
                    )}

                    <button
                        type="button"
                        onClick={() => onViewDetail(record.id)}
                        className="w-full py-2.5 rounded-2xl bg-gradient-to-r from-sky-400 to-blue-500 hover:from-sky-500 hover:to-blue-600 text-white text-[13.5px] font-semibold shadow-[0_6px_16px_rgba(59,130,246,0.28)] flex items-center justify-center gap-1 cursor-pointer"
                    >
                        <span>查看完整记录</span>
                        <ChevronRight className="w-4 h-4" />
                    </button>
                </div>
            </div>
        </div>
    );
}
