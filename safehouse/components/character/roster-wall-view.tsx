"use client";

// components/character/roster-wall-view.tsx — 简洁白底点阵「档案墙」双向关系网络（可拖动头像 + 底部切换 User 面具）

import { useMemo, useRef, useState } from "react";
import { Focus, Minus, Plus, UserPlus, X } from "lucide-react";
import type { Character } from "@/lib/character-types";
import type { CharacterWorldGroup } from "@/lib/character-world-storage";
import { getCharacterWorldGroupId } from "@/lib/character-world-storage";
import { isNpcCharacter } from "@/lib/character-tier";
import { loadUserIdentities, resolveUserIdentity } from "@/lib/settings-storage";
import { PageShell } from "@/components/ui/page-shell";
import {
    deleteRosterRelation,
    loadRosterRelations,
    resolveRosterUserNodeId,
    ROSTER_USER_NODE_ID,
    upsertRosterRelation,
    type RosterRelationEdge,
} from "@/lib/roster-relations-store";

type RosterWallViewProps = {
    characters: Character[];
    worldGroups: CharacterWorldGroup[];
    onClose: () => void;
};

type Point = { x: number; y: number };

const CANVAS_W = 380;
const CANVAS_H = 540;
const CX = CANVAS_W / 2;
const CY = CANVAS_H / 2 - 20;

