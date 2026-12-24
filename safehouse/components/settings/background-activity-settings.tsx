"use client";

import { useState } from "react";
import { Activity, Clock, Moon, MessageCircle, Plus, X, Zap } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { loadCharacters } from "@/lib/character-storage";
import { loadApiConfigs } from "@/lib/settings-storage";
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";

export const BG_ACTIVITY_STORAGE_KEY = "safehouse_bg_activity_v1";
registerKvMigration(BG_ACTIVITY_STORAGE_KEY);

export type BgCharacterRule = {
    characterId: string;
    frequency: "low" | "medium" | "high";
    realisticMode: boolean;
    restraint: "low" | "normal" | "warm";
    proactivityOffset: -40 | -20 | 0 | 20 | 40;
    limitCountEnabled: boolean;
    maxProactiveCount: number;
};

export type BgActivityConfig = {
    enabled: boolean;
    intervalValue: number;
    intervalUnit: "minutes" | "hours";
    dedicatedApiId: string;
    dndEnabled: boolean;
    dndStart: string;
    dndEnd: string;
    showActivityBubble: boolean;
    characters: BgCharacterRule[];
};

const DEFAULT_BG: BgActivityConfig = {
    enabled: false,
    intervalValue: 5,
    intervalUnit: "hours",
    dedicatedApiId: "",
    dndEnabled: false,
    dndStart: "23:30",
    dndEnd: "07:30",
    showActivityBubble: true,
    characters: [],
};

export function loadBgActivityConfig(): BgActivityConfig {
    const raw = kvGet(BG_ACTIVITY_STORAGE_KEY);
    if (!raw) return DEFAULT_BG;
    try {
        return { ...DEFAULT_BG, ...(JSON.parse(raw) as Partial<BgActivityConfig>) };
    } catch {
        return DEFAULT_BG;
    }
}

