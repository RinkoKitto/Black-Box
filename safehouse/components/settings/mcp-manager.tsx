"use client";

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
    Check,
    ChevronDown,
    ChevronRight,
    Eye,
    EyeOff,
    GripVertical,
    Plug,
    Plus,
    RefreshCw,
    Search,
    ShieldAlert,
    Sparkles,
    Trash2,
    Wrench,
} from "lucide-react";
import type { McpRestEndpointTool, McpServerConfig } from "@/lib/settings-types";
import { createMcpServer, loadMcpServers, saveMcpServers } from "@/lib/tool-storage";
import { discoverMcpTools } from "@/lib/tool-executor";
import { getMaxToolRounds, loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import {
    getCharacterWorldGroupId,
    loadCharacterWorldGroups,
    type CharacterWorldGroup,
} from "@/lib/character-world-storage";
import { SettingsContext } from "@/components/phone-settings-app";
import { Input, Textarea, Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";

const MODE_DESCRIPTIONS: Record<"tool" | "memory" | "all", string> = {
    tool: "AI 自行决定何时调用（适合：新闻、查天气、即时搜索）。需要模型支持工具调用。",
    memory: "作为长期记忆后端使用（如黑匣子 MCP），用于自动检索和归档长期记忆。",
    all: "同时开启工具调用与记忆后端能力。",
};

function buildHeadersFromDraft(draft: McpServerConfig): Record<string, string> | undefined {
    const authType = draft.authType || "none";
    const next: Record<string, string> = {};
    if (authType === "bearer" && draft.bearerToken?.trim()) {
        const cleanToken = draft.bearerToken.trim().replace(/^Bearer\s+/i, "");
        next["Authorization"] = `Bearer ${cleanToken}`;
    } else if (authType === "header" && draft.customHeaderName?.trim() && draft.customHeaderValue?.trim()) {
        next[draft.customHeaderName.trim()] = draft.customHeaderValue.trim();
    }
    return Object.keys(next).length > 0 ? next : undefined;
}

function hydrateServerDefaults(s: McpServerConfig): McpServerConfig {
    let authType = s.authType;
    let bearerToken = s.bearerToken;
    let customHeaderName = s.customHeaderName;
    let customHeaderValue = s.customHeaderValue;
    if (!authType && s.headers) {
        const authEntry = Object.entries(s.headers).find(([k]) => k.toLowerCase() === "authorization");
        if (authEntry && /^Bearer\s+/i.test(authEntry[1])) {
            authType = "bearer";
            bearerToken = authEntry[1].replace(/^Bearer\s+/i, "").trim();
        } else {
            const first = Object.entries(s.headers)[0];
            if (first) {
                authType = "header";
                customHeaderName = first[0];
                customHeaderValue = first[1];
            }
        }
    }
    return {
        ...s,
        connectionType: s.connectionType || "mcp",
        authType: authType || "none",
        bearerToken: bearerToken || "",
        customHeaderName: customHeaderName || "",
        customHeaderValue: customHeaderValue || "",
        mode: s.mode || "tool",
        directFetch: s.directFetch !== false,
        cacheResult: s.cacheResult !== false,
        scope: s.scope || "all",
        allowedCharacterIds: s.allowedCharacterIds || [],
        scenes: s.scenes || ["online", "offline", "call"],
        triggerKeywords: s.triggerKeywords || "",
        restMethod: s.restMethod || "GET",
        restBodyTemplate: s.restBodyTemplate || "",
        restEndpoints: s.restEndpoints || [],
    };
}

function makeRestEndpoint(preset?: "jina"): McpRestEndpointTool {
    const id = `rest_ep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (preset === "jina") {
        return {
            id,
            name: "read_url",
            method: "POST",
            url: "https://r.jina.ai/",
            description: "使用 Jina Reader 读取指定网页 URL 的正文内容",
            parameterSchema: JSON.stringify({
                type: "object",
                properties: {
                    url: { type: "string", description: "要读取的完整网页 URL" },
                },
                required: ["url"],
            }, null, 2),
        };
    }
    return {
        id,
        name: "",
        method: "POST",
        url: "",
        description: "",
        parameterSchema: '{\n  "type": "object",\n  "properties": {},\n  "required": []\n}',
    };
}

export function McpManager() {
    const { setSubpageTitle, setOverrideBack, setSubpageRightAction } = useContext(SettingsContext);
    const [servers, setServers] = useState<McpServerConfig[]>([]);
    const [characters, setCharacters] = useState<Character[]>([]);
    const [worldGroups, setWorldGroups] = useState<CharacterWorldGroup[]>([]);
    const [maxToolRounds, setMaxToolRounds] = useState(() => getMaxToolRounds());

    const [editingId, setEditingId] = useState<string | null>(null);
    const [draft, setDraft] = useState<McpServerConfig | null>(null);
    const [isNew, setIsNew] = useState(false);

    const [toolSearch, setToolSearch] = useState("");
    const [charSearch, setCharSearch] = useState("");
    const [charWorldFilter, setCharWorldFilter] = useState<string>("all");
    const [expandedRestId, setExpandedRestId] = useState<string | null>(null);
    const [showBearerToken, setShowBearerToken] = useState(false);
    const [showHeaderValue, setShowHeaderValue] = useState(false);
    const [draggingId, setDraggingId] = useState<string | null>(null);
    const [dragOverId, setDragOverId] = useState<string | null>(null);
    const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const listItemRefs = useRef<Record<string, HTMLDivElement | null>>({});
    const [testing, setTesting] = useState(false);
    const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

    useEffect(() => {
        setServers(loadMcpServers().map(hydrateServerDefaults));
        setCharacters(loadCharacters());
        setWorldGroups(loadCharacterWorldGroups());
    }, []);

    const persist = (next: McpServerConfig[]) => {
        setServers(next);
        saveMcpServers(next);
    };

    const handleMaxRoundsChange = (val: number) => {
        const clamped = Math.max(1, Math.min(20, val));
        setMaxToolRounds(clamped);
        const cur = loadChatAppSettings();
        saveChatAppSettings({ ...cur, maxToolRounds: clamped });
    };

    const openNew = () => {
        const fresh = hydrateServerDefaults({
            ...createMcpServer("", ""),
            enabled: true,
            directFetch: true,
            cacheResult: true,
        });
        setDraft(fresh);
        setEditingId(fresh.id);
        setIsNew(true);
        setToolSearch("");
        setCharSearch("");
        setCharWorldFilter("all");
        setShowBearerToken(false);
        setShowHeaderValue(false);
        setTestMessage(null);
    };

    const openEdit = (server: McpServerConfig) => {
        setDraft(hydrateServerDefaults(server));
        setEditingId(server.id);
        setIsNew(false);
        setToolSearch("");
        setCharSearch("");
        setCharWorldFilter("all");
        setShowBearerToken(false);
        setShowHeaderValue(false);
        setTestMessage(null);
    };

    const reorderServers = (fromId: string, toId: string) => {
        if (!fromId || !toId || fromId === toId) return;
        const fromIdx = servers.findIndex(s => s.id === fromId);
        const toIdx = servers.findIndex(s => s.id === toId);
        if (fromIdx < 0 || toIdx < 0) return;
        const next = [...servers];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        persist(next);
    };

    const clearLongPress = () => {
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    };

    const closeEditor = () => {
        setEditingId(null);
        setDraft(null);
        setIsNew(false);
        setTestMessage(null);
    };

    const handleSave = () => {
        if (!draft) return;
        const name = draft.name.trim() || "未命名服务";
        const isRest = (draft.connectionType || "mcp") === "rest";
        const validEndpoints = (draft.restEndpoints || []).filter(ep => ep.name.trim() && ep.url.trim());
        const url = isRest ? (validEndpoints[0]?.url.trim() || draft.url.trim()) : draft.url.trim();
        if (!isRest && !url) {
            setTestMessage({ ok: false, text: "请先填写服务 URL" });
            return;
        }
        if (isRest && validEndpoints.length === 0) {
            setTestMessage({ ok: false, text: "请至少新增 1 个 REST 工具并填写工具名与 Endpoint URL" });
            return;
        }
        const cleaned: McpServerConfig = {
            ...draft,
            name,
            url,
            restEndpoints: isRest ? validEndpoints : draft.restEndpoints,
            headers: buildHeadersFromDraft(draft),
            updatedAt: Date.now(),
        };
        const next = isNew
            ? [...servers, cleaned]
            : servers.map(s => (s.id === cleaned.id ? cleaned : s));
        persist(next);
        closeEditor();
    };

    const handleDelete = (id: string) => {
        persist(servers.filter(s => s.id !== id));
        setConfirmDeleteId(null);
        if (editingId === id) closeEditor();
    };

    const handleTestConnection = async () => {
        if (!draft) return;
        const isRest = (draft.connectionType || "mcp") === "rest";
        const candidate: McpServerConfig = {
            ...draft,
            url: draft.url.trim(),
            headers: buildHeadersFromDraft(draft),
        };
        if (isRest) {
            const firstEp = (draft.restEndpoints || []).find(ep => ep.url.trim());
            if (!firstEp) {
                setTestMessage({ ok: false, text: "请先在「REST 工具」里新增一个工具并填好 Endpoint URL" });
                return;
            }
            setTesting(true);
            setTestMessage(null);
            try {
                const headers: Record<string, string> = { ...(candidate.headers || {}) };
                let testUrl = firstEp.url.trim().replace(/\{\{\{?[^}]+\}?\}\}/g, "https://example.com");
                let body: string | undefined;
                if (firstEp.method === "POST" || firstEp.method === "PUT") {
                    headers["Content-Type"] = "application/json";
                    body = JSON.stringify({ url: "https://example.com" });
                }
                let status = 0;
                try {
                    const res = await fetch(testUrl, { method: firstEp.method, headers, body });
                    status = res.status;
                } catch {
                    const proxyRes = await fetch("/__mcp_proxy", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ url: testUrl, method: firstEp.method, headers, body }),
                    });
                    if (!proxyRes.ok) throw new Error(`代理返回 HTTP ${proxyRes.status}`);
                    const data = await proxyRes.json() as { status?: number };
                    status = data.status || 0;
                }
                const ok = status >= 200 && status < 300;
                setTestMessage({
                    ok,
                    text: ok
                        ? `REST 连线成功（${firstEp.name || firstEp.method} → HTTP ${status}）`
                        : `服务器返回 HTTP ${status}，请检查 URL 或 Bearer Token`,
                });
            } catch (err) {
                setTestMessage({
                    ok: false,
                    text: `连线失败：${err instanceof Error ? err.message : String(err)}`,
                });
            } finally {
                setTesting(false);
            }
            return;
        }

        if (!candidate.url) {
            setTestMessage({ ok: false, text: "请先填写服务 URL" });
            return;
        }
        setTesting(true);
        setTestMessage(null);
        try {
            const tools = await discoverMcpTools(candidate.url, candidate);
            setDraft(prev => {
                if (!prev) return prev;
                const existingNames = prev.enabledToolNames;
                const nextEnabled = existingNames === undefined
                    ? tools.map(t => t.name)
                    : existingNames.filter(n => tools.some(t => t.name === n));
                return {
                    ...prev,
                    discoveredTools: tools,
                    enabledToolNames: nextEnabled,
                };
            });
            setTestMessage({
                ok: true,
                text: `连线成功！自动发现 ${tools.length} 个工具`,
            });
        } catch (err) {
            setTestMessage({
                ok: false,
                text: `连线失败：${err instanceof Error ? err.message : String(err)}`,
            });
        } finally {
            setTesting(false);
        }
    };

    // Sync header title, back, and right save/add action
    useEffect(() => {
        if (draft) {
            setSubpageTitle(isNew ? "添加 MCP / API 服务" : (draft.name || "编辑服务"));
            setOverrideBack(() => closeEditor);
            setSubpageRightAction(
                "toolbox",
                <button
                    type="button"
                    onClick={handleSave}
                    className="px-3.5 py-1.5 rounded-full text-[13px] font-semibold bg-[#007AFF] text-white whitespace-nowrap shrink-0 active:opacity-80"
                >
                    保存
                </button>,
            );
        } else {
            setSubpageTitle(null);
            setOverrideBack(null);
            setSubpageRightAction(
                "toolbox",
                <button
                    type="button"
                    onClick={openNew}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[13px] font-semibold bg-[#007AFF] text-white whitespace-nowrap shrink-0 active:opacity-80"
                >
                    <Plus className="w-3.5 h-3.5" />
                    添加
                </button>,
            );
        }
        return () => {
            setSubpageTitle(null);
            setOverrideBack(null);
            setSubpageRightAction("toolbox", null);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draft, isNew, servers]);

    const filteredDiscoveredTools = useMemo(() => {
        const list = draft?.discoveredTools || [];
        const q = toolSearch.trim().toLowerCase();
        if (!q) return list;
        return list.filter(
            t => t.name.toLowerCase().includes(q) || (t.description || "").toLowerCase().includes(q),
        );
    }, [draft?.discoveredTools, toolSearch]);

    const filteredCharacters = useMemo(() => {
        const q = charSearch.trim().toLowerCase();
        return characters.filter(c => {
            if (charWorldFilter !== "all" && getCharacterWorldGroupId(c.id) !== charWorldFilter) {
                return false;
            }
            if (q && !c.name.toLowerCase().includes(q)) return false;
            return true;
        });
    }, [characters, charSearch, charWorldFilter]);

    // ── Editor View ──────────────────────────────────────────
    if (draft) {
        const discovered = draft.discoveredTools || [];
        const enabledSet = new Set(
            draft.enabledToolNames === undefined ? discovered.map(t => t.name) : draft.enabledToolNames,
        );
        const toggleToolName = (name: string) => {
            const next = new Set(enabledSet);
            if (next.has(name)) next.delete(name);
            else next.add(name);
            setDraft({ ...draft, enabledToolNames: [...next] });
        };
        const scenes = new Set<"online" | "offline" | "call">(draft.scenes || ["online", "offline", "call"]);
        const toggleScene = (scene: "online" | "offline" | "call") => {
            const next = new Set(scenes);
            if (next.has(scene)) next.delete(scene);
            else next.add(scene);
            setDraft({ ...draft, scenes: [...next] });
        };
        const allowedChars = new Set(draft.allowedCharacterIds || []);
        const toggleChar = (charId: string) => {
            const next = new Set(allowedChars);
            if (next.has(charId)) next.delete(charId);
            else next.add(charId);
            setDraft({ ...draft, allowedCharacterIds: [...next] });
        };

        return (
            <div className="space-y-4">
                {/* 1. 基本设置 */}
                <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-black/5 p-4 space-y-3 shadow-sm">
                    <div className="text-[12px] font-semibold text-neutral-500 uppercase tracking-wide">
                        基本设置
                    </div>
                    <div>
                        <div className="text-[13px] font-medium text-neutral-700 mb-1.5">连线类型</div>
                        <div className="grid grid-cols-2 gap-2">
                            {(["mcp", "rest"] as const).map(kind => (
                                <button
                                    key={kind}
                                    type="button"
                                    onClick={() => setDraft({ ...draft, connectionType: kind })}
                                    className={`py-2 rounded-xl text-[13px] font-medium border transition ${
                                        (draft.connectionType || "mcp") === kind
                                            ? "bg-[#007AFF] text-white border-[#007AFF]"
                                            : "bg-neutral-50 text-neutral-700 border-black/10"
                                    }`}
                                >
                                    {kind === "mcp" ? "MCP 标准" : "REST API"}
                                </button>
                            ))}
                        </div>
                        <p className="text-[11px] text-neutral-500 mt-1.5">
                            {(draft.connectionType || "mcp") === "mcp"
                                ? "标准 MCP Server（如 Tavily、黑匣子记忆后端），会自动 tools/list 发现工具。"
                                : "普通 HTTP 接口（GET/POST），适合尚未适配 MCP 的外部网页接口。"}
                        </p>
                    </div>

                    <div>
                        <div className="text-[12px] font-medium text-neutral-600 mb-1">名称</div>
                        <Input
                            placeholder="例如：Tavily Search / Jina Reader (read URL)"
                            value={draft.name}
                            onChange={e => setDraft({ ...draft, name: e.target.value })}
                        />
                    </div>
                    {(draft.connectionType || "mcp") === "mcp" && (
                        <div>
                            <div className="text-[12px] font-medium text-neutral-600 mb-1">服务 URL</div>
                            <Input
                                placeholder="例如：https://mcp.tavily.com/mcp/ 或 http://192.168.0.113:18764/mcp"
                                value={draft.url}
                                onChange={e => setDraft({ ...draft, url: e.target.value })}
                            />
                        </div>
                    )}
                    <div className="flex items-center justify-between pt-1">
                        <span className="text-[14px] font-medium text-neutral-800">启用此服务</span>
                        <Toggle
                            checked={draft.enabled}
                            onChange={val => setDraft({ ...draft, enabled: val })}
                        />
                    </div>
                </div>

                {/* 1.5 REST 工具列表（仅 REST API 模式显示，对齐 NJJ） */}
                {(draft.connectionType || "mcp") === "rest" && (
                    <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-black/5 p-4 space-y-3 shadow-sm">
                        <div className="flex items-center justify-between">
                            <div className="text-[12px] font-semibold text-neutral-500 uppercase tracking-wide">
                                REST 工具
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    const ep = makeRestEndpoint("jina");
                                    setDraft({
                                        ...draft,
                                        name: draft.name.trim() || "Jina Reader (read URL)",
                                        authType: draft.authType === "none" ? "bearer" : draft.authType,
                                        restEndpoints: [...(draft.restEndpoints || []), ep],
                                    });
                                    setExpandedRestId(ep.id);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-blue-50 text-[#007AFF]"
                            >
                                <Sparkles className="w-3 h-3" />
                                填入 Jina Reader
                            </button>
                        </div>
                        <p className="text-[11px] text-neutral-500">
                            每个工具对应一个 HTTP endpoint，AI 会根据描述自己决定何时调用。
                        </p>

                        <div className="space-y-2">
                            {(draft.restEndpoints || []).map(ep => {
                                const open = expandedRestId === ep.id;
                                const updateEp = (patch: Partial<McpRestEndpointTool>) => {
                                    setDraft({
                                        ...draft,
                                        restEndpoints: (draft.restEndpoints || []).map(item =>
                                            item.id === ep.id ? { ...item, ...patch } : item,
                                        ),
                                    });
                                };
                                return (
                                    <div key={ep.id} className="rounded-xl border border-black/10 bg-white overflow-hidden">
                                        <div className="flex items-center gap-2 px-3 py-2.5">
                                            <button
                                                type="button"
                                                onClick={() => setExpandedRestId(open ? null : ep.id)}
                                                className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                                            >
                                                {open ? (
                                                    <ChevronDown className="w-4 h-4 text-neutral-400 shrink-0" />
                                                ) : (
                                                    <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                                                )}
                                                <span className="text-[13px] font-semibold text-neutral-800 truncate">
                                                    {ep.name || "未命名工具"}
                                                </span>
                                                <span className="text-[11px] font-mono text-neutral-500 shrink-0">
                                                    [{ep.method}]
                                                </span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setDraft({
                                                        ...draft,
                                                        restEndpoints: (draft.restEndpoints || []).filter(item => item.id !== ep.id),
                                                    });
                                                }}
                                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-red-600 bg-red-50 shrink-0"
                                            >
                                                <Trash2 className="w-3 h-3" />
                                                移除
                                            </button>
                                        </div>

                                        {open && (
                                            <div className="px-3 pb-3 pt-2 border-t border-black/5 space-y-2.5 bg-neutral-50/60">
                                                <div className="grid grid-cols-3 gap-2">
                                                    <div className="col-span-2">
                                                        <div className="text-[11px] text-neutral-600 mb-1">工具名（英文/下划线）</div>
                                                        <Input
                                                            placeholder="如 read_url"
                                                            value={ep.name}
                                                            onChange={e => updateEp({ name: e.target.value })}
                                                        />
                                                    </div>
                                                    <div>
                                                        <div className="text-[11px] text-neutral-600 mb-1">方法</div>
                                                        <select
                                                            value={ep.method}
                                                            onChange={e => updateEp({ method: e.target.value as McpRestEndpointTool["method"] })}
                                                            className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 text-[13px]"
                                                        >
                                                            <option value="POST">POST</option>
                                                            <option value="GET">GET</option>
                                                            <option value="PUT">PUT</option>
                                                            <option value="DELETE">DELETE</option>
                                                        </select>
                                                    </div>
                                                </div>
                                                <div>
                                                    <div className="text-[11px] text-neutral-600 mb-1">Endpoint URL</div>
                                                    <Input
                                                        placeholder="例如：https://r.jina.ai/"
                                                        value={ep.url}
                                                        onChange={e => updateEp({ url: e.target.value })}
                                                    />
                                                </div>
                                                <div>
                                                    <div className="text-[11px] text-neutral-600 mb-1">工具描述（给 AI 看）</div>
                                                    <Input
                                                        placeholder="例如：读取指定网页 URL 的正文"
                                                        value={ep.description || ""}
                                                        onChange={e => updateEp({ description: e.target.value })}
                                                    />
                                                </div>
                                                <div>
                                                    <div className="text-[11px] text-neutral-600 mb-1">参数 JSON Schema</div>
                                                    <Textarea
                                                        rows={4}
                                                        className="font-mono text-[11px]"
                                                        value={ep.parameterSchema || ""}
                                                        onChange={e => updateEp({ parameterSchema: e.target.value })}
                                                    />
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        <button
                            type="button"
                            onClick={() => {
                                const ep = makeRestEndpoint();
                                setDraft({ ...draft, restEndpoints: [...(draft.restEndpoints || []), ep] });
                                setExpandedRestId(ep.id);
                            }}
                            className="w-full py-2 rounded-xl border border-dashed border-black/15 text-[13px] font-medium text-neutral-700 bg-neutral-50/70 flex items-center justify-center gap-1"
                        >
                            <Plus className="w-4 h-4" />
                            新增工具
                        </button>
                    </div>
                )}

                {/* 2. 身份验证 */}
                <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-black/5 p-4 space-y-3 shadow-sm">
                    <div className="text-[12px] font-semibold text-neutral-500 uppercase tracking-wide">
                        身份验证
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        {([
                            ["none", "无"],
                            ["bearer", "Bearer"],
                            ["header", "Header"],
                        ] as const).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() => setDraft({ ...draft, authType: key })}
                                className={`py-2 rounded-xl text-[13px] font-medium border transition ${
                                    (draft.authType || "none") === key
                                        ? "bg-[#007AFF] text-white border-[#007AFF]"
                                        : "bg-neutral-50 text-neutral-700 border-black/10"
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    {draft.authType === "bearer" && (
                        <div>
                            <div className="text-[12px] font-medium text-neutral-600 mb-1">Bearer Token</div>
                            <div className="relative">
                                <Input
                                    type={showBearerToken ? "text" : "password"}
                                    className="pr-10"
                                    placeholder="填入访问密钥（仅存本机）"
                                    value={draft.bearerToken || ""}
                                    onChange={e => setDraft({ ...draft, bearerToken: e.target.value })}
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowBearerToken(v => !v)}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-700"
                                    aria-label={showBearerToken ? "隐藏密钥" : "显示密钥"}
                                >
                                    {showBearerToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                            </div>
                        </div>
                    )}
                    {draft.authType === "header" && (
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <div className="text-[12px] font-medium text-neutral-600 mb-1">Header 名称</div>
                                <Input
                                    placeholder="如 X-API-Key"
                                    value={draft.customHeaderName || ""}
                                    onChange={e => setDraft({ ...draft, customHeaderName: e.target.value })}
                                />
                            </div>
                            <div>
                                <div className="text-[12px] font-medium text-neutral-600 mb-1">Header 值</div>
                                <div className="relative">
                                    <Input
                                        type={showHeaderValue ? "text" : "password"}
                                        className="pr-10"
                                        placeholder="密钥值"
                                        value={draft.customHeaderValue || ""}
                                        onChange={e => setDraft({ ...draft, customHeaderValue: e.target.value })}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowHeaderValue(v => !v)}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-700"
                                        aria-label={showHeaderValue ? "隐藏密钥" : "显示密钥"}
                                    >
                                        {showHeaderValue ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* 3. 模式设置与开关 */}
                <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-black/5 p-4 space-y-3 shadow-sm">
                    <div className="text-[12px] font-semibold text-neutral-500 uppercase tracking-wide">
                        模式设置
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        {([
                            ["tool", "工具"],
                            ["memory", "记忆"],
                            ["all", "全部"],
                        ] as const).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() => setDraft({ ...draft, mode: key })}
                                className={`py-2 rounded-xl text-[13px] font-medium border transition ${
                                    (draft.mode || "tool") === key
                                        ? "bg-[#007AFF] text-white border-[#007AFF]"
                                        : "bg-neutral-50 text-neutral-700 border-black/10"
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    <div className="rounded-xl bg-neutral-100/80 px-3 py-2 text-[12px] text-neutral-600">
                        {MODE_DESCRIPTIONS[draft.mode || "tool"]}
                    </div>

                    <div className="divide-y divide-black/5 pt-1">
                        <SwitchRow
                            title="注入角色身份 (_actor)"
                            checked={Boolean(draft.injectActor)}
                            onChange={v => setDraft({ ...draft, injectActor: v })}
                        />
                        <SwitchRow
                            title="每次调用前需确认（写操作用）"
                            desc="角色调用此服务的任何工具前先弹窗确认。用于发帖/开灯/删数据等写操作，只读搜索不必开。"
                            checked={Boolean(draft.requireConfirm)}
                            onChange={v => setDraft({ ...draft, requireConfirm: v })}
                        />
                        <SwitchRow
                            title="直连模式（跳过代理，连本地/盒子必开）"
                            desc="直接从手机或浏览器请求服务端，不经过中转代理。"
                            checked={draft.directFetch !== false}
                            onChange={v => setDraft({ ...draft, directFetch: v })}
                        />
                        <SwitchRow
                            title="缓存工具结果（5 分钟）"
                            desc="5 分钟内相同参数重复查询直接复用缓存，省额度提速。"
                            checked={draft.cacheResult !== false}
                            onChange={v => setDraft({ ...draft, cacheResult: v })}
                        />
                        <SwitchRow
                            title="自动储存总结"
                            checked={Boolean(draft.autoSaveSummary)}
                            onChange={v => setDraft({ ...draft, autoSaveSummary: v })}
                        />
                        <SwitchRow
                            title="自动储存原文对话"
                            desc="每累积多轮对话自动将原文推到此服务（连接外部黑匣子 MCP 时可用）。"
                            checked={Boolean(draft.autoSaveRaw)}
                            onChange={v => setDraft({ ...draft, autoSaveRaw: v })}
                        />
                    </div>
                </div>

                {/* 4. 工具调用限制与开放清单 */}
                <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-black/5 p-4 space-y-3 shadow-sm">
                    <div className="text-[12px] font-semibold text-neutral-500 uppercase tracking-wide">
                        工具调用限制
                    </div>
                    <div>
                        <div className="text-[12px] font-medium text-neutral-600 mb-1">单次回复最多调用几个工具</div>
                        <Input
                            type="number"
                            min={0}
                            placeholder="留空 = 不限（建议填 2 或 3）"
                            value={draft.maxCallsPerReply ? String(draft.maxCallsPerReply) : ""}
                            onChange={e => {
                                const n = parseInt(e.target.value, 10);
                                setDraft({ ...draft, maxCallsPerReply: Number.isFinite(n) && n > 0 ? n : undefined });
                            }}
                        />
                        <p className="text-[11px] text-neutral-500 mt-1">
                            角色一次回复里最多能调用这个服务的几个工具，超过的不会执行，角色会直接用已拿到的结果回复。
                        </p>
                    </div>
                    <div>
                        <div className="text-[12px] font-medium text-neutral-600 mb-1">单个工具结果最多几个字</div>
                        <Input
                            type="number"
                            min={0}
                            placeholder="留空 = 默认 2000 字"
                            value={draft.maxResultChars ? String(draft.maxResultChars) : ""}
                            onChange={e => {
                                const n = parseInt(e.target.value, 10);
                                setDraft({ ...draft, maxResultChars: Number.isFinite(n) && n > 0 ? n : undefined });
                            }}
                        />
                        <p className="text-[11px] text-neutral-500 mt-1">
                            超过这个字数会自动截断，防止一次返回几万字撑爆上下文或卡死手机。
                        </p>
                    </div>

                    {(draft.connectionType || "mcp") === "mcp" && (
                        <div className="pt-2 space-y-2">
                            <div className="flex items-center justify-between">
                                <div className="text-[13px] font-medium text-neutral-800">开放给角色的工具</div>
                                <span className="text-[12px] text-neutral-500">
                                    已开放 {enabledSet.size} / {discovered.length}
                                </span>
                            </div>
                            <p className="text-[11px] text-neutral-500">
                                只有勾选的工具会发给 AI。工具很多时只留常用的几个，角色不会乱调，也更省 token。
                            </p>
                            {discovered.length > 0 ? (
                                <>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setDraft({ ...draft, enabledToolNames: discovered.map(t => t.name) })}
                                            className="px-2.5 py-1 rounded-lg text-[12px] bg-neutral-100 text-neutral-700"
                                        >
                                            全选
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setDraft({ ...draft, enabledToolNames: [] })}
                                            className="px-2.5 py-1 rounded-lg text-[12px] bg-neutral-100 text-neutral-700"
                                        >
                                            全不选
                                        </button>
                                        <div className="relative flex-1">
                                            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                            <input
                                                type="text"
                                                value={toolSearch}
                                                onChange={e => setToolSearch(e.target.value)}
                                                placeholder="搜索工具名或说明"
                                                className="w-full rounded-lg border border-black/10 bg-white pl-7 pr-2.5 py-1 text-[12px]"
                                            />
                                        </div>
                                    </div>
                                    <div className="max-h-56 overflow-y-auto rounded-xl border border-black/10 divide-y divide-black/5 bg-white">
                                        {filteredDiscoveredTools.map(tool => {
                                            const checked = enabledSet.has(tool.name);
                                            return (
                                                <label
                                                    key={tool.name}
                                                    className={`flex items-start gap-2.5 px-3 py-2 cursor-pointer ${
                                                        checked ? "bg-blue-50/60" : ""
                                                    }`}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={checked}
                                                        onChange={() => toggleToolName(tool.name)}
                                                        className="mt-1 accent-[#007AFF]"
                                                    />
                                                    <div className="min-w-0 flex-1">
                                                        <div className="text-[13px] font-semibold text-neutral-800 break-all">
                                                            {tool.name}
                                                        </div>
                                                        {tool.description && (
                                                            <div className="text-[11px] text-neutral-500 line-clamp-2">
                                                                {tool.description}
                                                            </div>
                                                        )}
                                                    </div>
                                                </label>
                                            );
                                        })}
                                    </div>
                                </>
                            ) : (
                                <div className="rounded-xl bg-neutral-100/70 px-3 py-3 text-[12px] text-neutral-500 text-center">
                                    尚未拉取工具清单，点击底部「测试连线」即可自动发现。
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* 5. 执行范围、使用场景、触发关键字 */}
                <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-black/5 p-4 space-y-3 shadow-sm">
                    <div className="text-[12px] font-semibold text-neutral-500 uppercase tracking-wide">
                        执行范围与触发条件
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        {([
                            ["all", "全部角色"],
                            ["characters", "指定角色"],
                        ] as const).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() => setDraft({ ...draft, scope: key })}
                                className={`py-2 rounded-xl text-[13px] font-medium border transition ${
                                    (draft.scope || "all") === key
                                        ? "bg-[#007AFF] text-white border-[#007AFF]"
                                        : "bg-neutral-50 text-neutral-700 border-black/10"
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    {draft.scope === "characters" && (
                        <div className="rounded-xl border border-black/10 bg-white p-2.5 space-y-2">
                            <div className="relative">
                                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                <input
                                    type="text"
                                    value={charSearch}
                                    onChange={e => setCharSearch(e.target.value)}
                                    placeholder="搜索角色"
                                    className="w-full rounded-lg bg-neutral-100 pl-7 pr-2.5 py-1.5 text-[12px]"
                                />
                            </div>
                            {worldGroups.length > 0 && (
                                <div className="flex gap-1.5 overflow-x-auto pb-1">
                                    <button
                                        type="button"
                                        onClick={() => setCharWorldFilter("all")}
                                        className={`px-2.5 py-1 rounded-full text-[11px] shrink-0 ${
                                            charWorldFilter === "all"
                                                ? "bg-neutral-800 text-white"
                                                : "bg-neutral-100 text-neutral-600"
                                        }`}
                                    >
                                        全部 {characters.length}
                                    </button>
                                    {worldGroups.map(g => (
                                        <button
                                            key={g.id}
                                            type="button"
                                            onClick={() => setCharWorldFilter(g.id)}
                                            className={`px-2.5 py-1 rounded-full text-[11px] shrink-0 ${
                                                charWorldFilter === g.id
                                                    ? "bg-neutral-800 text-white"
                                                    : "bg-neutral-100 text-neutral-600"
                                            }`}
                                        >
                                            {g.name}
                                        </button>
                                    ))}
                                </div>
                            )}
                            <div className="max-h-40 overflow-y-auto divide-y divide-black/5">
                                {filteredCharacters.map(ch => {
                                    const checked = allowedChars.has(ch.id);
                                    return (
                                        <label
                                            key={ch.id}
                                            className={`flex items-center gap-2.5 px-2 py-2 cursor-pointer rounded-lg ${
                                                checked ? "bg-blue-50/70" : ""
                                            }`}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() => toggleChar(ch.id)}
                                                className="accent-[#007AFF]"
                                            />
                                            <span className="text-[13px] font-medium text-neutral-800 flex-1 truncate">
                                                {ch.name}
                                            </span>
                                            {checked && <Check className="w-3.5 h-3.5 text-[#007AFF]" />}
                                        </label>
                                    );
                                })}
                                {filteredCharacters.length === 0 && (
                                    <div className="text-[12px] text-neutral-400 text-center py-3">没有匹配的角色</div>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="pt-1 space-y-2">
                        <div className="text-[13px] font-medium text-neutral-800">使用场景</div>
                        <p className="text-[11px] text-neutral-500">
                            没勾选的场景不会查它的记忆库，也不会调用它的工具。
                        </p>
                        {([
                            ["online", "线上聊天（单聊 / 群聊）"],
                            ["offline", "线下（此时此刻 / 多人剧场）"],
                            ["call", "电话（语音 / 视频 / 群通话）"],
                        ] as const).map(([key, label]) => (
                            <label key={key} className="flex items-center gap-2.5 text-[13px] text-neutral-800 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={scenes.has(key)}
                                    onChange={() => toggleScene(key)}
                                    className="accent-[#007AFF]"
                                />
                                <span>{label}</span>
                            </label>
                        ))}
                    </div>

                    <div className="pt-1">
                        <div className="text-[12px] font-medium text-neutral-600 mb-1">触发关键字</div>
                        <Textarea
                            rows={2}
                            placeholder="例如：news, 新闻, 最近, 今天（逗号或换行分隔；留空则永远触发）"
                            value={draft.triggerKeywords || ""}
                            onChange={e => setDraft({ ...draft, triggerKeywords: e.target.value })}
                        />
                    </div>
                </div>

                {/* 6. 测试连线 & 删除 */}
                <div className="space-y-2.5 pb-4">
                    {testMessage && (
                        <div
                            className={`rounded-xl px-3.5 py-2.5 text-[12px] ${
                                testMessage.ok
                                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    : "bg-red-50 text-red-700 border border-red-200"
                            }`}
                        >
                            {testMessage.text}
                        </div>
                    )}
                    <button
                        type="button"
                        disabled={testing}
                        onClick={handleTestConnection}
                        className="w-full py-2.5 rounded-2xl bg-white/90 border border-black/10 text-[14px] font-semibold text-neutral-800 flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-60 shadow-sm"
                    >
                        <RefreshCw className={`w-4 h-4 ${testing ? "animate-spin" : ""}`} />
                        {testing ? "正在连线并拉取工具..." : "测试连线并拉取工具"}
                    </button>

                    {!isNew && (
                        <button
                            type="button"
                            onClick={() => setConfirmDeleteId(draft.id)}
                            className="w-full py-2.5 rounded-2xl bg-red-50/90 border border-red-200/70 text-[13px] font-medium text-red-600 flex items-center justify-center gap-1.5"
                        >
                            <Trash2 className="w-4 h-4" />
                            删除此服务
                        </button>
                    )}
                </div>

                {confirmDeleteId && (
                    <ConfirmDialog
                        title="删除 MCP 服务"
                        message="确定删除这个服务配置吗？删除后不会影响对方服务器上的数据。"
                        confirmLabel="删除"
                        variant="danger"
                        onCancel={() => setConfirmDeleteId(null)}
                        onConfirm={() => handleDelete(confirmDeleteId)}
                    />
                )}
            </div>
        );
    }

    // ── List View ────────────────────────────────────────────
    return (
        <div className="space-y-4">
            {/* 全局工具轮数上限 */}
            <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-black/5 p-4 shadow-sm flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-neutral-800">单次对话最多工具轮数</div>
                    <div className="text-[11px] text-neutral-500 mt-0.5">
                        控制所有工具加起来每轮最多连续调用几次，防止 AI 抽风连调
                    </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <button
                        type="button"
                        onClick={() => handleMaxRoundsChange(maxToolRounds - 1)}
                        className="w-7 h-7 rounded-full bg-neutral-100 text-neutral-700 font-bold"
                    >
                        -
                    </button>
                    <span className="w-6 text-center text-[14px] font-semibold text-neutral-800">
                        {maxToolRounds}
                    </span>
                    <button
                        type="button"
                        onClick={() => handleMaxRoundsChange(maxToolRounds + 1)}
                        className="w-7 h-7 rounded-full bg-neutral-100 text-neutral-700 font-bold"
                    >
                        +
                    </button>
                </div>
            </div>

            {/* 服务列表 */}
            {servers.length === 0 ? (
                <div className="rounded-2xl bg-white/75 backdrop-blur-md border border-black/5 p-8 text-center space-y-3 shadow-sm">
                    <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#007AFF] flex items-center justify-center mx-auto">
                        <Plug className="w-6 h-6" />
                    </div>
                    <div className="text-[15px] font-semibold text-neutral-800">还没有添加 MCP 服务</div>
                    <p className="text-[12px] text-neutral-500 max-w-xs mx-auto">
                        可接入 Tavily 搜索、自建黑匣子记忆库、健康 MCP 或普通 REST API。专属判断模型可在「设置 → API 绑定 → MCP 工具专属 API」中指定。
                    </p>
                    <button
                        type="button"
                        onClick={openNew}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#007AFF] text-white text-[13px] font-semibold"
                    >
                        <Plus className="w-4 h-4" />
                        添加第一个服务
                    </button>
                </div>
            ) : (
                <div className="space-y-2.5">
                    {servers.length > 1 && (
                        <div className="text-[11px] text-neutral-400 px-1">
                            长按卡片或拖动左侧把手可调整服务顺序
                        </div>
                    )}
                    {servers.map(s => {
                        const total = s.discoveredTools?.length || 0;
                        const openCount = s.enabledToolNames === undefined ? total : s.enabledToolNames.length;
                        const modeLabel = s.mode === "memory" ? "记忆" : s.mode === "all" ? "全部" : "工具";
                        const isDragging = draggingId === s.id;
                        const isDragOver = dragOverId === s.id && draggingId && draggingId !== s.id;
                        return (
                            <div
                                key={s.id}
                                ref={el => { listItemRefs.current[s.id] = el; }}
                                draggable
                                onDragStart={e => {
                                    setDraggingId(s.id);
                                    e.dataTransfer.effectAllowed = "move";
                                    e.dataTransfer.setData("text/plain", s.id);
                                }}
                                onDragOver={e => {
                                    e.preventDefault();
                                    if (draggingId && draggingId !== s.id) {
                                        setDragOverId(s.id);
                                    }
                                }}
                                onDrop={e => {
                                    e.preventDefault();
                                    const fromId = draggingId || e.dataTransfer.getData("text/plain");
                                    reorderServers(fromId, s.id);
                                    setDraggingId(null);
                                    setDragOverId(null);
                                }}
                                onDragEnd={() => {
                                    setDraggingId(null);
                                    setDragOverId(null);
                                }}
                                onTouchStart={() => {
                                    clearLongPress();
                                    longPressTimerRef.current = setTimeout(() => {
                                        setDraggingId(s.id);
                                        if (typeof navigator !== "undefined" && "vibrate" in navigator) {
                                            try { navigator.vibrate(20); } catch { /* ignore */ }
                                        }
                                    }, 320);
                                }}
                                onTouchMove={e => {
                                    if (draggingId !== s.id) {
                                        clearLongPress();
                                        return;
                                    }
                                    e.preventDefault();
                                    const touchY = e.touches[0]?.clientY;
                                    if (touchY === undefined) return;
                                    for (const candidate of servers) {
                                        const el = listItemRefs.current[candidate.id];
                                        if (!el) continue;
                                        const rect = el.getBoundingClientRect();
                                        if (touchY >= rect.top && touchY <= rect.bottom) {
                                            if (candidate.id !== s.id) {
                                                setDragOverId(candidate.id);
                                            }
                                            break;
                                        }
                                    }
                                }}
                                onTouchEnd={() => {
                                    clearLongPress();
                                    if (draggingId === s.id && dragOverId && dragOverId !== s.id) {
                                        reorderServers(s.id, dragOverId);
                                    }
                                    setDraggingId(null);
                                    setDragOverId(null);
                                }}
                                onTouchCancel={() => {
                                    clearLongPress();
                                    setDraggingId(null);
                                    setDragOverId(null);
                                }}
                                className={`rounded-2xl bg-white/85 backdrop-blur-md border p-3.5 shadow-sm flex items-center gap-2.5 transition ${
                                    isDragging
                                        ? "opacity-70 scale-[1.02] border-[#007AFF] shadow-md"
                                        : isDragOver
                                            ? "border-[#007AFF] ring-2 ring-[#007AFF]/20"
                                            : "border-black/5"
                                }`}
                            >
                                <div
                                    className="text-neutral-300 cursor-grab active:cursor-grabbing shrink-0 touch-none"
                                    title="长按或拖动排序"
                                >
                                    <GripVertical className="w-4 h-4" />
                                </div>
                                <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#007AFF] flex items-center justify-center shrink-0">
                                    <Wrench className="w-5 h-5" />
                                </div>
                                <button
                                    type="button"
                                    onClick={() => openEdit(s)}
                                    className="min-w-0 flex-1 text-left"
                                >
                                    <div className="flex items-center gap-1.5">
                                        <span className="text-[14px] font-semibold text-neutral-900 truncate">
                                            {s.name || "未命名服务"}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-neutral-100 text-neutral-600 shrink-0">
                                            {(s.connectionType || "mcp") === "rest" ? "REST" : modeLabel}
                                        </span>
                                        {s.maxCallsPerReply ? (
                                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-amber-50 text-amber-700 shrink-0">
                                                限 {s.maxCallsPerReply} 次
                                            </span>
                                        ) : null}
                                    </div>
                                    <div className="text-[11px] text-neutral-500 truncate mt-0.5">{s.url}</div>
                                    <div className="text-[11px] text-neutral-400 mt-0.5">
                                        {(s.connectionType || "mcp") === "mcp"
                                            ? `已开放 ${openCount}/${total} 个工具`
                                            : `${s.restEndpoints?.length || 0} 个 REST 工具`}
                                        {" · "}
                                        {s.scope === "characters"
                                            ? `指定 ${s.allowedCharacterIds?.length || 0} 位角色`
                                            : "全部角色"}
                                    </div>
                                </button>
                                <Toggle
                                    checked={s.enabled}
                                    onChange={val => {
                                        persist(servers.map(item => (item.id === s.id ? { ...item, enabled: val } : item)));
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={() => openEdit(s)}
                                    className="p-1 text-neutral-400"
                                    aria-label="编辑"
                                >
                                    <ChevronRight className="w-4 h-4" />
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}

            <div className="rounded-xl bg-amber-50/70 border border-amber-200/60 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-amber-800">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                    已隐藏底座自带的冗余内置工具。如需为 MCP 工具判断绑定独立模型，请前往「设置 → API 绑定 → MCP 工具专属 API」。
                </span>
            </div>
        </div>
    );
}

function SwitchRow({
    title,
    desc,
    checked,
    onChange,
}: {
    title: string;
    desc?: string;
    checked: boolean;
    onChange: (v: boolean) => void;
}) {
    return (
        <div className="py-2.5 flex items-start justify-between gap-3">
            <div className="min-w-0">
                <div className="text-[13px] font-medium text-neutral-800">{title}</div>
                {desc && <div className="text-[11px] text-neutral-500 mt-0.5 leading-relaxed">{desc}</div>}
            </div>
            <div className="shrink-0 pt-0.5">
                <Toggle checked={checked} onChange={onChange} />
            </div>
        </div>
    );
}
