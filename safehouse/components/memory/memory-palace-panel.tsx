"use client";

import { LocalPanel } from "@/features/memory/LocalPanel";
import { BackupPanel, markExport } from "@/features/memory/BackupPanel";

import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { Search, Plus, Lock, Snowflake, CheckCircle2, History, Edit3, RotateCcw, Link2, Check, X, Sparkles, Moon, Download, Upload } from "lucide-react";
import type { MemoryEntry } from "@/lib/memory-types";
import {
    PALACE_LAYER_META,
    PALACE_LAYER_ORDER,
    PALACE_STATUS_META,
    PALACE_STATUS_ORDER,
    applyDreamProposal,
    applyOrganizeProposal,
    buildBlackBoxBundle,
    createPalaceMemory,
    editPalaceMemory,
    filterPalaceEntries,
    importBlackBoxBundleText,
    palaceLayerOf,
    palaceLinksOf,
    palaceStatusOf,
    palaceVersionsOf,
    proposeDreamReview,
    proposeFirstPersonOrganize,
    restorePalaceVersion,
    setPalaceLayer,
    setPalaceStatus,
    triggerDownloadBlackBoxBundle,
    type DreamProposal,
    type OrganizeProposal,
    type PalaceLayer,
    type PalaceStatus,
} from "@/lib/memory-palace";

type MemoryPalacePanelProps = {
    characterId: string;
    characterName?: string;
    entries: MemoryEntry[];
    onEntriesChanged: () => Promise<void> | void;
    onNotify?: (message: string) => void;
};

