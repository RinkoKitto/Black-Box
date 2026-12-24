"use client";

import { useMemo, useState } from "react";
import { Copy, Filter, Trash2, BarChart2, List } from "lucide-react";
import { clearApiLogs, loadApiLogs, type ApiLogEntry } from "@/lib/api-log-storage";

function fmtTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(5, 19);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function ApiLogViewer({ onNotice }: { onNotice?: (msg: string) => void }) {
    const [logs, setLogs] = useState<ApiLogEntry[]>(() => loadApiLogs());
    const [mode, setMode] = useState<"list" | "stats">("list");
    const [onlyErrors, setOnlyErrors] = useState(false);

    const visible = useMemo(
        () => (onlyErrors ? logs.filter(l => !l.ok) : logs),
        [logs, onlyErrors],
    );

    const stats24h = useMemo(() => {
        const cutoff = Date.now() - 24 * 3600 * 1000;
        const recent = logs.filter(l => Date.parse(l.timestamp) >= cutoff);
        const failed = recent.filter(l => !l.ok).length;
        const avgMs = recent.length > 0
            ? Math.round(recent.reduce((s, l) => s + l.durationMs, 0) / recent.length)
            : 0;
        return { total: recent.length, success: recent.length - failed, failed, avgMs };
    }, [logs]);

    const handleCopy = async () => {
        const text = visible
            .slice(0, 50)
            .map(l => `[${fmtTime(l.timestamp)}] ${l.ok ? "OK" : "ERR"} ${l.source} (${(l.durationMs / 1000).toFixed(1)}s) ${l.model} ${l.endpointHost}${l.errorMessage ? ` -> ${l.errorMessage}` : ""}`)
            .join("\n");
        await navigator.clipboard?.writeText(text).catch(() => {});
        onNotice?.("已复制最近 50 条调用日志（不含密钥）");
    };

    const handleClear = () => {
        clearApiLogs();
        setLogs([]);
        onNotice?.("已清空 API 调用日志");
    };

    const pillStyle = (active: boolean) => ({
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "5px 10px",
        borderRadius: 14,
        fontSize: 12,
        border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))",
        background: active ? "rgba(59, 130, 246, 0.14)" : "var(--surface-primary, #fff)",
        color: active ? "#1d4ed8" : "var(--text-primary)",
        cursor: "pointer",
    });

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {/* 顶部筛选栏（对齐 NJJ API 调用日志） */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <button type="button" style={pillStyle(mode === "list")} onClick={() => setMode("list")}>
                    <List size={13} /> 明细 ({logs.length})
                </button>
                <button type="button" style={pillStyle(mode === "stats")} onClick={() => setMode("stats")}>
                    <BarChart2 size={13} /> 24小时统计
                </button>
                <button type="button" style={pillStyle(onlyErrors)} onClick={() => setOnlyErrors(v => !v)}>
                    <Filter size={13} /> 只看失败/异常
                </button>
                <button type="button" style={{ ...pillStyle(false), marginLeft: "auto" }} onClick={handleCopy}>
                    <Copy size={13} /> 复制
                </button>
                <button type="button" style={{ ...pillStyle(false), color: "#dc2626" }} onClick={handleClear}>
                    <Trash2 size={13} /> 清空
                </button>
            </div>

            {mode === "stats" ? (
                <div
                    style={{
                        padding: 14,
                        borderRadius: 16,
                        background: "var(--surface-glass, rgba(255,255,255,0.75))",
                        border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: 12,
                        fontSize: 13,
                    }}
                >
                    <div><div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>24h 总调用</div><strong style={{ fontSize: 18 }}>{stats24h.total}</strong></div>
                    <div><div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>成功 / 失败</div><strong style={{ fontSize: 18 }}><span style={{ color: "#16a34a" }}>{stats24h.success}</span> / <span style={{ color: "#dc2626" }}>{stats24h.failed}</span></strong></div>
                    <div><div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>平均耗时</div><strong style={{ fontSize: 18 }}>{(stats24h.avgMs / 1000).toFixed(1)}s</strong></div>
                    <div><div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>本机保留上限</div><strong style={{ fontSize: 18 }}>300 条</strong></div>
                </div>
            ) : visible.length === 0 ? (
                <p className="text-center ts-14 mt-6 text-secondary">
                    暂无 API 调用记录。发一条消息或跑一次记忆整理后就会显示在这里。
                </p>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {visible.map(log => (
                        <div
                            key={log.id}
                            style={{
                                padding: 12,
                                borderRadius: 14,
                                background: "var(--surface-glass, rgba(255,255,255,0.75))",
                                border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
                                display: "flex",
                                flexDirection: "column",
                                gap: 4,
                                fontSize: 12,
                            }}
                        >
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <span style={{ width: 7, height: 7, borderRadius: "50%", background: log.ok ? "#22c55e" : "#ef4444", flexShrink: 0 }} />
                                <span style={{ color: "var(--text-secondary)" }}>{fmtTime(log.timestamp)}</span>
                                <strong style={{ color: "var(--text-primary)" }}>{log.source}</strong>
                                <span style={{ marginLeft: "auto", fontSize: 11, padding: "1px 6px", borderRadius: 6, background: "rgba(0,0,0,0.05)", color: "var(--text-secondary)" }}>
                                    {log.apiLabel}
                                </span>
                                <span style={{ color: "var(--text-secondary)", fontSize: 11 }}>
                                    {(log.durationMs / 1000).toFixed(1)}s
                                </span>
                            </div>
                            <div style={{ color: "var(--text-secondary)", fontSize: 11.5 }}>
                                [{log.model || "默认模型"}] · {log.endpointHost}
                            </div>
                            {log.ok ? (
                                <div style={{ color: "#15803d", fontWeight: 500 }}>请求成功，已收到输出</div>
                            ) : (
                                <div style={{ color: "#dc2626", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                                    请求失败：{log.errorMessage || "未知错误"}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}

            <div style={{ fontSize: 11, color: "var(--text-secondary)", textAlign: "center", paddingTop: 4 }}>
                只保留最近 300 条，保存在本机，不会上传。不记录 API 密钥与完整提示词。
            </div>
        </div>
    );
}