export function RosterWallView({ characters, worldGroups, onClose }: RosterWallViewProps) {
    const identities = useMemo<Array<{ id: string; name: string; avatarUrl?: string }>>(() => {
        const list = loadUserIdentities();
        if (list.length > 0) return list;
        const fallback = resolveUserIdentity();
        return fallback ? [fallback] : [{ id: "default", name: "我" }];
    }, []);

    const [activeMaskId, setActiveMaskId] = useState<string>(identities[0]?.id || "default");
    const [selectedGroup, setSelectedGroup] = useState<string>("all");
    const [edges, setEdges] = useState<RosterRelationEdge[]>(() => loadRosterRelations());
    const [zoom, setZoom] = useState<number>(1);
    const [positions, setPositions] = useState<Record<string, Point>>({});
    const [showEditor, setShowEditor] = useState(false);
    const [fromId, setFromId] = useState<string>(ROSTER_USER_NODE_ID);
    const [toId, setToId] = useState<string>(characters[0]?.id || "");
    const [label, setLabel] = useState("");
    const [reverseLabel, setReverseLabel] = useState("");
    const [editingEdge, setEditingEdge] = useState<RosterRelationEdge | null>(null);

    const dragRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);

    const activeMask = identities.find((m) => m.id === activeMaskId) || identities[0];
    const activeUserNodeId = resolveRosterUserNodeId(activeMaskId);

    const visibleCharacters = useMemo(() => {
        if (selectedGroup === "all") return characters;
        return characters.filter((c) => getCharacterWorldGroupId(c.id) === selectedGroup);
    }, [characters, selectedGroup]);

    const getDefaultPos = (id: string, idx: number, total: number): Point => {
        if (id === activeUserNodeId) return { x: CX, y: CY };
        const angle = (Math.PI * 2 * idx) / Math.max(1, total) - Math.PI / 2;
        const rx = total > 6 && idx % 2 === 1 ? 142 : 118;
        const ry = total > 6 && idx % 2 === 1 ? 185 : 148;
        return {
            x: Math.round(CX + Math.cos(angle) * rx),
            y: Math.round(CY + Math.sin(angle) * ry),
        };
    };

    const nodes = useMemo(() => {
        const list = [
            {
                id: activeUserNodeId,
                name: `我 (${activeMask?.name || "我"})`,
                avatar: activeMask?.avatarUrl || undefined,
                isUser: true,
                pos: positions[activeUserNodeId] || { x: CX, y: CY },
            },
        ];
        visibleCharacters.forEach((ch, idx) => {
            list.push({
                id: ch.id,
                name: ch.name,
                avatar: ch.avatar || undefined,
                isUser: false,
                pos: positions[ch.id] || getDefaultPos(ch.id, idx, visibleCharacters.length),
            });
        });
        return list;
    }, [activeUserNodeId, activeMask, visibleCharacters, positions]);

    const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

    const visibleEdges = useMemo(
        () => edges.filter((e) => nodeMap.has(e.fromId) && nodeMap.has(e.toId)),
        [edges, nodeMap]
    );

    const handlePointerDownNode = (e: React.PointerEvent, id: string, current: Point) => {
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        dragRef.current = { id, startX: e.clientX, startY: e.clientY, origX: current.x, origY: current.y };
    };

    const handlePointerMoveNode = (e: React.PointerEvent) => {
        const drag = dragRef.current;
        if (!drag) return;
        const dx = (e.clientX - drag.startX) / zoom;
        const dy = (e.clientY - drag.startY) / zoom;
        setPositions((prev) => ({
            ...prev,
            [drag.id]: {
                x: Math.max(36, Math.min(CANVAS_W - 36, Math.round(drag.origX + dx))),
                y: Math.max(36, Math.min(CANVAS_H - 36, Math.round(drag.origY + dy))),
            },
        }));
    };

    const handlePointerUpNode = () => {
        dragRef.current = null;
    };

    const allOptions = useMemo(
        () => [
            { id: activeUserNodeId, name: `我 (${activeMask?.name || "我"})` },
            ...characters.map((c) => ({ id: c.id, name: `${c.name}${isNpcCharacter(c) ? " (NPC)" : ""}` })),
        ],
        [activeUserNodeId, activeMask, characters]
    );

    const openAddRelation = () => {
        setFromId(activeUserNodeId);
        setToId(visibleCharacters[0]?.id || characters[0]?.id || "");
        setLabel("");
        setReverseLabel("");
        setShowEditor(true);
    };

    const handleSaveEdge = () => {
        if (!fromId || !toId || fromId === toId || !label.trim()) return;
        let next = upsertRosterRelation(fromId, toId, label.trim());
        if (reverseLabel.trim()) next = upsertRosterRelation(toId, fromId, reverseLabel.trim());
        setEdges(next);
        setShowEditor(false);
    };

    return (
        <div className="roster-wall-root fixed inset-0 z-50 bg-white">
            <PageShell
                title="档案墙 (NETWORK)"
                onBack={onClose}
                rightAction={
                    <button
                        type="button"
                        onClick={openAddRelation}
                        className="p-2 rounded-full text-slate-700 hover:bg-slate-100 active:bg-slate-200/70"
                        title="添加双向关系"
                        aria-label="添加双向关系"
                    >
                        <UserPlus className="w-[19px] h-[19px]" />
                    </button>
                }
            >
                <div className="relative w-full h-full flex flex-col overflow-hidden bg-white">
                    {/* 分组轻筛选栏 */}
                    {worldGroups.length > 0 && (
                        <div className="shrink-0 flex items-center gap-1.5 px-3 py-2 border-b border-slate-100 bg-white/90 overflow-x-auto">
                            <button
                                type="button"
                                onClick={() => setSelectedGroup("all")}
                                className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium shrink-0 ${selectedGroup === "all" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}`}
                            >
                                全部
                            </button>
                            {worldGroups.map((g) => (
                                <button
                                    key={g.id}
                                    type="button"
                                    onClick={() => setSelectedGroup(g.id)}
                                    className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium shrink-0 ${selectedGroup === g.id ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}`}
                                >
                                    {g.name}
                                </button>
                            ))}
                        </div>
                    )}

                    {/* 白底点阵可拖动画布 */}
                    <div
                        className="roster-wall-canvas relative flex-1 overflow-auto flex items-center justify-center"
                        style={{
                            backgroundColor: "#fafbfc",
                            backgroundImage: "radial-gradient(#d5dae3 1.2px, transparent 1.2px)",
                            backgroundSize: "18px 18px",
                        }}
                    >
                        {/* 右上角缩放小浮条 */}
                        <div className="absolute right-3 top-3 z-30 flex flex-col items-center gap-1.5">
                            <div className="flex flex-col bg-white/95 rounded-2xl border border-slate-200/80 shadow-md overflow-hidden divide-y divide-slate-100">
                                <button type="button" onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.15).toFixed(2)))} className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-50" aria-label="放大">
                                    <Plus className="w-4 h-4" />
                                </button>
                                <button type="button" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))} className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-50" aria-label="缩小">
                                    <Minus className="w-4 h-4" />
                                </button>
                                <button type="button" onClick={() => { setZoom(1); setPositions({}); }} className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-50" title="重置布局" aria-label="重置布局">
                                    <Focus className="w-4 h-4" />
                                </button>
                            </div>
                            <span className="px-2 py-0.5 rounded-full bg-white/90 border border-slate-200/70 text-[10.5px] font-mono text-slate-500 shadow-sm">
                                {Math.round(zoom * 100)}%
                            </span>
                        </div>

                        <div
                            className="roster-wall-board relative shrink-0"
                            style={{ width: CANVAS_W, height: CANVAS_H, transform: `scale(${zoom})`, transformOrigin: "center center" }}
                        >
                            {/* 细虚线连线层 */}
                            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}>
                                {visibleEdges.map((edge) => {
                                    const a = nodeMap.get(edge.fromId)?.pos;
                                    const b = nodeMap.get(edge.toId)?.pos;
                                    if (!a || !b) return null;
                                    const hasRev = visibleEdges.some((o) => o.fromId === edge.toId && o.toId === edge.fromId);
                                    const dx = b.x - a.x;
                                    const dy = b.y - a.y;
                                    const dist = Math.hypot(dx, dy) || 1;
                                    const offset = hasRev ? 14 : 0;
                                    const mx = (a.x + b.x) / 2 + (-dy / dist) * offset;
                                    const my = (a.y + b.y) / 2 + (dx / dist) * offset;
                                    return (
                                        <path
                                            key={edge.id}
                                            d={`M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`}
                                            fill="none"
                                            stroke="#cbd5e1"
                                            strokeWidth="1.3"
                                            strokeDasharray={edge.fromId === activeUserNodeId || edge.toId === activeUserNodeId ? undefined : "5 4"}
                                        />
                                    );
                                })}
                            </svg>

                            {/* 白色圆角关系小标签（双向时沿连线错开位置，避免竖向重叠） */}
                            {visibleEdges.map((edge) => {
                                const a = nodeMap.get(edge.fromId)?.pos;
                                const b = nodeMap.get(edge.toId)?.pos;
                                if (!a || !b) return null;
                                const hasRev = visibleEdges.some((o) => o.fromId === edge.toId && o.toId === edge.fromId);
                                const dx = b.x - a.x;
                                const dy = b.y - a.y;
                                const dist = Math.hypot(dx, dy) || 1;
                                const offset = hasRev ? 14 : 0;
                                const cx = (a.x + b.x) / 2 + (-dy / dist) * offset;
                                const cy = (a.y + b.y) / 2 + (dx / dist) * offset;
                                // 双向时各停在距发起方 36% 处（反向边即落在 64% 处），自然上下/斜向错开
                                const t = hasRev ? 0.36 : 0.5;
                                const inv = 1 - t;
                                const mx = inv * inv * a.x + 2 * inv * t * cx + t * t * b.x;
                                const my = inv * inv * a.y + 2 * inv * t * cy + t * t * b.y;
                                return (
                                    <button
                                        key={`lbl_${edge.id}`}
                                        type="button"
                                        onClick={() => setEditingEdge(edge)}
                                        style={{ left: mx, top: my }}
                                        className="roster-wall-edge-label absolute -translate-x-1/2 -translate-y-1/2 z-10 px-2.5 py-0.5 rounded-full bg-white/95 border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.06)] text-[10.5px] text-slate-600 hover:border-slate-400 whitespace-nowrap"
                                    >
                                        {edge.label}
                                    </button>
                                );
                            })}

                            {/* 可拖动头像节点 */}
                            {nodes.map((node) => (
                                <div
                                    key={node.id}
                                    onPointerDown={(e) => handlePointerDownNode(e, node.id, node.pos)}
                                    onPointerMove={handlePointerMoveNode}
                                    onPointerUp={handlePointerUpNode}
                                    onPointerCancel={handlePointerUpNode}
                                    style={{ left: node.pos.x, top: node.pos.y, touchAction: "none" }}
                                    className={`roster-wall-node absolute -translate-x-1/2 -translate-y-1/2 z-20 flex flex-col items-center select-none cursor-grab active:cursor-grabbing ${
                                        node.isUser ? "roster-wall-node-user" : ""
                                    }`}
                                >
                                    <div
                                        className={`rounded-full overflow-hidden border-2 border-white shadow-md bg-slate-100 flex items-center justify-center ${
                                            node.isUser ? "w-14 h-14 ring-2 ring-slate-900/15" : "w-11 h-11"
                                        }`}
                                    >
                                        {node.avatar ? (
                                            <img src={node.avatar} alt={node.name} draggable={false} className="w-full h-full object-cover pointer-events-none" />
                                        ) : (
                                            <span className="text-[13px] font-semibold text-slate-500">{node.name.slice(0, 1)}</span>
                                        )}
                                    </div>
                                    <span
                                        className={`mt-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium max-w-[96px] truncate shadow-sm ${
                                            node.isUser
                                                ? "bg-slate-900 text-white"
                                                : "bg-white/95 border border-slate-200/80 text-slate-700"
                                        }`}
                                    >
                                        {node.name}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* 底部 User 面具切换条（按面具切换各自关系网） */}
                    <div className="shrink-0 px-3 py-2.5 bg-white/95 border-t border-slate-200/70">
                        <div className="flex items-center gap-3 overflow-x-auto pb-0.5">
                            {identities.map((mask) => {
                                const active = mask.id === activeMaskId;
                                return (
                                    <button
                                        key={mask.id}
                                        type="button"
                                        onClick={() => { setActiveMaskId(mask.id); setPositions({}); }}
                                        className="flex flex-col items-center shrink-0 group"
                                    >
                                        <div
                                            className={`w-11 h-11 rounded-full overflow-hidden border-2 transition-all bg-slate-100 flex items-center justify-center ${
                                                active ? "border-slate-900 scale-105 shadow-md" : "border-white opacity-70 hover:opacity-100 shadow-sm"
                                            }`}
                                        >
                                            {mask.avatarUrl ? (
                                                <img src={mask.avatarUrl} alt={mask.name} className="w-full h-full object-cover" />
                                            ) : (
                                                <span className="text-[12px] font-semibold text-slate-500">{(mask.name || "我").slice(0, 1)}</span>
                                            )}
                                        </div>
                                        <span
                                            className={`mt-1 px-2 py-0.5 rounded-full text-[10px] max-w-[76px] truncate ${
                                                active ? "bg-slate-900 text-white font-medium" : "bg-slate-100 text-slate-600"
                                            }`}
                                        >
                                            我 ({mask.name || "我"})
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            </PageShell>

            {/* 添加双向关系弹窗 */}
            {showEditor && (
                <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={() => setShowEditor(false)}>
                    <div className="w-full max-w-sm bg-white rounded-2xl p-4 space-y-3 shadow-xl" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between">
                            <div className="text-[15px] font-semibold text-slate-800">添加双向关系</div>
                            <button type="button" onClick={() => setShowEditor(false)} className="text-slate-400"><X className="w-4 h-4" /></button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="text-[11px] text-slate-500">角色 A</label>
                                <select value={fromId} onChange={(e) => setFromId(e.target.value)} className="w-full mt-0.5 text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5">
                                    {allOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="text-[11px] text-slate-500">角色 B</label>
                                <select value={toId} onChange={(e) => setToId(e.target.value)} className="w-full mt-0.5 text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5">
                                    {allOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                                </select>
                            </div>
                        </div>
                        <div>
                            <label className="text-[11.5px] text-slate-500">A → B 的关系</label>
                            <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="例如：朋友 / 搭档" className="w-full mt-0.5 text-[13px] bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5" />
                        </div>
                        <div>
                            <label className="text-[11.5px] text-slate-500">B → A 的反向关系（可选）</label>
                            <input type="text" value={reverseLabel} onChange={(e) => setReverseLabel(e.target.value)} placeholder="例如：兄弟 / 前辈" className="w-full mt-0.5 text-[13px] bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5" />
                        </div>
                        <div className="flex gap-2 pt-1">
                            <button type="button" onClick={() => setShowEditor(false)} className="flex-1 py-2 rounded-xl bg-slate-100 text-slate-600 text-[13px]">取消</button>
                            <button type="button" disabled={!label.trim() || fromId === toId} onClick={handleSaveEdge} className="flex-1 py-2 rounded-xl bg-slate-900 text-white text-[13px] font-medium disabled:opacity-40">保存</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 单条关系查看/删除弹窗 */}
            {editingEdge && (
                <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={() => setEditingEdge(null)}>
                    <div className="w-full max-w-xs bg-white rounded-2xl p-4 space-y-3 shadow-xl" onClick={(e) => e.stopPropagation()}>
                        <div className="text-[14px] font-semibold text-slate-800">关系详情</div>
                        <div className="text-[13px] text-slate-600">
                            {nodeMap.get(editingEdge.fromId)?.name} → <span className="font-semibold text-slate-900">{editingEdge.label}</span> → {nodeMap.get(editingEdge.toId)?.name}
                        </div>
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setEditingEdge(null)} className="flex-1 py-2 rounded-xl bg-slate-100 text-slate-600 text-[12.5px]">关闭</button>
                            <button type="button" onClick={() => { setEdges(deleteRosterRelation(editingEdge.id)); setEditingEdge(null); }} className="flex-1 py-2 rounded-xl bg-rose-500 text-white text-[12.5px]">删除</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
