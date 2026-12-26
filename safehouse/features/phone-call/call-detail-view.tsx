"use client";

// features/phone-call/call-detail-view.tsx — iOS 风格「通话详情」全屏页（P4）

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, Download, Loader2, Phone, Play, Share, Square, Video } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { downloadFile } from "@/lib/download-utils";
import { playCallSpeech } from "./call-engine";
import { getCallHistoryById, updateCallHistorySummary, type CallHistoryRecord } from "./call-history-store";
import { generateCallSummary } from "./call-summary-service";
import { formatCallDuration, type CallMode } from "./types";

export type CallDetailViewProps = {
    recordId: string;
    characterName: string;
    characterAvatar?: string;
    userName: string;
    onBack: () => void;
    onStartCall?: (mode: CallMode) => void;
};

function formatDetailDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日${weekdays[d.getDay()]}`;
}

function formatTimeHM(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function CallDetailView({
    recordId,
    characterName,
    characterAvatar,
    userName,
    onBack,
    onStartCall,
}: CallDetailViewProps) {
    const [record, setRecord] = useState<CallHistoryRecord | null>(() => getCallHistoryById(recordId));
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(record?.summary || "");
    const [generating, setGenerating] = useState(false);
    const [summaryError, setSummaryError] = useState("");
    const [toast, setToast] = useState("");
    const [playingTurnId, setPlayingTurnId] = useState<string | null>(null);

    const summaryAbortRef = useRef<AbortController | null>(null);
    const playAbortRef = useRef<AbortController | null>(null);

    useEffect(() => {
        return () => {
            summaryAbortRef.current?.abort();
            playAbortRef.current?.abort();
        };
    }, []);

    const showNotice = (msg: string) => {
        setToast(msg);
        window.setTimeout(() => setToast(""), 2000);
    };

    if (!record) {
        return (
            <div className="absolute inset-0 z-[118] bg-[#f2f4f8]">
                <PageShell title="通话详情" onBack={onBack}>
                    <div className="py-20 text-center text-[13.5px] text-slate-400">
                        该通话记录不存在或已被删除
                    </div>
                </PageShell>
            </div>
        );
    }

    const spoken = record.turns.filter(
        (t) => (t.role === "user" || t.role === "assistant") && t.text.trim(),
    );
    const modeLabel = record.mode === "video" ? "视频" : "语音";
    const statusLabel = record.endedBy === "declined" ? "未接通" : "通话成功";

    const buildTranscriptText = () => {
        const header = [
            `与 ${characterName} 的${modeLabel}通话`,
            `时间：${formatDetailDate(record.createdAt)} ${formatTimeHM(record.createdAt)}`,
            `状态：${statusLabel}${record.endedBy === "declined" ? "" : ` · 时长 ${formatCallDuration(record.durationSec)}`}`,
        ];
        if (record.summary) {
            header.push("", "【电话总结】", record.summary);
        }
        if (spoken.length > 0) {
            header.push(
                "",
                "【对话内容】",
                ...spoken.map((t) => `${t.role === "user" ? userName : characterName}：${t.text}`),
            );
        }
        return header.join("\n");
    };

    const handleExport = async () => {
        try {
            const text = buildTranscriptText();
            const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
            const dateTag = record.createdAt.slice(0, 10) || "call";
            await downloadFile(blob, `call-${characterName}-${dateTag}.txt`);
            showNotice("已导出记录");
        } catch (err) {
            showNotice(err instanceof Error ? err.message : "导出失败");
        }
    };

    const handleShare = async () => {
        const text = buildTranscriptText();
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
            } else {
                const ta = document.createElement("textarea");
                ta.value = text;
                ta.style.cssText = "position:fixed;left:-9999px;opacity:0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                document.body.removeChild(ta);
            }
            showNotice("已复制通话记录");
        } catch {
            showNotice("复制失败");
        }
    };

    const handleGenerateSummary = async () => {
        if (generating) return;
        setSummaryError("");
        setEditing(false);
        setGenerating(true);
        summaryAbortRef.current?.abort();
        const ctrl = new AbortController();
        summaryAbortRef.current = ctrl;
        try {
            const res = await generateCallSummary({ record, userName, signal: ctrl.signal });
            if (ctrl.signal.aborted) return;
            if (res.error) {
                setSummaryError(res.error);
            } else if (res.summary) {
                setRecord({ ...record, summary: res.summary });
                setDraft(res.summary);
            }
        } finally {
            setGenerating(false);
        }
    };

    const handleSaveSummary = () => {
        const updated = updateCallHistorySummary(record.id, draft.trim());
        if (updated) setRecord(updated);
        setEditing(false);
        showNotice("总结已保存");
    };

    const handlePlayTurn = async (turnId: string, text: string) => {
        if (playingTurnId === turnId) {
            playAbortRef.current?.abort();
            setPlayingTurnId(null);
            return;
        }
        playAbortRef.current?.abort();
        const ctrl = new AbortController();
        playAbortRef.current = ctrl;
        setPlayingTurnId(turnId);
        try {
            const played = await playCallSpeech({
                characterId: record.characterId,
                text,
                muted: false,
                signal: ctrl.signal,
            });
            if (!played && !ctrl.signal.aborted) {
                showNotice("未配置音色或播放失败");
            }
        } finally {
            if (!ctrl.signal.aborted) {
                setPlayingTurnId((cur) => (cur === turnId ? null : cur));
            }
        }
    };

    return (
        <div
            className="absolute inset-0 z-[118] bg-[#f2f2f7]"
            style={{ ["--c-page-body-bg" as string]: "#f2f2f7" }}
        >
            <PageShell
                title={<span className="text-[15.5px] font-semibold text-slate-900">通话详情</span>}
                className="bg-[#f2f2f7] [&>.page-header]:bg-[#f2f2f7] [&>.page-header]:border-b-0 [&>.page-header]:shadow-none [&>.page-body]:!bg-[#f2f2f7]"
                leftAction={
                    <button
                        type="button"
                        onClick={onBack}
                        aria-label="返回"
                        className="w-8 h-8 rounded-full bg-white border border-slate-200/80 shadow-[0_1px_4px_rgba(15,23,42,0.06)] flex items-center justify-center text-slate-800 active:scale-95 transition-transform cursor-pointer"
                    >
                        <ChevronLeft className="w-[18px] h-[18px]" strokeWidth={2} />
                    </button>
                }
            >
                <div className="px-4 pt-1 pb-12 space-y-3.5">
                    {/* 大头像 + 名称 */}
                    <div className="flex flex-col items-center pt-1">
                        <div className="w-[74px] h-[74px] rounded-full overflow-hidden bg-slate-200 shadow-sm flex items-center justify-center">
                            {characterAvatar ? (
                                <img src={characterAvatar} alt={characterName} className="w-full h-full object-cover" />
                            ) : (
                                <span className="text-2xl font-semibold text-slate-500">
                                    {characterName.slice(0, 1)}
                                </span>
                            )}
                        </div>
                        <h2 className="mt-2 text-[22px] font-bold text-[#111111] tracking-tight">
                            {characterName}
                        </h2>
                    </div>

                    {/* 3 个利落紧凑的快捷操作白卡（对齐 iOS 原生圆角与轻薄比例） */}
                    <div className="grid grid-cols-3 gap-2.5">
                        <button
                            type="button"
                            disabled={!onStartCall}
                            onClick={() => onStartCall?.(record.mode)}
                            className="rounded-[12px] bg-white py-2.5 px-2 flex flex-col items-center justify-center gap-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[#007aff] disabled:opacity-40 active:scale-[0.98] transition-transform cursor-pointer"
                        >
                            {record.mode === "video" ? <Video className="w-[16px] h-[16px] fill-current" strokeWidth={1.6} /> : <Phone className="w-[15px] h-[15px] fill-current" strokeWidth={1.6} />}
                            <span className="text-[11px] font-medium leading-tight">再打一通</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => void handleExport()}
                            className="rounded-[12px] bg-white py-2.5 px-2 flex flex-col items-center justify-center gap-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[#007aff] active:scale-[0.98] transition-transform cursor-pointer"
                        >
                            <Download className="w-[16px] h-[16px]" strokeWidth={1.85} />
                            <span className="text-[11px] font-medium leading-tight">导出记录</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => void handleShare()}
                            className="rounded-[12px] bg-white py-2.5 px-2 flex flex-col items-center justify-center gap-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[#007aff] active:scale-[0.98] transition-transform cursor-pointer"
                        >
                            <Share className="w-[16px] h-[16px]" strokeWidth={1.85} />
                            <span className="text-[11px] font-medium leading-tight">分享</span>
                        </button>
                    </div>

                    {/* 时间与状态白卡 */}
                    <div className="rounded-[12px] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex items-center justify-between gap-2">
                        <div>
                            <div className="text-[14px] font-semibold text-slate-900">
                                {formatDetailDate(record.createdAt)}
                            </div>
                            <div className="mt-0.5 text-[12.5px] text-slate-500 flex items-center gap-1.5">
                                <span className="font-mono">{formatTimeHM(record.createdAt)}</span>
                                <span className={record.endedBy === "declined" ? "text-rose-500 font-medium" : "text-slate-700 font-medium"}>
                                    {modeLabel} · {statusLabel}
                                </span>
                            </div>
                        </div>
                        {record.endedBy !== "declined" && (
                            <span className="text-[13px] font-mono text-slate-400 shrink-0">
                                {formatCallDuration(record.durationSec)}
                            </span>
                        )}
                    </div>

                    {/* 电话总结白卡 */}
                    <div className="space-y-1.5">
                        <div className="px-1 text-[12px] text-slate-400 font-medium">电话总结</div>
                        <div className="rounded-[12px] bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)] divide-y divide-[#f0f0f3]">
                            <div className="px-4 py-3.5">
                                {editing ? (
                                    <div className="space-y-2">
                                        <textarea
                                            autoFocus
                                            rows={5}
                                            value={draft}
                                            onChange={(e) => setDraft(e.target.value)}
                                            placeholder="输入或修改电话总结..."
                                            className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[13.5px] leading-relaxed text-slate-800 outline-none resize-none"
                                        />
                                        <div className="flex justify-end gap-2">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setDraft(record.summary || "");
                                                    setEditing(false);
                                                }}
                                                className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-[12px]"
                                            >
                                                取消
                                            </button>
                                            <button
                                                type="button"
                                                onClick={handleSaveSummary}
                                                className="px-3 py-1.5 rounded-lg bg-[#1677ff] text-white text-[12px] font-medium"
                                            >
                                                保存
                                            </button>
                                        </div>
                                    </div>
                                ) : generating ? (
                                    <div className="py-5 flex items-center justify-center gap-2 text-[#1677ff] text-[13px]">
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                        <span>正在整理总结...</span>
                                    </div>
                                ) : record.summary ? (
                                    <p className="text-[13.5px] leading-[1.68] text-slate-800 whitespace-pre-wrap break-words">
                                        {record.summary}
                                    </p>
                                ) : (
                                    <p className="text-[13px] text-slate-400">
                                        {spoken.length > 0 ? "暂未生成电话总结，点下方「生成总结」即可自动整理。" : "本次通话没有对话内容。"}
                                    </p>
                                )}
                                {summaryError && (
                                    <p className="mt-2 text-[12px] text-rose-500">{summaryError}</p>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setDraft(record.summary || "");
                                    setEditing(true);
                                    setSummaryError("");
                                }}
                                className="w-full px-4 py-3 text-left text-[14px] text-[#1677ff] hover:bg-slate-50 cursor-pointer"
                            >
                                编辑总结
                            </button>
                            <button
                                type="button"
                                disabled={generating || spoken.length === 0}
                                onClick={() => void handleGenerateSummary()}
                                className="w-full px-4 py-3 text-left text-[14px] text-[#1677ff] hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                            >
                                {record.summary ? "重新总结" : "生成总结"}
                            </button>
                        </div>
                    </div>

                    {/* 对话内容白卡（双色气泡 + ▶ 播这句） */}
                    <div className="space-y-1.5">
                        <div className="px-1 text-[12px] text-slate-400 font-medium">对话内容</div>
                        <div className="rounded-[12px] bg-white px-3.5 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3">
                            {spoken.length === 0 ? (
                                <p className="py-6 text-center text-[13px] text-slate-400">
                                    暂无对话字幕
                                </p>
                            ) : (
                                spoken.map((t) => {
                                    const isUser = t.role === "user";
                                    const isPlaying = playingTurnId === t.id;
                                    return (
                                        <div
                                            key={t.id}
                                            className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                                        >
                                            <span className="text-[11px] text-slate-400 mb-1 px-1">
                                                {isUser ? "Me" : characterName}
                                            </span>
                                            <div
                                                className={`max-w-[84%] px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words ${
                                                    isUser
                                                        ? "rounded-[18px] rounded-br-[6px] bg-[#1d8cf8] text-white"
                                                        : "rounded-[18px] rounded-bl-[6px] bg-[#eceef2] text-slate-900"
                                                }`}
                                            >
                                                {t.text}
                                            </div>
                                            {!isUser && (
                                                <button
                                                    type="button"
                                                    onClick={() => void handlePlayTurn(t.id, t.text)}
                                                    className="mt-1 px-1.5 py-0.5 inline-flex items-center gap-1 text-[11px] text-[#1677ff] hover:opacity-75 cursor-pointer"
                                                >
                                                    {isPlaying ? (
                                                        <>
                                                            <Square className="w-2.5 h-2.5 fill-current" />
                                                            <span>停止</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Play className="w-2.5 h-2.5 fill-current" />
                                                            <span>播这句</span>
                                                        </>
                                                    )}
                                                </button>
                                            )}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>

                {toast && (
                    <div className="pointer-events-none fixed bottom-10 left-1/2 -translate-x-1/2 z-[130] px-4 py-1.5 rounded-full bg-slate-900/85 text-white text-[12px] backdrop-blur-md">
                        {toast}
                    </div>
                )}
            </PageShell>
        </div>
    );
}