export function BackgroundActivitySettings({ onNotice }: { onNotice?: (msg: string) => void }) {
    const [cfg, setCfg] = useState<BgActivityConfig>(() => loadBgActivityConfig());
    const allChars = loadCharacters();
    const allApis = loadApiConfigs();

    const save = (next: BgActivityConfig, msg?: string) => {
        setCfg(next);
        kvSet(BG_ACTIVITY_STORAGE_KEY, JSON.stringify(next));
        if (msg) onNotice?.(msg);
    };

    const addChar = (characterId: string) => {
        if (!characterId || cfg.characters.some(c => c.characterId === characterId)) return;
        save({
            ...cfg,
            characters: [
                ...cfg.characters,
                {
                    characterId,
                    frequency: "medium",
                    realisticMode: true,
                    restraint: "normal",
                    proactivityOffset: 0,
                    limitCountEnabled: false,
                    maxProactiveCount: 3,
                },
            ],
        }, "已启用该角色后台活动");
    };

    const updateChar = (characterId: string, patch: Partial<BgCharacterRule>) => {
        save({
            ...cfg,
            characters: cfg.characters.map(c => c.characterId === characterId ? { ...c, ...patch } : c),
        });
    };

    const removeChar = (characterId: string) => {
        save({
            ...cfg,
            characters: cfg.characters.filter(c => c.characterId !== characterId),
        }, "已移除该角色后台活动");
    };

    const availableChars = allChars.filter(c => !cfg.characters.some(r => r.characterId === c.id));

    const cardStyle = {
        borderRadius: 18,
        background: "var(--surface-glass, rgba(255,255,255,0.75))",
        border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
        overflow: "hidden",
    };

    const rowStyle = {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        padding: "11px 14px",
        borderTop: "1px solid var(--border-subtle, rgba(0,0,0,0.06))",
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={cardStyle}>
                <div style={{ ...rowStyle, borderTop: "none" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ width: 28, height: 28, borderRadius: 8, background: "#f472b6", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                            <Zap size={15} />
                        </span>
                        <span style={{ fontSize: 14, fontWeight: 500 }}>开启后台活动</span>
                    </span>
                    <Toggle checked={cfg.enabled} onChange={v => save({ ...cfg, enabled: v }, v ? "已开启后台活动" : "已关闭后台活动")} />
                </div>

                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ width: 28, height: 28, borderRadius: 8, background: "#60a5fa", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                            <Clock size={15} />
                        </span>
                        <span style={{ fontSize: 14 }}>检测间隔</span>
                    </span>
                    <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                        <input
                            type="number"
                            min={1}
                            max={72}
                            value={cfg.intervalValue}
                            onChange={e => save({ ...cfg, intervalValue: Math.max(1, Number(e.target.value) || 1) })}
                            style={{ width: 54, padding: "4px 6px", borderRadius: 8, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))", textAlign: "center", fontSize: 13 }}
                        />
                        <select
                            value={cfg.intervalUnit}
                            onChange={e => save({ ...cfg, intervalUnit: e.target.value as "minutes" | "hours" })}
                            style={{ padding: "4px 8px", borderRadius: 8, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))", fontSize: 13 }}
                        >
                            <option value="minutes">分钟</option>
                            <option value="hours">小时</option>
                        </select>
                    </div>
                </div>

                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ width: 28, height: 28, borderRadius: 8, background: "#f9a8d4", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                            <MessageCircle size={15} />
                        </span>
                        <span style={{ fontSize: 14 }}>后台主动消息专属 API</span>
                    </span>
                    <select
                        value={cfg.dedicatedApiId}
                        onChange={e => save({ ...cfg, dedicatedApiId: e.target.value })}
                        style={{ maxWidth: 150, padding: "4px 8px", borderRadius: 8, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))", fontSize: 12.5 }}
                    >
                        <option value="">跟随主 API</option>
                        {allApis.map(a => (
                            <option key={a.id} value={a.id}>{a.name || a.provider}</option>
                        ))}
                    </select>
                </div>

                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ width: 28, height: 28, borderRadius: 8, background: "#818cf8", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                            <Moon size={15} />
                        </span>
                        <span style={{ fontSize: 14 }}>勿扰时间</span>
                    </span>
                    <Toggle checked={cfg.dndEnabled} onChange={v => save({ ...cfg, dndEnabled: v })} />
                </div>

                {cfg.dndEnabled && (
                    <div style={{ ...rowStyle, fontSize: 12.5 }}>
                        <span style={{ color: "var(--text-secondary)" }}>免打扰时段</span>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <input type="time" value={cfg.dndStart} onChange={e => save({ ...cfg, dndStart: e.target.value })} />
                            <span>至</span>
                            <input type="time" value={cfg.dndEnd} onChange={e => save({ ...cfg, dndEnd: e.target.value })} />
                        </div>
                    </div>
                )}

                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ width: 28, height: 28, borderRadius: 8, background: "#fb7185", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                            <Activity size={15} />
                        </span>
                        <div>
                            <div style={{ fontSize: 14 }}>显示活动提示气泡</div>
                            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>关闭后不再弹倒数气泡，到点自然回来给你惊喜</div>
                        </div>
                    </span>
                    <Toggle checked={cfg.showActivityBubble} onChange={v => save({ ...cfg, showActivityBubble: v })} />
                </div>
            </div>

            {/* 已启用的角色列表 */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4px" }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>已启用的角色</span>
                {availableChars.length > 0 && (
                    <select
                        value=""
                        onChange={e => addChar(e.target.value)}
                        style={{ fontSize: 12, padding: "4px 8px", borderRadius: 10, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))" }}
                    >
                        <option value="">+ 添加角色</option>
                        {availableChars.map(c => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                    </select>
                )}
            </div>

            {cfg.characters.length === 0 ? (
                <div style={{ ...cardStyle, padding: 14, textAlign: "center", fontSize: 12.5, color: "var(--text-secondary)" }}>
                    {allChars.length === 0 ? "还没有角色，先去黑匣子一键创建 Keith 或去角色名册新建角色吧。" : "点击右上角「+ 添加角色」启用某个角色的后台主动消息。"}
                </div>
            ) : (
                cfg.characters.map(rule => {
                    const char = allChars.find(c => c.id === rule.characterId);
                    return (
                        <div key={rule.characterId} style={{ ...cardStyle, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <strong style={{ fontSize: 14 }}>{char?.name || rule.characterId}</strong>
                                <div style={{ marginLeft: "auto", display: "inline-flex", gap: 4 }}>
                                    {(["low", "medium", "high"] as const).map(f => (
                                        <button
                                            key={f}
                                            type="button"
                                            onClick={() => updateChar(rule.characterId, { frequency: f })}
                                            style={{
                                                padding: "3px 8px",
                                                borderRadius: 8,
                                                fontSize: 11.5,
                                                border: "1px solid rgba(0,0,0,0.12)",
                                                background: rule.frequency === f ? "var(--text-primary, #111)" : "transparent",
                                                color: rule.frequency === f ? "#fff" : "var(--text-secondary)",
                                                cursor: "pointer",
                                            }}
                                        >
                                            {f === "low" ? "低" : f === "medium" ? "中" : "高"}
                                        </button>
                                    ))}
                                    <button
                                        type="button"
                                        onClick={() => removeChar(rule.characterId)}
                                        style={{ border: "none", background: "transparent", color: "#ef4444", cursor: "pointer", padding: 4 }}
                                    >
                                        <X size={15} />
                                    </button>
                                </div>
                            </div>

                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                <div>
                                    <div style={{ fontSize: 13, fontWeight: 500 }}>真人模式</div>
                                    <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>依角色人设动态决定何时主动找你</div>
                                </div>
                                <Toggle checked={rule.realisticMode} onChange={v => updateChar(rule.characterId, { realisticMode: v })} />
                            </div>

                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                <span style={{ fontSize: 13 }}>退让程度</span>
                                <div style={{ display: "inline-flex", gap: 4 }}>
                                    {(["low", "normal", "warm"] as const).map(r => (
                                        <button
                                            key={r}
                                            type="button"
                                            onClick={() => updateChar(rule.characterId, { restraint: r })}
                                            style={{
                                                padding: "3px 8px",
                                                borderRadius: 8,
                                                fontSize: 11.5,
                                                border: "1px solid rgba(0,0,0,0.12)",
                                                background: rule.restraint === r ? "rgba(59,130,246,0.14)" : "transparent",
                                                color: rule.restraint === r ? "#1d4ed8" : "var(--text-secondary)",
                                                cursor: "pointer",
                                            }}
                                        >
                                            {r === "low" ? "低调" : r === "normal" ? "普通" : "热情"}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                                <span style={{ fontSize: 13 }}>主动度</span>
                                <div style={{ display: "inline-flex", gap: 4 }}>
                                    {([-40, -20, 0, 20, 40] as const).map(off => (
                                        <button
                                            key={off}
                                            type="button"
                                            onClick={() => updateChar(rule.characterId, { proactivityOffset: off })}
                                            style={{
                                                padding: "3px 7px",
                                                borderRadius: 8,
                                                fontSize: 11,
                                                border: "1px solid rgba(0,0,0,0.12)",
                                                background: rule.proactivityOffset === off ? "rgba(59,130,246,0.14)" : "transparent",
                                                color: rule.proactivityOffset === off ? "#1d4ed8" : "var(--text-secondary)",
                                                cursor: "pointer",
                                            }}
                                        >
                                            {off > 0 ? `+${off}%` : `${off}%`}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                                <span style={{ fontSize: 13 }}>限制主动次数</span>
                                <Toggle checked={rule.limitCountEnabled} onChange={v => updateChar(rule.characterId, { limitCountEnabled: v })} />
                            </div>
                        </div>
                    );
                })
            )}
            {availableChars.length > 0 && cfg.characters.length === 0 && (
                <button
                    type="button"
                    className="btn-primary"
                    onClick={() => addChar(availableChars[0].id)}
                    style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "8px 14px", borderRadius: 14, fontSize: 13 }}
                >
                    <Plus size={14} /> 快速启用 {availableChars[0].name}
                </button>
            )}
        </div>
    );
}
