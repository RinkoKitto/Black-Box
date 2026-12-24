"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Cpu, HardDrive, Users, MessageSquare, Brain } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatMessages, loadChatSessions } from "@/lib/chat-storage";
import { getMemoryCountByType } from "@/lib/memory-storage";

type DiagSnapshot = {
    jsUsedMb: number | null;
    jsLimitMb: number | null;
    storageUsageMb: number | null;
    storageQuotaMb: number | null;
    characterCount: number;
    sessionCount: number;
    messageCount: number;
    blackboxMemories: number;
    refreshedAt: string;
};

function fmtMb(val: number | null): string {
    if (val === null) return "当前浏览器未公开";
    return `${val.toFixed(1)} MB`;
}

export function MemoryDiagnostics() {
    const [snap, setSnap] = useState<DiagSnapshot | null>(null);
    const [loading, setLoading] = useState(false);

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            const perf = performance as Performance & {
                memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
            };
            const jsUsedMb = perf.memory ? perf.memory.usedJSHeapSize / (1024 * 1024) : null;
            const jsLimitMb = perf.memory ? perf.memory.jsHeapSizeLimit / (1024 * 1024) : null;

            let storageUsageMb: number | null = null;
            let storageQuotaMb: number | null = null;
            if (navigator.storage && typeof navigator.storage.estimate === "function") {
                const est = await navigator.storage.estimate().catch(() => null);
                if (est?.usage !== undefined) storageUsageMb = est.usage / (1024 * 1024);
                if (est?.quota !== undefined) storageQuotaMb = est.quota / (1024 * 1024);
            }

            const chars = loadCharacters();
            const sessions = loadChatSessions();
            let messageCount = 0;
            for (const s of sessions) {
                messageCount += loadChatMessages(s.id).length;
            }

            let blackboxMemories = 0;
            for (const c of chars) {
                const lt = await getMemoryCountByType(c.id, "long_term").catch(() => 0);
                const core = await getMemoryCountByType(c.id, "core").catch(() => 0);
                blackboxMemories += lt + core;
            }

            setSnap({
                jsUsedMb,
                jsLimitMb,
                storageUsageMb,
                storageQuotaMb,
                characterCount: chars.length,
                sessionCount: sessions.length,
                messageCount,
                blackboxMemories,
                refreshedAt: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
            });
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const cardStyle = {
        padding: 14,
        borderRadius: 16,
        background: "var(--surface-glass, rgba(255,255,255,0.72))",
        border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
        display: "flex",
        flexDirection: "column" as const,
        gap: 10,
    };

    const rowStyle = {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        fontSize: 13,
        color: "var(--text-primary)",
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                    上次检测：{snap?.refreshedAt ?? "加载中..."}
                </span>
                <button
                    type="button"
                    disabled={loading}
                    onClick={() => void refresh()}
                    style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "5px 12px",
                        borderRadius: 14,
                        fontSize: 12,
                        border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))",
                        background: "var(--surface-primary, #fff)",
                        cursor: "pointer",
                    }}
                >
                    <RefreshCw size={13} />
                    <span>{loading ? "检测中..." : "刷新"}</span>
                </button>
            </div>

            <div style={cardStyle}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                    <Cpu size={15} /> 运行内存（JS Heap）
                </div>
                <div style={rowStyle}>
                    <span style={{ color: "var(--text-secondary)" }}>当前已用内存</span>
                    <strong>{fmtMb(snap?.jsUsedMb ?? null)}</strong>
                </div>
                <div style={rowStyle}>
                    <span style={{ color: "var(--text-secondary)" }}>可用内存上限</span>
                    <span>{fmtMb(snap?.jsLimitMb ?? null)}</span>
                </div>
            </div>

            <div style={cardStyle}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                    <HardDrive size={15} /> 本地存储占用（IndexedDB / 缓存）
                </div>
                <div style={rowStyle}>
                    <span style={{ color: "var(--text-secondary)" }}>当前已占空间</span>
                    <strong>{fmtMb(snap?.storageUsageMb ?? null)}</strong>
                </div>
                <div style={rowStyle}>
                    <span style={{ color: "var(--text-secondary)" }}>设备分配配额</span>
                    <span>{fmtMb(snap?.storageQuotaMb ?? null)}</span>
                </div>
            </div>

            <div style={cardStyle}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>数据体量概览</div>
                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text-secondary)" }}>
                        <Users size={14} /> 角色数量
                    </span>
                    <strong>{snap?.characterCount ?? 0} 个</strong>
                </div>
                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text-secondary)" }}>
                        <MessageSquare size={14} /> 私聊会话 / 消息总数
                    </span>
                    <strong>{snap?.sessionCount ?? 0} 个 / {snap?.messageCount ?? 0} 条</strong>
                </div>
                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text-secondary)" }}>
                        <Brain size={14} /> 黑匣子记忆总数
                    </span>
                    <strong>{snap?.blackboxMemories ?? 0} 条</strong>
                </div>
            </div>
        </div>
    );
}
