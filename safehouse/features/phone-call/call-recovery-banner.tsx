"use client";

// features/phone-call/call-recovery-banner.tsx — 通话意外中断提示卡片（支持继续通话或结束并存档）

import { useEffect, useState } from "react";
import { PhoneCall, X } from "lucide-react";
import type { ChatMessage } from "@/lib/chat-storage";
import { archiveCall } from "./archive";
import {
    clearActiveCallSnapshot,
    loadActiveCallSnapshot,
    type ActiveCallSnapshot,
} from "./call-recovery-store";
import { formatCallDuration } from "./types";

export type CallRecoveryBannerProps = {
    sessionId: string;
    characterId: string;
    characterName: string;
    userName: string;
    refreshKey?: number;
    onResume: (snapshot: ActiveCallSnapshot) => void;
    onArchived: (entries: ChatMessage[]) => void;
};

export function CallRecoveryBanner({
    sessionId,
    characterId,
    characterName,
    userName,
    refreshKey = 0,
    onResume,
    onArchived,
}: CallRecoveryBannerProps) {
    const [snapshot, setSnapshot] = useState<ActiveCallSnapshot | null>(() =>
        loadActiveCallSnapshot(sessionId),
    );

    useEffect(() => {
        setSnapshot(loadActiveCallSnapshot(sessionId));
    }, [sessionId, refreshKey]);

    if (!snapshot) return null;

    const label = snapshot.mode === "video" ? "视频通话" : "语音通话";
    const lastTurn = [...snapshot.turns]
        .reverse()
        .find((t) => (t.role === "user" || t.role === "assistant") && t.text.trim());

    const handleArchive = () => {
        clearActiveCallSnapshot(sessionId);
        const entries = archiveCall({
            mode: snapshot.mode,
            durationSec: snapshot.durationSec,
            turns: snapshot.turns,
            endedBy: "user",
            sessionId,
            characterId: snapshot.characterId || characterId,
            characterName: snapshot.characterName || characterName,
            userName,
        });
        setSnapshot(null);
        onArchived(entries);
    };

    return (
        <div
            className="absolute left-3 right-3 bottom-[calc(env(safe-area-inset-bottom,0px)+66px)] z-[32] rounded-2xl bg-white/92 backdrop-blur-md border border-slate-200/85 shadow-[0_6px_20px_rgba(15,23,42,0.12)] px-3.5 py-2.5 flex items-center gap-3"
            role="region"
            aria-label="通话意外中断提示"
        >
            <div className="w-9 h-9 rounded-full bg-emerald-500/12 text-emerald-600 flex items-center justify-center shrink-0">
                <PhoneCall className="w-4 h-4" />
            </div>

            <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold text-slate-800 truncate">
                    {label}意外中断 · 已通话 {formatCallDuration(snapshot.durationSec)}
                </div>
                {lastTurn && (
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {lastTurn.role === "user" ? "我" : characterName}：{lastTurn.text}
                    </div>
                )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
                <button
                    type="button"
                    onClick={() => onResume(snapshot)}
                    className="px-2.5 py-1.5 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-[11.5px] font-medium cursor-pointer"
                >
                    继续通话
                </button>
                <button
                    type="button"
                    onClick={handleArchive}
                    className="px-2 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11.5px] cursor-pointer inline-flex items-center gap-0.5"
                    title="结束并保存通话记录"
                >
                    <X className="w-3 h-3" />
                    <span>结束并保存</span>
                </button>
            </div>
        </div>
    );
}
