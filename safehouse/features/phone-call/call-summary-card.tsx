"use client";

// features/phone-call/call-summary-card.tsx — 聊天内的浅蓝色半透明毛玻璃通话卡片（P1）

import { ChevronRight, Phone, PhoneOff, Video } from "lucide-react";
import { useSyncExternalStore } from "react";
import { getCallHistoryById, subscribeCallHistory } from "./call-history-store";
import { formatCallDuration } from "./types";

export type CallSummaryCardProps = {
    callHistoryId: string;
    fallbackText: string;
    createdAt: string;
    onOpen?: (callHistoryId: string) => void;
};

function formatTimeHM(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function CallSummaryCard({
    callHistoryId,
    fallbackText,
    createdAt,
    onOpen,
}: CallSummaryCardProps) {
    const summary = useSyncExternalStore(subscribeCallHistory, () => getCallHistoryById(callHistoryId)?.summary ?? null);
    const record = getCallHistoryById(callHistoryId);

    if (!record) {
        return (
            <span className="chat-sys-msg break-all max-w-[90%]">
                {fallbackText}
            </span>
        );
    }

    const isMissed = record.endedBy === "declined";
    const isVideo = record.mode === "video";
    const title = isMissed
        ? "未接通"
        : record.endedBy === "ai"
            ? `${record.characterName}已挂断`
            : "通话已结束";
    const subtitle = isMissed
        ? formatTimeHM(record.createdAt || createdAt)
        : formatCallDuration(record.durationSec);

    const Icon = isMissed ? PhoneOff : isVideo ? Video : Phone;

    return (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                onOpen?.(callHistoryId);
            }}
            style={{
                background: isMissed
                    ? "radial-gradient(circle at 88% 20%, rgba(244, 63, 94, 0.08) 0%, transparent 60%), rgba(255, 255, 255, 0.78)"
                    : "radial-gradient(circle at 88% 20%, rgba(59, 147, 247, 0.13) 0%, transparent 60%), rgba(255, 255, 255, 0.78)",
            }}
            className="w-[224px] max-w-[82vw] flex items-center gap-3 px-3.5 py-2.5 rounded-[18px] active:scale-[0.98] transition-transform backdrop-blur-md border border-white/88 shadow-[0_4px_14px_rgba(30,60,110,0.08),inset_0_1px_1px_rgba(255,255,255,0.92)] text-left cursor-pointer"
        >
            <span
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                    isMissed
                        ? "bg-rose-500/12 text-rose-500"
                        : "bg-sky-500/14 text-sky-500"
                }`}
            >
                <Icon className="w-[17px] h-[17px]" strokeWidth={2.2} />
            </span>

            <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-bold text-[#14181f] leading-tight truncate">
                    {title}
                </span>
                <span className="block text-[11.5px] font-semibold font-mono text-[#526072] mt-0.5 leading-tight">
                    {subtitle}
                </span>
                {summary && !isMissed && (
                    <span className="mt-1 line-clamp-3 text-xs leading-relaxed text-slate-600 break-words">{summary}</span>
                )}
            </span>

            <ChevronRight className="w-4 h-4 text-slate-400/80 shrink-0" strokeWidth={2} />
        </button>
    );
}