function formatTime(iso: string): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MemoryPalacePanel({
    characterId,
    characterName = "角色",
    entries,
    onEntriesChanged,
    onNotify,
}: MemoryPalacePanelProps) {
    const [useModel, setUseModel] = useState(false);
    const [query, setQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState<PalaceStatus | "all">("all");
    const [layerFilter, setLayerFilter] = useState<PalaceLayer | "all">("all");

    const [creating, setCreating] = useState(false);
    const [newContent, setNewContent] = useState("");
    const [newLayer, setNewLayer] = useState<PalaceLayer>("event");
    const [newStatus, setNewStatus] = useState<PalaceStatus>("active");

    const [editingId, setEditingId] = useState<string | null>(null);
    const [editDraft, setEditDraft] = useState("");
    const [editNote, setEditNote] = useState("");
    const [editLayer, setEditLayer] = useState<PalaceLayer>("event");

    const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);

    const [organizing, setOrganizing] = useState(false);
    const [proposal, setProposal] = useState<OrganizeProposal | null>(null);

    const [dreaming, setDreaming] = useState(false);
    const [dreamProposal, setDreamProposal] = useState<DreamProposal | null>(null);
    const importInputRef = useRef<HTMLInputElement | null>(null);

    const counts = useMemo(() => {
        let active = 0;
        let locked = 0;
        let cold = 0;
        for (const e of entries) {
            const s = palaceStatusOf(e);
            if (s === "locked") locked += 1;
            else if (s === "finished_cold") cold += 1;
            else active += 1;
        }
        return { total: entries.length, active, locked, cold };
    }, [entries]);

    const filtered = useMemo(
        () => filterPalaceEntries(entries, { query, status: statusFilter, layer: layerFilter })
            .slice()
            .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)),
        [entries, query, statusFilter, layerFilter],
    );

    const handleCreate = async () => {
        if (!newContent.trim()) return;
        setBusyId("__create__");
        try {
            await createPalaceMemory({
                characterId,
                content: newContent,
                layer: newLayer,
                status: newStatus,
            });
            setNewContent("");
            setCreating(false);
            await onEntriesChanged();
            onNotify?.("已写入记忆宫殿");
        } catch (err) {
            onNotify?.(`写入失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setBusyId(null);
        }
    };

    const startEdit = (entry: MemoryEntry) => {
        setEditingId(entry.id);
        setEditDraft(entry.content);
        setEditNote("");
        setEditLayer(palaceLayerOf(entry));
    };

    const handleSaveEdit = async (entry: MemoryEntry) => {
        if (!editDraft.trim()) return;
        setBusyId(entry.id);
        try {
            await editPalaceMemory(entry, editDraft, {
                editor: "user",
                layer: editLayer,
                note: editNote.trim() || undefined,
            });
            setEditingId(null);
            await onEntriesChanged();
            onNotify?.("记忆已更新，旧版本已存入修订历史");
        } catch (err) {
            onNotify?.(`保存失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setBusyId(null);
        }
    };

    const handleStatusChange = async (entry: MemoryEntry, next: PalaceStatus) => {
        setBusyId(entry.id);
        try {
            await setPalaceStatus(entry, next);
            await onEntriesChanged();
            onNotify?.(`已切换为「${PALACE_STATUS_META[next].label}」`);
        } finally {
            setBusyId(null);
        }
    };

    const handleLayerQuickChange = async (entry: MemoryEntry, next: PalaceLayer) => {
        setBusyId(entry.id);
        try {
            await setPalaceLayer(entry, next);
            await onEntriesChanged();
        } finally {
            setBusyId(null);
        }
    };

    const handleRestoreVersion = async (entry: MemoryEntry, version: number) => {
        setBusyId(entry.id);
        try {
            await restorePalaceVersion(entry, version);
            await onEntriesChanged();
            onNotify?.(`已恢复至 v${version} 的内容（原版仍保留在历史中）`);
        } finally {
            setBusyId(null);
        }
    };

    const handleRunOrganize = async (ignoreCursor = false) => {
        setOrganizing(true);
        try {
            const res = await proposeFirstPersonOrganize({
                characterId,
                characterName,
                existingEntries: entries,
                ignoreCursor, useModel,
            });
            setProposal(res);
            if (res.rawWarning) {
                onNotify?.(res.rawWarning);
            } else {
                onNotify?.(`已聚合 ${res.turnCount} 段对话，生成 ${res.newMemories.length} 条新记忆与 ${res.updates.length} 条更新提议`);
            }
        } catch (err) {
            onNotify?.(`整理失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setOrganizing(false);
        }
    };

    const handleApplyProposal = async () => {
        if (!proposal) return;
        setBusyId("__apply_proposal__");
        try {
            const result = await applyOrganizeProposal(proposal, entries);
            setProposal(null);
            await onEntriesChanged();
            const parts = [];
            if (result.created > 0) parts.push(`新增 ${result.created} 条`);
            if (result.updated > 0) parts.push(`更新 ${result.updated} 条`);
            if (result.releasedMoods > 0) parts.push(`释怀深层心情 ${result.releasedMoods} 条`);
            if (result.skippedLocked > 0) parts.push(`锁定拦截 ${result.skippedLocked} 条`);
            onNotify?.(parts.length > 0 ? `已入库：${parts.join("，")}` : "未勾选条目，已推进整理断点");
        } catch (err) {
            onNotify?.(`写入失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setBusyId(null);
        }
    };

    const handleRunDream = async () => {
        setDreaming(true);
        try {
            const res = await proposeDreamReview({ characterName, entries });
            setDreamProposal(res);
            const total = res.merges.length + res.colds.length + res.links.length;
            onNotify?.(total > 0 ? `Dream 扫描 ${res.scannedCount} 条，生成 ${total} 条审阅建议` : `Dream 扫描 ${res.scannedCount} 条，当前很整洁，暂无建议`);
        } catch (err) {
            onNotify?.(`Dream 整理失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setDreaming(false);
        }
    };

    const handleApplyDream = async () => {
        if (!dreamProposal) return;
        setBusyId("__apply_dream__");
        try {
            const r = await applyDreamProposal(dreamProposal, entries);
            setDreamProposal(null);
            await onEntriesChanged();
            const parts = [];
            if (r.merged > 0) parts.push(`合并 ${r.merged} 组`);
            if (r.colded > 0) parts.push(`冷存 ${r.colded} 条`);
            if (r.linked > 0) parts.push(`建立联想 ${r.linked} 对`);
            if (r.skippedLocked > 0) parts.push(`锁定拦截 ${r.skippedLocked} 条`);
            onNotify?.(parts.length > 0 ? `Dream 已生效：${parts.join("，")}` : "未勾选建议");
        } catch (err) {
            onNotify?.(`Dream 写入失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setBusyId(null);
        }
    };

    const handleExportBundle = () => {
        const bundle = buildBlackBoxBundle({ characterId, characterName, entries });
        triggerDownloadBlackBoxBundle(bundle);
        markExport(characterId);
        onNotify?.(`已导出 ${bundle.records.length} 条黑匣子搬家包`);
    };

    const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        setBusyId("__import__");
        try {
            const text = await file.text();
            const res = await importBlackBoxBundleText({ characterId, jsonText: text, existingEntries: entries });
            await onEntriesChanged();
            onNotify?.(`搬家包导入完成：新增 ${res.added}，更新 ${res.updated}，锁定跳过 ${res.skippedLocked}`);
        } catch (err) {
            onNotify?.(`导入失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setBusyId(null);
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingBottom: 96 }}>
            <BackupPanel key={"backup-" + characterId} characterId={characterId} characterName={characterName} entries={entries} refresh={onEntriesChanged}/>
            <label className="flex items-center gap-2 text-xs p-2">
                <input type="checkbox" checked={useModel} onChange={e => setUseModel(e.target.checked)}/>
                使用模型整理（将发送对话给所选 API，默认仅本地摘录）
            </label>
            <LocalPanel key={characterId} characterId={characterId}/>
            <div
                style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "10px 12px",
                    borderRadius: 14,
                    background: "var(--surface-secondary, rgba(0,0,0,0.04))",
                }}
            >
                <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                    <strong style={{ color: "var(--text-primary)", fontSize: 13 }}>黑匣子 · 记忆宫殿</strong>
                    <div>
                        共 {counts.total} 条 · 生效 {counts.active} · 锁定 {counts.locked} · 冷存 {counts.cold}
                    </div>
                </div>
                <div style={{ display: "flex", gap: 6, flexShrink: 0, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    <button
                        type="button"
                        disabled={organizing}
                        onClick={() => handleRunOrganize(false)}
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            padding: "5px 9px",
                            borderRadius: 16,
                            fontSize: 11.5,
                            border: "1px solid var(--border-subtle, rgba(0,0,0,0.14))",
                            background: "var(--surface-primary, #fff)",
                            color: "var(--text-primary)",
                            cursor: "pointer",
                        }}
                    >
                        <Sparkles size={12} />
                        <span>{organizing ? "整理中..." : useModel ? "第一人称整理" : "本地整理"}</span>
                    </button>
                    <button
                        type="button"
                        disabled={dreaming}
                        onClick={handleRunDream}
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            padding: "5px 9px",
                            borderRadius: 16,
                            fontSize: 11.5,
                            border: "1px solid var(--border-subtle, rgba(0,0,0,0.14))",
                            background: "var(--surface-primary, #fff)",
                            color: "var(--text-primary)",
                            cursor: "pointer",
                        }}
                    >
                        <Moon size={12} />
                        <span>{dreaming ? "Dream中..." : "Dream"}</span>
                    </button>
                    <button
                        type="button"
                        className="btn-primary"
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 3,
                            padding: "5px 10px",
                            borderRadius: 16,
                            fontSize: 11.5,
                        }}
                        onClick={() => setCreating(v => !v)}
                    >
                        <Plus size={13} />
                        <span>{creating ? "收起" : "新增"}</span>
                    </button>
                </div>
            </div>

            {/* 黑匣子搬家导入导出快捷栏 */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, marginTop: -4 }}>
                <input
                    ref={importInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleImportFile}
                    style={{ display: "none" }}
                />
                <button
                    type="button"
                    onClick={handleExportBundle}
                    style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5, padding: "4px 9px", borderRadius: 10, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))", background: "transparent", color: "var(--text-secondary)", cursor: "pointer" }}
                >
                    <Download size={12} /> 导出黑匣子搬家包
                </button>
                <button
                    type="button"
                    disabled={busyId === "__import__"}
                    onClick={() => importInputRef.current?.click()}
                    style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5, padding: "4px 9px", borderRadius: 10, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))", background: "transparent", color: "var(--text-secondary)", cursor: "pointer" }}
                >
                    <Upload size={12} /> 导入搬家包
                </button>
            </div>

            {/* Dream 审阅草稿卡片 */}
            {dreamProposal && (
                <div
                    style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                        padding: 12,
                        borderRadius: 14,
                        border: "1px solid rgba(139, 92, 246, 0.35)",
                        background: "rgba(139, 92, 246, 0.05)",
                    }}
                >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary)" }}>
                            🌙 Dream 整理审阅单（扫描 {dreamProposal.scannedCount} 条）
                        </div>
                        <button
                            type="button"
                            onClick={() => setDreamProposal(null)}
                            style={{ border: "none", background: "transparent", cursor: "pointer", color: "var(--text-secondary)" }}
                        >
                            <X size={15} />
                        </button>
                    </div>
                    {dreamProposal.merges.length === 0 && dreamProposal.colds.length === 0 && dreamProposal.links.length === 0 ? (
                        <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>当前黑匣子记忆很整洁，暂无需要合并、冷存或新增联想的条目。</div>
                    ) : (
                        <>
                            {dreamProposal.merges.map(m => (
                                <label key={m.tempId} style={{ display: "flex", gap: 8, padding: 8, borderRadius: 10, background: m.blockedByLock ? "rgba(245,158,11,0.1)" : "#fff", fontSize: 12 }}>
                                    <input
                                        type="checkbox"
                                        disabled={m.blockedByLock}
                                        checked={m.selected}
                                        onChange={e => setDreamProposal(prev => prev ? {
                                            ...prev,
                                            merges: prev.merges.map(x => x.tempId === m.tempId ? { ...x, selected: e.target.checked } : x),
                                        } : null)}
                                    />
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontSize: 11, color: m.blockedByLock ? "#b45309" : "var(--text-secondary)" }}>
                                            {m.blockedByLock ? "🔒 已拦截：含锁定记忆，不可自动合并" : `[合并重复 · ${m.reason}]`}
                                        </div>
                                        <div style={{ marginTop: 2 }}>{m.mergedContent}</div>
                                    </div>
                                </label>
                            ))}
                            {dreamProposal.colds.map(c => (
                                <label key={c.tempId} style={{ display: "flex", gap: 8, padding: 8, borderRadius: 10, background: c.blockedByLock ? "rgba(245,158,11,0.1)" : "#fff", fontSize: 12 }}>
                                    <input
                                        type="checkbox"
                                        disabled={c.blockedByLock}
                                        checked={c.selected}
                                        onChange={e => setDreamProposal(prev => prev ? {
                                            ...prev,
                                            colds: prev.colds.map(x => x.tempId === c.tempId ? { ...x, selected: e.target.checked } : x),
                                        } : null)}
                                    />
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontSize: 11, color: c.blockedByLock ? "#b45309" : "var(--text-secondary)" }}>
                                            {c.blockedByLock ? "🔒 已拦截：已锁定，不可自动冷存" : `[建议冷存 · ${c.reason}]`}
                                        </div>
                                        <div style={{ marginTop: 2 }}>{c.preview}</div>
                                    </div>
                                </label>
                            ))}
                            {dreamProposal.links.map(l => (
                                <label key={l.tempId} style={{ display: "flex", gap: 8, padding: 8, borderRadius: 10, background: "#fff", fontSize: 12 }}>
                                    <input
                                        type="checkbox"
                                        checked={l.selected}
                                        onChange={e => setDreamProposal(prev => prev ? {
                                            ...prev,
                                            links: prev.links.map(x => x.tempId === l.tempId ? { ...x, selected: e.target.checked } : x),
                                        } : null)}
                                    />
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontSize: 11, color: "#6d28d9" }}>[一跳联想 · {l.reason}]</div>
                                        <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>{l.fromPreview} ↔ {l.toPreview}</div>
                                    </div>
                                </label>
                            ))}
                            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                                <button type="button" onClick={() => setDreamProposal(null)} style={{ padding: "5px 12px", borderRadius: 10, fontSize: 12, border: "1px solid rgba(0,0,0,0.12)", background: "transparent", cursor: "pointer" }}>
                                    放弃
                                </button>
                                <button type="button" className="btn-primary" disabled={busyId === "__apply_dream__"} onClick={handleApplyDream} style={{ padding: "5px 12px", borderRadius: 10, fontSize: 12 }}>
                                    应用勾选建议
                                </button>
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* 第一人称整理审阅草稿卡片（用户确认后才入库） */}
            {proposal && (
                <div
                    style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                        padding: 12,
                        borderRadius: 14,
                        border: "1px solid rgba(59, 130, 246, 0.35)",
                        background: "rgba(59, 130, 246, 0.05)",
                    }}
                >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary)" }}>
                            ✨ 第一人称整理审阅单（已聚合 {proposal.turnCount} 段对话 / {proposal.messageCount} 条消息）
                        </div>
                        <button
                            type="button"
                            onClick={() => setProposal(null)}
                            style={{ border: "none", background: "transparent", cursor: "pointer", color: "var(--text-secondary)" }}
                        >
                            <X size={15} />
                        </button>
                    </div>

                    {proposal.rawWarning ? (
                        <div style={{ fontSize: 12, color: "var(--text-secondary)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                            <span>{proposal.rawWarning}</span>
                            <button
                                type="button"
                                disabled={organizing}
                                onClick={() => handleRunOrganize(true)}
                                style={{ fontSize: 11, padding: "4px 8px", borderRadius: 8, border: "1px solid rgba(0,0,0,0.15)", background: "#fff", cursor: "pointer", flexShrink: 0 }}
                            >
                                重整最近对话
                            </button>
                        </div>
                    ) : (
                        <>
                            {proposal.newMemories.length === 0 && proposal.updates.length === 0 && (proposal.moodReleases?.length || 0) === 0 && (
                                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                                    本轮对话没有提取出必须长期记住的新内容（遵守“无新事则留空”原则）。
                                </div>
                            )}

                            {proposal.newMemories.map(item => (
                                <label
                                    key={item.tempId}
                                    style={{
                                        display: "flex",
                                        gap: 8,
                                        alignItems: "flex-start",
                                        padding: 8,
                                        borderRadius: 10,
                                        background: "var(--surface-primary, #fff)",
                                        fontSize: 12.5,
                                        cursor: "pointer",
                                    }}
                                >
                                    <input
                                        type="checkbox"
                                        checked={item.selected}
                                        onChange={e => setProposal(prev => prev ? {
                                            ...prev,
                                            newMemories: prev.newMemories.map(m => m.tempId === item.tempId ? { ...m, selected: e.target.checked } : m),
                                        } : null)}
                                        style={{ marginTop: 3 }}
                                    />
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontSize: 11, color: "var(--text-secondary)", marginBottom: 2 }}>
                                            [新增 · {PALACE_LAYER_META[item.layer].label} · {PALACE_STATUS_META[item.status].label}] 溯源: {item.sourceMessageIds.join(", ")}
                                        </div>
                                        <div style={{ color: "var(--text-primary)", whiteSpace: "pre-wrap" }}>{item.content}</div>
                                    </div>
                                </label>
                            ))}

                            {proposal.updates.map(upd => (
                                <label
                                    key={upd.memoryId}
                                    style={{
                                        display: "flex",
                                        gap: 8,
                                        alignItems: "flex-start",
                                        padding: 8,
                                        borderRadius: 10,
                                        background: upd.blockedByLock ? "rgba(245, 158, 11, 0.1)" : "var(--surface-primary, #fff)",
                                        fontSize: 12.5,
                                        cursor: upd.blockedByLock ? "not-allowed" : "pointer",
                                    }}
                                >
                                    <input
                                        type="checkbox"
                                        disabled={upd.blockedByLock}
                                        checked={upd.selected}
                                        onChange={e => setProposal(prev => prev ? {
                                            ...prev,
                                            updates: prev.updates.map(u => u.memoryId === upd.memoryId ? { ...u, selected: e.target.checked } : u),
                                        } : null)}
                                        style={{ marginTop: 3 }}
                                    />
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontSize: 11, color: upd.blockedByLock ? "#b45309" : "var(--text-secondary)", marginBottom: 2 }}>
                                            {upd.blockedByLock
                                                ? "🔒 已拦截：目标记忆已锁定，绝不自动覆盖"
                                                : `[更新旧记忆 → ${PALACE_STATUS_META[upd.nextStatus].label}]`}
                                        </div>
                                        <div style={{ fontSize: 11.5, color: "var(--text-secondary)", textDecoration: "line-through" }}>{upd.previousContent}</div>
                                        <div style={{ color: "var(--text-primary)", whiteSpace: "pre-wrap", marginTop: 2 }}>{upd.nextContent}</div>
                                    </div>
                                </label>
                            ))}

                            {(proposal.moodReleases || []).map(mr => (
                                <label
                                    key={mr.moodId}
                                    style={{
                                        display: "flex",
                                        gap: 8,
                                        alignItems: "flex-start",
                                        padding: 8,
                                        borderRadius: 10,
                                        background: "rgba(244, 63, 94, 0.06)",
                                        fontSize: 12.5,
                                        cursor: "pointer",
                                    }}
                                >
                                    <input
                                        type="checkbox"
                                        checked={mr.selected}
                                        onChange={e => setProposal(prev => prev ? {
                                            ...prev,
                                            moodReleases: (prev.moodReleases || []).map(x => x.moodId === mr.moodId ? { ...x, selected: e.target.checked } : x),
                                        } : null)}
                                        style={{ marginTop: 3 }}
                                    />
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontSize: 11, color: "#be123c", marginBottom: 2 }}>
                                            [深层心情转换 · 移入归档]
                                        </div>
                                        <div style={{ color: "var(--text-primary)", fontWeight: 500 }}>放下「{mr.label}」</div>
                                        <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>{mr.reason}</div>
                                    </div>
                                </label>
                            ))}

                            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
                                <button
                                    type="button"
                                    onClick={() => setProposal(null)}
                                    style={{ padding: "5px 12px", borderRadius: 10, fontSize: 12, border: "1px solid rgba(0,0,0,0.12)", background: "transparent", cursor: "pointer" }}
                                >
                                    放弃
                                </button>
                                <button
                                    type="button"
                                    className="btn-primary"
                                    disabled={busyId === "__apply_proposal__"}
                                    onClick={handleApplyProposal}
                                    style={{ padding: "5px 12px", borderRadius: 10, fontSize: 12 }}
                                >
                                    确认入库
                                </button>
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* 新增记忆面板 */}
            {creating && (
                <div
                    style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                        padding: 12,
                        borderRadius: 14,
                        border: "1px solid var(--border-subtle, rgba(0,0,0,0.1))",
                        background: "var(--surface-primary, #fff)",
                    }}
                >
                    <textarea
                        value={newContent}
                        onChange={e => setNewContent(e.target.value)}
                        rows={3}
                        placeholder="写下想让角色记住的经历、事实或约定..."
                        style={{
                            width: "100%",
                            padding: 8,
                            borderRadius: 10,
                            border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))",
                            fontSize: 13,
                            resize: "vertical",
                            background: "transparent",
                            color: "var(--text-primary)",
                        }}
                    />
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                        <select
                            value={newLayer}
                            onChange={e => setNewLayer(e.target.value as PalaceLayer)}
                            style={{ padding: "5px 8px", borderRadius: 8, fontSize: 12 }}
                        >
                            {PALACE_LAYER_ORDER.map(layer => (
                                <option key={layer} value={layer}>{PALACE_LAYER_META[layer].label}</option>
                            ))}
                        </select>
                        <select
                            value={newStatus}
                            onChange={e => setNewStatus(e.target.value as PalaceStatus)}
                            style={{ padding: "5px 8px", borderRadius: 8, fontSize: 12 }}
                        >
                            {PALACE_STATUS_ORDER.map(status => (
                                <option key={status} value={status}>{PALACE_STATUS_META[status].label}</option>
                            ))}
                        </select>
                        <button
                            type="button"
                            className="btn-primary"
                            disabled={busyId === "__create__" || !newContent.trim()}
                            onClick={handleCreate}
                            style={{ marginLeft: "auto", padding: "5px 12px", borderRadius: 12, fontSize: 12 }}
                        >
                            保存
                        </button>
                    </div>
                </div>
            )}

            {/* 搜索栏（明确绕过冷存，点名可查回） */}
            <div style={{ position: "relative" }}>
                <Search
                    size={15}
                    style={{
                        position: "absolute",
                        left: 11,
                        top: "50%",
                        transform: "translateY(-50%)",
                        color: "var(--text-secondary)",
                    }}
                />
                <input
                    type="text"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="搜索记忆正文或来源 ID（可查回冷存记忆）"
                    style={{
                        width: "100%",
                        padding: "8px 12px 8px 34px",
                        borderRadius: 12,
                        border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))",
                        fontSize: 13,
                        background: "var(--surface-primary, #fff)",
                        color: "var(--text-primary)",
                    }}
                />
            </div>

            {/* 三态筛选胶囊 */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(["all", ...PALACE_STATUS_ORDER] as const).map(status => {
                    const active = statusFilter === status;
                    const label = status === "all" ? "全部状态" : PALACE_STATUS_META[status].label;
                    return (
                        <button
                            key={status}
                            type="button"
                            onClick={() => setStatusFilter(status)}
                            style={{
                                padding: "4px 10px",
                                borderRadius: 14,
                                fontSize: 12,
                                border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))",
                                background: active ? "var(--text-primary, #111)" : "transparent",
                                color: active ? "var(--surface-primary, #fff)" : "var(--text-secondary)",
                                cursor: "pointer",
                            }}
                        >
                            {label}
                        </button>
                    );
                })}
            </div>

            {/* 五层分类胶囊 */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(["all", ...PALACE_LAYER_ORDER] as const).map(layer => {
                    const active = layerFilter === layer;
                    const label = layer === "all" ? "全部分层" : PALACE_LAYER_META[layer].label;
                    return (
                        <button
                            key={layer}
                            type="button"
                            onClick={() => setLayerFilter(layer)}
                            style={{
                                padding: "3px 9px",
                                borderRadius: 12,
                                fontSize: 11,
                                border: "1px solid var(--border-subtle, rgba(0,0,0,0.1))",
                                background: active ? "rgba(59, 130, 246, 0.14)" : "transparent",
                                color: active ? "#1d4ed8" : "var(--text-secondary)",
                                cursor: "pointer",
                            }}
                        >
                            {label}
                        </button>
                    );
                })}
            </div>

            {/* 记忆条目卡片列表 */}
            {filtered.length === 0 ? (
                <p className="text-center ts-14 mt-6 text-secondary">
                    {entries.length === 0
                        ? "记忆宫殿还是空的，点右上角「新增记忆」或先聊几句试试吧。"
                        : "没有符合当前筛选条件的记忆。"}
                </p>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {filtered.map(entry => {
                        const status = palaceStatusOf(entry);
                        const layer = palaceLayerOf(entry);
                        const versions = palaceVersionsOf(entry);
                        const statusMeta = PALACE_STATUS_META[status];
                        const isEditing = editingId === entry.id;
                        const showHistory = expandedHistoryId === entry.id;
                        const isBusy = busyId === entry.id;

                        return (
                            <div
                                key={entry.id}
                                style={{
                                    padding: 12,
                                    borderRadius: 14,
                                    border: "1px solid var(--border-subtle, rgba(0,0,0,0.1))",
                                    background: "var(--surface-primary, #fff)",
                                    opacity: status === "finished_cold" ? 0.85 : 1,
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: 8,
                                }}
                            >
                                {/* 顶部标签行：状态 + 分层 + 版本数 */}
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                    <span
                                        style={{
                                            fontSize: 11,
                                            fontWeight: 600,
                                            padding: "2px 8px",
                                            borderRadius: 10,
                                            background: statusMeta.badgeBg,
                                            color: statusMeta.badgeColor,
                                        }}
                                    >
                                        {statusMeta.label}
                                    </span>
                                    <select
                                        aria-label="记忆分层"
                                        value={layer}
                                        disabled={isBusy}
                                        onChange={e => handleLayerQuickChange(entry, e.target.value as PalaceLayer)}
                                        style={{
                                            fontSize: 11,
                                            padding: "2px 6px",
                                            borderRadius: 8,
                                            border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))",
                                            background: "transparent",
                                            color: "var(--text-secondary)",
                                        }}
                                    >
                                        {PALACE_LAYER_ORDER.map(l => (
                                            <option key={l} value={l}>{PALACE_LAYER_META[l].label}</option>
                                        ))}
                                    </select>
                                    <span style={{ fontSize: 11, color: "var(--text-secondary)", marginLeft: "auto" }}>
                                        v{versions[versions.length - 1].version} · {formatTime(entry.updatedAt || entry.createdAt)}
                                    </span>
                                </div>

                                {/* 正文或编辑框 */}
                                {isEditing ? (
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                        <textarea
                                            value={editDraft}
                                            onChange={e => setEditDraft(e.target.value)}
                                            rows={3}
                                            style={{
                                                width: "100%",
                                                padding: 8,
                                                borderRadius: 10,
                                                border: "1px solid var(--border-subtle, rgba(0,0,0,0.15))",
                                                fontSize: 13,
                                                background: "transparent",
                                                color: "var(--text-primary)",
                                            }}
                                        />
                                        <input
                                            type="text"
                                            value={editNote}
                                            onChange={e => setEditNote(e.target.value)}
                                            placeholder="可选：写一句修改原因（记录在修订历史里）"
                                            style={{
                                                width: "100%",
                                                padding: "6px 8px",
                                                borderRadius: 8,
                                                border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))",
                                                fontSize: 12,
                                                background: "transparent",
                                                color: "var(--text-primary)",
                                            }}
                                        />
                                        <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                                            <button
                                                type="button"
                                                onClick={() => setEditingId(null)}
                                                style={{
                                                    display: "inline-flex",
                                                    alignItems: "center",
                                                    gap: 3,
                                                    padding: "4px 10px",
                                                    borderRadius: 10,
                                                    fontSize: 12,
                                                    border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))",
                                                    background: "transparent",
                                                }}
                                            >
                                                <X size={13} /> 取消
                                            </button>
                                            <button
                                                type="button"
                                                className="btn-primary"
                                                disabled={isBusy || !editDraft.trim()}
                                                onClick={() => handleSaveEdit(entry)}
                                                style={{
                                                    display: "inline-flex",
                                                    alignItems: "center",
                                                    gap: 3,
                                                    padding: "4px 10px",
                                                    borderRadius: 10,
                                                    fontSize: 12,
                                                }}
                                            >
                                                <Check size={13} /> 保存新版本
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <div style={{ fontSize: 13.5, lineHeight: 1.55, color: "var(--text-primary)", whiteSpace: "pre-wrap" }}>
                                        {entry.content}
                                    </div>
                                )}

                                {/* 溯源原话 ID 提示 */}
                                {entry.sourceMessageIds && entry.sourceMessageIds.length > 0 && (
                                    <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--text-secondary)" }}>
                                        <Link2 size={12} />
                                        <span>溯源原话：{entry.sourceMessageIds.slice(0, 3).join(", ")}{entry.sourceMessageIds.length > 3 ? ` 等 ${entry.sourceMessageIds.length} 条` : ""}</span>
                                    </div>
                                )}

                                {/* 一跳联想标签展示 */}
                                {palaceLinksOf(entry).length > 0 && (
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                                        {palaceLinksOf(entry).map((lk, idx) => (
                                            <span
                                                key={`${lk.targetId}_${idx}`}
                                                style={{
                                                    fontSize: 11,
                                                    padding: "2px 7px",
                                                    borderRadius: 8,
                                                    background: "rgba(139, 92, 246, 0.12)",
                                                    color: "#6d28d9",
                                                }}
                                            >
                                                🔗 联想：{lk.reason}
                                            </span>
                                        ))}
                                    </div>
                                )}

                                {/* 底部操作栏：修改 / 三态一键切换 / 修订历史 */}
                                {!isEditing && (
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, paddingTop: 4, borderTop: "1px solid var(--border-subtle, rgba(0,0,0,0.06))" }}>
                                        <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() => startEdit(entry)}
                                            style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11, padding: "3px 8px", borderRadius: 8, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))", background: "transparent", cursor: "pointer" }}
                                        >
                                            <Edit3 size={12} /> 修改
                                        </button>
                                        {status !== "active" && (
                                            <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() => handleStatusChange(entry, "active")}
                                                style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11, padding: "3px 8px", borderRadius: 8, border: "1px solid rgba(34,197,94,0.3)", color: "#15803d", background: "transparent", cursor: "pointer" }}
                                            >
                                                <CheckCircle2 size={12} /> 设为生效
                                            </button>
                                        )}
                                        {status !== "locked" && (
                                            <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() => handleStatusChange(entry, "locked")}
                                                style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11, padding: "3px 8px", borderRadius: 8, border: "1px solid rgba(245,158,11,0.35)", color: "#b45309", background: "transparent", cursor: "pointer" }}
                                            >
                                                <Lock size={12} /> 锁定防改
                                            </button>
                                        )}
                                        {status !== "finished_cold" && (
                                            <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() => handleStatusChange(entry, "finished_cold")}
                                                style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11, padding: "3px 8px", borderRadius: 8, border: "1px solid rgba(100,116,139,0.35)", color: "#475569", background: "transparent", cursor: "pointer" }}
                                            >
                                                <Snowflake size={12} /> 标为冷存
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => setExpandedHistoryId(showHistory ? null : entry.id)}
                                            style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11, padding: "3px 8px", borderRadius: 8, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))", background: "transparent", marginLeft: "auto", cursor: "pointer" }}
                                        >
                                            <History size={12} /> 历史({versions.length})
                                        </button>
                                    </div>
                                )}

                                {/* 修订历史展开区 */}
                                {showHistory && (
                                    <div
                                        style={{
                                            display: "flex",
                                            flexDirection: "column",
                                            gap: 6,
                                            padding: 8,
                                            borderRadius: 10,
                                            background: "var(--surface-secondary, rgba(0,0,0,0.03))",
                                            fontSize: 12,
                                        }}
                                    >
                                        {versions.slice().reverse().map(ver => (
                                            <div key={ver.version} style={{ display: "flex", flexDirection: "column", gap: 2, paddingBottom: 6, borderBottom: "1px dashed rgba(0,0,0,0.08)" }}>
                                                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--text-secondary)" }}>
                                                    <strong>v{ver.version}</strong>
                                                    <span>{ver.editor === "user" ? "人工修订" : "系统记录"}</span>
                                                    <span>{formatTime(ver.editedAt)}</span>
                                                    {ver.note && <span>· {ver.note}</span>}
                                                    {ver.version !== versions[versions.length - 1].version && (
                                                        <button
                                                            type="button"
                                                            disabled={isBusy}
                                                            onClick={() => handleRestoreVersion(entry, ver.version)}
                                                            style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 2, fontSize: 11, border: "none", background: "transparent", color: "#2563eb", cursor: "pointer" }}
                                                        >
                                                            <RotateCcw size={11} /> 恢复此版
                                                        </button>
                                                    )}
                                                </div>
                                                <div style={{ color: "var(--text-primary)", whiteSpace: "pre-wrap" }}>{ver.content}</div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
