"use client";

// features/chat-settings/chat-console-drawer.tsx — 输入栏上方可收起深色控制台与本机实发 Token 显示

import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Copy, Trash2 } from "lucide-react";
import { onAppEvent, type SafehouseEventMap } from "@/lib/core/event-bus";
import { loadChatSettings } from "./store";

type ConsoleLogEntry = {
    id: string;
    level: "log" | "warn" | "error";
    time: string;
    text: string;
};

type TokenDetail = SafehouseEventMap["chat-token-usage"];

const MAX_LOGS = 150;
const logBuffer: ConsoleLogEntry[] = [];
const logListeners = new Set<() => void>();
let consolePatched = false;

function formatArgs(args: unknown[]): string {
    return args
        .map((a) => {
            if (typeof a === "string") return a;
            if (a instanceof Error) return `${a.name}: ${a.message}`;
            try {
                return JSON.stringify(a);
            } catch {
                return String(a);
            }
        })
        .join(" ");
}

function pushLog(level: ConsoleLogEntry["level"], args: unknown[]) {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    logBuffer.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        level,
        time: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
        text: formatArgs(args).slice(0, 800),
    });
    if (logBuffer.length > MAX_LOGS) logBuffer.splice(0, logBuffer.length - MAX_LOGS);
    for (const fn of logListeners) fn();
}

function ensureConsolePatched() {
    if (consolePatched || typeof window === "undefined") return;
    consolePatched = true;
    const origLog = console.log.bind(console);
    const origWarn = console.warn.bind(console);
    const origError = console.error.bind(console);

    console.log = (...args: unknown[]) => {
        pushLog("log", args);
        origLog(...args);
    };
    console.warn = (...args: unknown[]) => {
        pushLog("warn", args);
        origWarn(...args);
    };
    console.error = (...args: unknown[]) => {
        pushLog("error", args);
        origError(...args);
    };
}

export function ChatConsoleDrawer({ characterId, sessionId }: { characterId?: string; sessionId?: string }) {
    const [enabled, setEnabled] = useState(() =>
        characterId ? loadChatSettings(characterId).showConsoleToken : false
    );
    const [collapsed, setCollapsed] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const [copied, setCopied] = useState(false);
    const [, setTick] = useState(0);
    const [tokenInfo, setTokenInfo] = useState<TokenDetail | null>(null);

    useEffect(() => {
        if (!characterId) {
            setEnabled(false);
            return;
        }
        const sync = () => setEnabled(loadChatSettings(characterId).showConsoleToken);
        sync();
        return onAppEvent("chat-settings-updated", (detail) => {
            if (detail.characterId === characterId) sync();
        });
    }, [characterId]);

    useEffect(() => {
        if (!enabled) return;
        ensureConsolePatched();
        const onLog = () => setTick((t) => t + 1);
        logListeners.add(onLog);
        const offToken = onAppEvent("chat-token-usage", (detail) => {
            if (!sessionId || !detail.sessionId || detail.sessionId === sessionId) {
                setTokenInfo((prev) => ({
                    ...prev,
                    ...detail,
                    localSentTokens: detail.localSentTokens || prev?.localSentTokens || 0,
                }));
            }
        });
        return () => {
            logListeners.delete(onLog);
            offToken();
        };
    }, [enabled, sessionId]);

    if (!enabled) return null;

    const visibleLogs = showAll
        ? logBuffer
        : logBuffer.filter((l) => l.level === "warn" || l.level === "error");

    const handleClear = () => {
        logBuffer.length = 0;
        setTick((t) => t + 1);
    };

    const handleCopy = async () => {
        const header = tokenInfo
            ? `[Token] 本机实发: ${tokenInfo.localSentTokens}${tokenInfo.promptTokens ? ` | 接口Prompt: ${tokenInfo.promptTokens}` : ""}${tokenInfo.completionTokens ? ` | 回复: ${tokenInfo.completionTokens}` : ""}\n`
            : "";
        const text = header + visibleLogs.map((l) => `[${l.time}] [${l.level.toUpperCase()}] ${l.text}`).join("\n");
        try {
            await navigator.clipboard.writeText(text || "(空)");
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
        } catch {
            // ignore clipboard errors
        }
    };

    return (
        <div className="safehouse-console-drawer px-2.5 pt-2 pb-1.5 bg-[var(--c-bg,#f8fafc)] border-t border-slate-200/70">
            <div className="flex items-center justify-between gap-2 mb-1.5 px-0.5">
                <button
                    type="button"
                    onClick={() => setCollapsed((c) => !c)}
                    className="flex items-center gap-1 text-[12px] font-semibold text-slate-700 shrink-0"
                >
                    <span>查看控制台</span>
                    {collapsed ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
                </button>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-mono min-w-0">
                    {tokenInfo ? (
                        <span
                            className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 truncate"
                            title={tokenInfo.model ? `模型: ${tokenInfo.model}` : undefined}
                        >
                            本机发 {tokenInfo.localSentTokens}
                            {tokenInfo.promptTokens ? ` · 实计 ${tokenInfo.promptTokens}` : ""}
                            {tokenInfo.completionTokens ? ` · 回 ${tokenInfo.completionTokens}` : ""}
                        </span>
                    ) : (
                        <span className="text-slate-400">本机发: -</span>
                    )}
                    <button type="button" onClick={() => setCollapsed((c) => !c)} className="text-[11px] text-[#576b95] hover:underline shrink-0">
                        {collapsed ? "展开" : "收起"}
                    </button>
                </div>
            </div>

            {!collapsed && (
                <div className="rounded-xl bg-[#1e2633] text-slate-200 p-2.5 shadow-inner">
                    <div className="flex items-center justify-between gap-2 pb-2 mb-1.5 border-b border-white/10">
                        <span className="text-[11px] text-slate-400 truncate">
                            {showAll ? `显示全部日志 (${visibleLogs.length})` : `仅显示 warn / error (${visibleLogs.length})`}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                            <button type="button" onClick={() => setShowAll((s) => !s)} className="px-2 py-0.5 rounded-md bg-white text-slate-800 text-[11px] font-medium hover:bg-slate-100">
                                {showAll ? "仅警告错误" : "查看全部"}
                            </button>
                            <button type="button" onClick={handleClear} className="px-2 py-0.5 rounded-md bg-white text-slate-800 text-[11px] font-medium hover:bg-slate-100 flex items-center gap-0.5">
                                <Trash2 className="w-3 h-3" /> 清空
                            </button>
                            <button type="button" onClick={handleCopy} className="px-2 py-0.5 rounded-md bg-white text-slate-800 text-[11px] font-medium hover:bg-slate-100 flex items-center gap-0.5">
                                <Copy className="w-3 h-3" /> {copied ? "已复制" : "复制"}
                            </button>
                        </div>
                    </div>

                    <div className="max-h-36 overflow-y-auto space-y-1 font-mono text-[11px] leading-relaxed">
                        {visibleLogs.length === 0 ? (
                            <div className="text-slate-400 py-3 text-center">
                                {showAll ? "目前还没有日志记录。" : "目前没有警告或错误资料。"}
                            </div>
                        ) : (
                            visibleLogs.slice(-60).map((entry) => (
                                <div
                                    key={entry.id}
                                    className={`break-all ${
                                        entry.level === "error"
                                            ? "text-rose-300"
                                            : entry.level === "warn"
                                              ? "text-amber-300"
                                              : "text-slate-300"
                                    }`}
                                >
                                    <span className="text-slate-500 mr-1.5">{entry.time}</span>
                                    {entry.text}
                                </div>
                            ))
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
