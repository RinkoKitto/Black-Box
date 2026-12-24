"use client";

import { useState } from "react";
import { Eye } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { Input } from "@/components/ui/form";
import { loadApiConfigs } from "@/lib/settings-storage";
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";

const VISION_API_KEY = "safehouse_vision_api_v1";
registerKvMigration(VISION_API_KEY);

export type VisionApiConfig = {
    enabled: boolean;
    mode: "preset" | "custom";
    presetId: string;
    baseUrl: string;
    apiKey: string;
    model: string;
};

const DEFAULT_VISION: VisionApiConfig = {
    enabled: false,
    mode: "preset",
    presetId: "",
    baseUrl: "",
    apiKey: "",
    model: "gpt-4o-mini",
};

export function loadVisionApiConfig(): VisionApiConfig {
    const raw = kvGet(VISION_API_KEY);
    if (!raw) return DEFAULT_VISION;
    try {
        return { ...DEFAULT_VISION, ...(JSON.parse(raw) as Partial<VisionApiConfig>) };
    } catch {
        return DEFAULT_VISION;
    }
}

export function VisionApiSettings({ onNotice }: { onNotice?: (msg: string) => void }) {
    const [config, setConfig] = useState<VisionApiConfig>(() => loadVisionApiConfig());
    const presets = loadApiConfigs();

    const save = (next: VisionApiConfig) => {
        setConfig(next);
        kvSet(VISION_API_KEY, JSON.stringify(next));
    };

    const cardStyle = {
        padding: 14,
        borderRadius: 16,
        background: "var(--surface-glass, rgba(255,255,255,0.75))",
        border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
        display: "flex",
        flexDirection: "column" as const,
        gap: 12,
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={cardStyle}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <Eye size={18} style={{ color: "#6366f1" }} />
                        <div>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>独立识图 API</div>
                            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                                开启后表情包与发图识别走此接口；关闭时自动使用主 API
                            </div>
                        </div>
                    </div>
                    <Toggle checked={config.enabled} onChange={v => { save({ ...config, enabled: v }); onNotice?.(v ? "已开启独立识图 API" : "已关闭独立识图 API（使用主 API）"); }} />
                </div>

                {config.enabled && (
                    <>
                        <div style={{ display: "flex", gap: 8 }}>
                            {(["preset", "custom"] as const).map(m => (
                                <button
                                    key={m}
                                    type="button"
                                    onClick={() => save({ ...config, mode: m })}
                                    style={{
                                        flex: 1,
                                        padding: "7px 10px",
                                        borderRadius: 10,
                                        fontSize: 12.5,
                                        border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))",
                                        background: config.mode === m ? "var(--text-primary, #111)" : "transparent",
                                        color: config.mode === m ? "#fff" : "var(--text-primary)",
                                        cursor: "pointer",
                                    }}
                                >
                                    {m === "preset" ? "从 API 预设选择" : "自定义识图接口"}
                                </button>
                            ))}
                        </div>

                        {config.mode === "preset" ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>选择识图用的 API 预设</label>
                                <select
                                    className="ui-select"
                                    value={config.presetId}
                                    onChange={e => save({ ...config, presetId: e.target.value })}
                                >
                                    <option value="">跟随主 API</option>
                                    {presets.map(p => (
                                        <option key={p.id} value={p.id}>
                                            {p.name || p.provider} ({p.defaultModel || "默认模型"})
                                        </option>
                                    ))}
                                </select>
                            </div>
                        ) : (
                            <>
                                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                    <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>接口地址 (Base URL)</label>
                                    <Input
                                        type="text"
                                        value={config.baseUrl}
                                        onChange={e => save({ ...config, baseUrl: e.target.value })}
                                        placeholder="https://api.openai.com/v1"
                                    />
                                </div>
                                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                    <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>API 密钥 (Key)</label>
                                    <Input
                                        type="password"
                                        value={config.apiKey}
                                        onChange={e => save({ ...config, apiKey: e.target.value })}
                                        placeholder="输入识图接口 Key..."
                                    />
                                </div>
                                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                    <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>识图模型 ID</label>
                                    <Input
                                        type="text"
                                        value={config.model}
                                        onChange={e => save({ ...config, model: e.target.value })}
                                        placeholder="如 gemini-2.5-flash / gpt-4o-mini"
                                    />
                                </div>
                            </>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
