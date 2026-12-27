"use client";

import { useState, useEffect, useRef, useSyncExternalStore, useMemo, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { getDebugChatState, getPromptHistory, subscribeDebugChatState, subscribeDebugPromptSnapshot, type DebugPromptSnapshot } from "@/lib/debug-store";
import { previewPromptRequestSnapshot, ChatEngineError } from "@/lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "@/lib/group-chat-engine";
import { Studio, CopyButton } from "@/features/prompt-studio/Studio";
import { loadPresets } from "@/lib/settings-storage";
import { slots } from "@/features/prompt-studio/store";
import { estimateTokens } from "@/lib/token-counter";
import { clearPromptHistory } from "@/lib/debug-store";
import { FileText, X } from "lucide-react";
import { previewCalendarPromptPayload } from "@/lib/calendar-engine";
import { loadChatMessages, peekChatSessions, type ChatSession, CHAT_APP_SETTINGS_UPDATED_EVENT } from "@/lib/chat-storage";
import { createKvStore } from "@/lib/core/kv-store";
import { loadCharacters, CHARACTERS_UPDATED_EVENT } from "@/lib/character-storage";
import type { LLMMessage } from "@/lib/llm-prompt-assembler";
import { getWeekStartIso } from "@/lib/calendar-utils";

type DebugMode = "chat" | "calendar";

type UnifiedMessage = {
    role: string;
    content: string | import("@/lib/llm-prompt-assembler").LLMContentPart[];
    marker?: string;
    depth?: number;
    order?: number;
};

type FloatingPosition = {
    left: number;
    top: number;
};

type FloatingDragState = FloatingPosition & {
    pointerId: number;
    startClientX: number;
    startClientY: number;
    maxLeft: number;
    maxTop: number;
    moved: boolean;
};

function stringifyContent(content: UnifiedMessage["content"]): string {
    if (typeof content === "string") return content;
    return content.map(p => p.type === "text" ? p.text : "[图片]").join("\n");
}

function splitMarkerBadges(marker?: string): string[] {
    if (!marker) return [];
    return marker.split(" + ").map(part => part.trim()).filter(Boolean);
}

const positionStore = createKvStore<FloatingPosition | null>("prompt-viewer-position", null);

export function DebugPromptPanel({ onClose }: { onClose?: () => void } = {}) {
    const chatState = useSyncExternalStore(subscribeDebugChatState, getDebugChatState, () => null);
    const snapshots = useSyncExternalStore(subscribeDebugPromptSnapshot, getPromptHistory, getPromptHistory);
    const [selected, select] = useState("");
    const [studio, setStudio] = useState<string | null>(null);
    const [collapsed, setCollapsed] = useState(!onClose);
    const [mode, setMode] = useState<DebugMode>("chat");
    const [floatingPosition, setFloatingPosition] = useState<FloatingPosition | null>(() => positionStore.load());
    const [draggingFloatingButton, setDraggingFloatingButton] = useState(false);
    const floatingDragRef = useRef<FloatingDragState | null>(null);
    const suppressFloatingClickRef = useRef(false);
    const [selectedChatSessionId, setSelectedChatSessionId] = useState("");
    const [followUpMode, setFollowUpMode] = useState(false);
    const [offlinePreviewMode, setOfflinePreviewMode] = useState(false);

    // Calendar state
    const [calendarResult, setCalendarResult] = useState<{
        messages: LLMMessage[];
        characterName: string;
        model: string;
        presetName: string;
    } | null>(null);
    const [calendarOwnerId, setCalendarOwnerId] = useState<string>("");
    const [calendarWeekStart, setCalendarWeekStart] = useState<string>(() => getWeekStartIso(new Date()));

    // Shared
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [expandedIdx, setExpandedIdx] = useState<Set<number>>(new Set());
    const scrollRef = useRef<HTMLDivElement>(null);
    const [draft, setDraft] = useState({ sessionId: "", text: "" });
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        if (collapsed) return;
        const refresh = () => setRevision(n => n + 1);
        const events = [CHAT_APP_SETTINGS_UPDATED_EVENT, CHARACTERS_UPDATED_EVENT, "chat-sessions-updated"];
        events.forEach(event => window.addEventListener(event, refresh));
        return () => events.forEach(event => window.removeEventListener(event, refresh));
    }, [collapsed]);
    const simulated = draft.sessionId === selectedChatSessionId ? draft.text : "";
    const chatSessionOptions = useMemo(() => {
        if (typeof window === "undefined") return [] as { session: ChatSession; label: string }[];
        const sessions = peekChatSessions();
        const chars = loadCharacters();
        const charNameById = new Map(chars.map(c => [c.id, c.name]));
        return sessions.map(session => {
            if (session.isGroup) {
                const fallbackName = (session.participantIds || [])
                    .map(id => charNameById.get(id) || id)
                    .slice(0, 3)
                    .join("、");
                return {
                    session,
                    label: `群聊 · ${session.groupName || fallbackName || "未命名群聊"}`,
                };
            }
            return {
                session,
                label: charNameById.get(session.contactId) || session.alias || session.contactId,
            };
        });
    }, [chatState?.session?.id, collapsed, revision]);
    const activeChatSession = chatSessionOptions.find(option => option.session.id === selectedChatSessionId)?.session
        ?? chatState?.session
        ?? null;
    const history = snapshots.filter(s => activeChatSession && s.sessionId === activeChatSession.id);
    const activeChatSnapshot: DebugPromptSnapshot | null = history.find(s => s.id === selected) ?? history[0] ?? null;
    const known = useMemo(() => {
        if (collapsed) return new Set<string>();
        const presets = loadPresets();
        const preset = presets.find(p => p.id === activeChatSnapshot?.presetId) ?? presets.find(p => p.builtIn);
        return new Set(preset?.prompts.map(p => p.identifier));
    }, [collapsed, activeChatSnapshot?.presetId]);
    const body = JSON.stringify(activeChatSnapshot?.body, null, 2);
    useEffect(() => select(""), [snapshots, activeChatSession?.id]);

    // Clear on mode/session change
    useEffect(() => {
        setCalendarResult(null);
        setError(null);
        setExpandedIdx(new Set());
    }, [activeChatSession?.id, mode]);

    useEffect(() => {
        if (selectedChatSessionId && chatSessionOptions.some(option => option.session.id === selectedChatSessionId)) return;
        const nextSessionId = chatState?.session?.id
            ?? chatSessionOptions[0]?.session.id
            ?? "";
        if (nextSessionId !== selectedChatSessionId) setSelectedChatSessionId(nextSessionId);
    }, [chatSessionOptions, chatState?.session?.id, selectedChatSessionId]);

    useEffect(() => {
        if (mode !== "chat" || !activeChatSnapshot) return;
        setError(null);
        setExpandedIdx(new Set());
        requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
    }, [activeChatSnapshot?.id, mode]);

    // Get unified messages for display.
    const displayMessages: UnifiedMessage[] = (() => {
        if (mode === "chat" && activeChatSnapshot) {
            return activeChatSnapshot.messages.map(m => ({
                role: m.role,
                content: m.content,
                marker: m.marker,
            }));
        }
        if (mode === "calendar" && calendarResult) {
            return calendarResult.messages.map(m => ({
                role: m.role,
                content: m.content,
                marker: m._debugMeta?.marker,
                depth: m._debugMeta?.depth,
                order: m._debugMeta?.order,
            }));
        }
        return [];
    })();

    const resultMeta = mode === "chat" ? activeChatSnapshot : calendarResult;

    const [savedRevision, markSaved] = useState(0);
    useEffect(() => {
        if (!onClose && !savedRevision) return;
        if (collapsed || mode !== "chat" || !activeChatSession) return;
        const timer = window.setTimeout(() => void handleChatPreview(), 0);
        return () => window.clearTimeout(timer);
    }, [activeChatSession?.id, mode, savedRevision]);

    // ── Chat Preview ──
    async function handleChatPreview() {
        if (!activeChatSession) return;
        setError(null);
        setLoading(true);
        try {
            if (offlinePreviewMode) {
                // 线下历史模块已移除，仅预览空历史时的提示词。
                if (activeChatSession.isGroup) {
                    await previewGroupPromptRequestSnapshot(activeChatSession, [], {
                        appTags: ["group_chat", "offline"],
                        excludeOfflineSessionId: activeChatSession.id,
                        disableTools: true,
                    });
                } else {
                    await previewPromptRequestSnapshot(activeChatSession, [], {
                        appTags: ["chat", "offline"],
                        excludeOfflineSessionId: activeChatSession.id,
                    });
                }
            } else {
                const latestMessages = [...loadChatMessages(activeChatSession.id)];
                if (simulated.trim()) latestMessages.push({
                    id: "preview-next", role: "user", sessionId: activeChatSession.id,
                    createdAt: new Date().toISOString(), content: simulated.trim(), status: "sent",
                });
                if (activeChatSession.isGroup) {
                    await previewGroupPromptRequestSnapshot(activeChatSession, latestMessages);
                } else {
                    await previewPromptRequestSnapshot(
                        activeChatSession,
                        latestMessages,
                        followUpMode
                            ? { followUpAuto: true, appTags: ["chat", "text", "followup"] }
                            : { appTags: ["chat", "text"] }
                    );
                }
            }
            setExpandedIdx(new Set());
            requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
        } catch (e) {
            setError(e instanceof ChatEngineError ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }

    // ── Calendar Preview ──
    async function handleCalendarPreview() {
        setError(null);
        setLoading(true);
        try {
            const result = await previewCalendarPromptPayload("character", calendarOwnerId, calendarWeekStart);
            setCalendarResult(result);
            setExpandedIdx(new Set());
            requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setCalendarResult(null);
        } finally {
            setLoading(false);
        }
    }

    // ── Expand/Collapse ──
    function toggleExpand(idx: number) {
        setExpandedIdx(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx); else next.add(idx);
            return next;
        });
    }
    function expandAll() { setExpandedIdx(new Set(displayMessages.map((_, i) => i))); }
    function collapseAll() { setExpandedIdx(new Set()); }
    const allMessagesExpanded = displayMessages.length > 0 && expandedIdx.size === displayMessages.length;

    function clampFloatingPosition(value: number, max: number): number {
        return Math.min(Math.max(value, 12), max);
    }

    function getFloatingButtonBounds(button: HTMLButtonElement) {
        const parent = button.offsetParent instanceof HTMLElement ? button.offsetParent : null;
        const parentRect = parent?.getBoundingClientRect() ?? {
            left: 0,
            top: 0,
            width: window.innerWidth,
            height: window.innerHeight,
        };
        const rect = button.getBoundingClientRect();
        return {
            left: rect.left - parentRect.left,
            top: rect.top - parentRect.top,
            maxLeft: Math.max(12, parentRect.width - rect.width - 12),
            maxTop: Math.max(12, parentRect.height - rect.height - 12),
        };
    }

    function handleFloatingPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
        event.stopPropagation();
        const button = event.currentTarget;
        const bounds = getFloatingButtonBounds(button);
        floatingDragRef.current = {
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            left: bounds.left,
            top: bounds.top,
            maxLeft: bounds.maxLeft,
            maxTop: bounds.maxTop,
            moved: false,
        };
        setDraggingFloatingButton(true);
        button.setPointerCapture(event.pointerId);
    }

    function handleFloatingPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
        const drag = floatingDragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        const deltaX = event.clientX - drag.startClientX;
        const deltaY = event.clientY - drag.startClientY;
        if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) {
            drag.moved = true;
        }
        setFloatingPosition({
            left: clampFloatingPosition(drag.left + deltaX, drag.maxLeft),
            top: clampFloatingPosition(drag.top + deltaY, drag.maxTop),
        });
    }

    function handleFloatingPointerEnd(event: ReactPointerEvent<HTMLButtonElement>) {
        const drag = floatingDragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        if (drag.moved) {
            suppressFloatingClickRef.current = true;
            positionStore.save(floatingPosition);
        }
        floatingDragRef.current = null;
        setDraggingFloatingButton(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    }

    function handleFloatingButtonClick(event: ReactMouseEvent<HTMLButtonElement>) {
        event.stopPropagation();
        if (suppressFloatingClickRef.current) {
            suppressFloatingClickRef.current = false;
            return;
        }
        setCollapsed(false);
    }

    const totalChars = displayMessages.reduce((sum, m) => sum + stringifyContent(m.content).length, 0);
    const estimatedTokens = displayMessages.reduce((sum, msg) => {
        const parts = Array.isArray(msg.content) ? msg.content : [msg.content];
        return sum + 4 + parts.reduce((count, part) =>
            count + (typeof part === "string" ? estimateTokens(part)
                : part?.type === "text" ? estimateTokens(part.text) : 256), 0);
    }, 0);

    const debugTabs: [DebugMode, string][] = [
        ["chat", activeChatSession?.isGroup ? "群聊" : "聊天"],
        ["calendar", "日历"],
    ];

    const charOptions = useMemo(() =>
        loadCharacters().map(({ id, name }) => ({ id, name })), [collapsed, revision]);

    useEffect(() => {
        if (calendarOwnerId || charOptions.length === 0) return;
        setCalendarOwnerId(charOptions[0].id);
    }, [calendarOwnerId, charOptions]);

    if (collapsed) {
        return (
            <button
                type="button"
                className="prompt-viewer-float-button"
                aria-label="打开提示词查看器"
                data-positioned={floatingPosition ? "" : undefined}
                data-dragging={draggingFloatingButton ? "" : undefined}
                onPointerDown={handleFloatingPointerDown}
                onPointerMove={handleFloatingPointerMove}
                onPointerUp={handleFloatingPointerEnd}
                onPointerCancel={handleFloatingPointerEnd}
                onClick={handleFloatingButtonClick}
                style={floatingPosition ? { left: floatingPosition.left, top: floatingPosition.top } : undefined}
            >
                <FileText size={24} strokeWidth={1.9} />
            </button>
        );
    }

    const renderCharSelect = (value: string, onChange: (v: string) => void) => (
        <select value={value} onChange={e => onChange(e.target.value)} className="pv-select">
            <option value="">选择角色...</option>
            {charOptions.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
    );

    const renderPreviewBtn = (onClick: () => void, disabled: boolean) => (
        <button onClick={onClick} disabled={disabled} className="pv-btn pv-btn-primary">
            {loading ? "加载中..." : "预览"}
        </button>
    );

    return (
        <div className="pv-panel" onPointerDown={e => e.stopPropagation()}>
            {/* Header */}
            <div className="pv-header">
                <span className="pv-header-title">提示词查看器</span>
                {resultMeta && <span className="pv-header-meta">{resultMeta.characterName}</span>}
                <span style={{ flex: 1 }} />
                <button className="pv-btn pv-btn-ghost" onClick={() => setStudio("")}>编辑提示词</button>
                <button type="button" className="pv-close-btn" aria-label="关闭" onClick={(e) => { e.stopPropagation(); onClose ? onClose() : setCollapsed(true); }}>
                    <X size={18} strokeWidth={2} />
                </button>
            </div>

            {/* Tabs */}
            <div className="pv-tabs">
                {debugTabs.map(([key, label]) => (
                    <button key={key} className="pv-tab" onClick={() => setMode(key)} {...(mode === key ? { "data-active": "" } : {})}>
                        {label}
                    </button>
                ))}
            </div>
            <div className="pv-divider" />

            {mode === "chat" && <div className="px-3 py-2 text-xs space-y-1">
                <p>配置预览包含本地记忆召回，跳过识图和工具调用。云端记忆与工具结果请查看实际请求。图片按每张约 256 tokens 估算。</p>
                {!offlinePreviewMode && <input className="w-full rounded-lg px-3 py-2 bg-black/5"
                    placeholder="模拟下一条用户消息（不发送）" value={simulated}
                    onChange={e => setDraft({ sessionId: selectedChatSessionId, text: e.target.value })}/>}
            </div>}
            {/* Toolbar */}
            <div className="pv-toolbar">
                {mode === "chat" && (
                    <>
                        <select
                            disabled={loading}
                            value={activeChatSession?.id || ""}
                            onChange={e => setSelectedChatSessionId(e.target.value)}
                            className="pv-select"
                        >
                            <option value="">选择聊天...</option>
                            {chatSessionOptions.map(option => (
                                <option key={option.session.id} value={option.session.id}>{option.label}</option>
                            ))}
                        </select>
                        <button onClick={handleChatPreview} disabled={loading || !activeChatSession} className="pv-btn pv-btn-primary">
                            {loading ? "加载中..." : "预览 Prompt"}
                        </button>
                        {activeChatSession && !activeChatSession.isGroup && (
                            <button onClick={() => setFollowUpMode(f => !f)} className="pv-toggle" {...(followUpMode ? { "data-active": "" } : {})}>
                                {followUpMode ? "追发 ON" : "追发 OFF"}
                            </button>
                        )}
                        {activeChatSession && (
                            <>
                                <button onClick={() => { setOfflinePreviewMode(v => !v); }} className="pv-toggle" {...(offlinePreviewMode ? { "data-active": "" } : {})}>
                                    {offlinePreviewMode ? "线下 ON" : "线下 OFF"}
                                </button>
                            </>
                        )}
                    </>
                )}
                {mode === "calendar" && (
                    <>
                        {renderCharSelect(calendarOwnerId, setCalendarOwnerId)}
                        <input type="date" value={calendarWeekStart} onChange={e => setCalendarWeekStart(e.target.value || getWeekStartIso(new Date()))} className="pv-select" />
                        {renderPreviewBtn(handleCalendarPreview, loading || !calendarOwnerId)}
                    </>
                )}
                {displayMessages.length > 0 && (
                    <button onClick={allMessagesExpanded ? collapseAll : expandAll} className="pv-btn pv-btn-ghost">
                        {allMessagesExpanded ? "全部折叠" : "全部展开"}
                    </button>
                )}
                {resultMeta && (
                    <span className="pv-toolbar-meta">{resultMeta.model} · {resultMeta.presetName}</span>
                )}
            </div>
            <div className="pv-divider" />

            {/* Body */}
            <div ref={scrollRef} className="pv-body">
                {error && <div className="pv-error">{error}</div>}

                {studio !== null && <Studio initial={studio} presetId={mode === "chat" ? activeChatSnapshot?.presetId : undefined} onSaved={() => markSaved(n => n + 1)} close={() => setStudio(null)}/>}
                {mode === "chat" && activeChatSnapshot && <div className="sh-trace">
                    <select aria-label="请求记录" value={activeChatSnapshot.id} onChange={e => select(e.target.value)}>
                        {history.map(s => <option key={s.id} value={s.id}>
                            {s.preview ? "配置预览" : s.round > 1 ? "工具后请求 · 第 " + s.round + " 轮" : "实际请求"} · {new Date(s.timestamp).toLocaleTimeString()} · {s.providerKind}
                        </option>)}
                    </select>
                    <div>仅本机内存 · 包含私人内容，复制前请检查</div>
                    <details key={activeChatSnapshot.id}>
                        <summary>完整请求体 · 已脱敏，省略媒体与推理字段</summary>
                        <CopyButton text={body}/><pre>{body}</pre>
                    </details>
                    <details><summary>过滤与历史窗口</summary>
                        <pre>{activeChatSnapshot.omitted.join("\n") || "没有记录"}</pre>
                    </details>
                    <button onClick={clearPromptHistory}>清空快照</button>
                    <div>模块顺序 · 合并前分块，协议转换以请求体为准</div>
                </div>}
                {displayMessages.map((msg, idx) => {
                    const isExpanded = expandedIdx.has(idx);
                    const textContent = stringifyContent(msg.content);
                    const preview = textContent.slice(0, 120);
                    const needsTruncation = textContent.length > 120;
                    const source = msg.marker?.split(" · ")[0] || "";
                    const targets: string[] = known.has(source) ? [...(slots[source] ?? [])] : [];
                    if (known.has(source) || source === "history.reminder") targets.push(source);
                    if (source === "聊天间隔") targets.push("gap");
                    if (source === "工具发现") targets.push("tools");
                    if (source === "群聊工具发现") targets.push("groupTools");
                    if (source === "工具执行结果" || msg.role === "tool") targets.push("tool.result");
                    const markerBadges = splitMarkerBadges(msg.marker);

                    return (
                        <div key={idx} className="pv-msg">
                            <div className="pv-msg-header" onClick={() => toggleExpand(idx)}>
                                <span className="pv-msg-role" data-role={msg.role}>{msg.role}</span>
                                {markerBadges.map((badge, bi) => (
                                    <span key={`${idx}-${bi}`} className="pv-msg-badge">{badge}</span>
                                ))}
                                {msg.depth !== undefined && (
                                    <span className="pv-msg-depth">D:{msg.depth} O:{msg.order}</span>
                                )}
                                <span style={{ flex: 1 }} />
                                <span className="pv-msg-toggle">
                                    {isExpanded ? "▼" : "▶"} {textContent.length}c · ≈{estimateTokens(textContent)}t
                                </span>
                            </div>
                            <div className="pv-msg-body" style={{
                                maxHeight: isExpanded ? undefined : 60,
                                overflow: isExpanded ? undefined : "hidden",
                            }}>
                                {isExpanded ? textContent : (needsTruncation ? preview + "..." : preview)}
                            </div>
                            {isExpanded && <div className="sh-trace">
                                已注入 <CopyButton text={textContent}/>
                                {targets.map(key => <button key={key} onClick={() => setStudio(key)}>管理 {key}</button>)}
                            </div>}
                        </div>
                    );
                })}

                {displayMessages.length === 0 && !error && (
                    <div className="pv-empty">
                        {mode === "chat"
                            ? (activeChatSession
                                ? "点击「预览 Prompt」查看提示词"
                                : "选择聊天对象后点击「预览 Prompt」")
                            : "选择角色与日期后点击「预览」"
                        }
                    </div>
                )}
            </div>

            {/* Footer */}
            {displayMessages.length > 0 && (
                <>
                    <div className="pv-divider" />
                    <div className="pv-footer">
                        <span>{displayMessages.length} 条消息</span>
                        <span>{totalChars.toLocaleString()} 字符</span>
                        <span>~{estimatedTokens.toLocaleString()} tokens</span>
                    </div>
                </>
            )}
        </div>
    );
}
