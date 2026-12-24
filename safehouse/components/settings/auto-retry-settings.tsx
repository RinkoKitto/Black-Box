"use client";

import { useState } from "react";
import { RefreshCw, Repeat, GitFork } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";

export const AUTO_RETRY_STORAGE_KEY = "safehouse_auto_retry_v1";
registerKvMigration(AUTO_RETRY_STORAGE_KEY);

export type AutoRetrySettingsData = {
    enabled: boolean;
    maxRetries: number;
    fallbackToSecondary: boolean;
};

const DEFAULT_RETRY: AutoRetrySettingsData = {
    enabled: true,
    maxRetries: 1,
    fallbackToSecondary: true,
};

export function loadAutoRetrySettings(): AutoRetrySettingsData {
    const raw = kvGet(AUTO_RETRY_STORAGE_KEY);
    if (!raw) return DEFAULT_RETRY;
    try {
        const parsed = JSON.parse(raw) as Partial<AutoRetrySettingsData & { count?: number }>;
        return {
            enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : true,
            maxRetries: typeof parsed.maxRetries === "number" ? parsed.maxRetries : (typeof parsed.count === "number" ? parsed.count : 1),
            fallbackToSecondary: typeof parsed.fallbackToSecondary === "boolean" ? parsed.fallbackToSecondary : true,
        };
    } catch {
        return DEFAULT_RETRY;
    }
}

export function AutoRetrySettings({ onNotice }: { onNotice?: (msg: string) => void }) {
    const [data, setData] = useState<AutoRetrySettingsData>(() => loadAutoRetrySettings());

    const save = (next: AutoRetrySettingsData, notice?: string) => {
        setData(next);
        kvSet(AUTO_RETRY_STORAGE_KEY, JSON.stringify(next));
        if (notice) onNotice?.(notice);
    };

    const rowStyle = {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        padding: "12px 14px",
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div
                style={{
                    borderRadius: 18,
                    background: "var(--surface-glass, rgba(255,255,255,0.75))",
                    border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
                    overflow: "hidden",
                }}
            >
                <div style={{ padding: "12px 14px 8px", fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.55 }}>
                    付费 API 按 token 计费。关闭自动重试可避免请求失败时重复扣费，但需要你手动点重试。
                </div>

                <div style={{ ...rowStyle, borderTop: "1px solid var(--border-subtle, rgba(0,0,0,0.06))" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ width: 28, height: 28, borderRadius: 8, background: "#38bdf8", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                            <RefreshCw size={15} />
                        </span>
                        <span style={{ fontSize: 14, fontWeight: 500 }}>失败自动重试</span>
                    </span>
                    <Toggle
                        checked={data.enabled}
                        onChange={v => save({ ...data, enabled: v }, v ? "已开启失败自动重试" : "已关闭失败自动重试")}
                    />
                </div>

                <div style={{ ...rowStyle, borderTop: "1px solid var(--border-subtle, rgba(0,0,0,0.06))" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ width: 28, height: 28, borderRadius: 8, background: "#f472b6", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                            <Repeat size={15} />
                        </span>
                        <span style={{ fontSize: 14, fontWeight: 500 }}>最大重试次数</span>
                    </span>
                    <select
                        value={data.maxRetries}
                        onChange={e => save({ ...data, maxRetries: Number(e.target.value) }, `最大重试次数已设为 ${e.target.value} 次`)}
                        style={{ fontSize: 13, padding: "4px 8px", borderRadius: 8, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))", background: "transparent" }}
                    >
                        <option value={1}>1 次（建议）</option>
                        <option value={2}>2 次</option>
                        <option value={3}>3 次</option>
                    </select>
                </div>

                <div style={{ ...rowStyle, borderTop: "1px solid var(--border-subtle, rgba(0,0,0,0.06))" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ width: 28, height: 28, borderRadius: 8, background: "#2dd4bf", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                            <GitFork size={15} />
                        </span>
                        <span style={{ fontSize: 14, fontWeight: 500 }}>主 API 失败时自动切副 API</span>
                    </span>
                    <Toggle
                        checked={data.fallbackToSecondary}
                        onChange={v => save({ ...data, fallbackToSecondary: v }, v ? "已开启自动切换副 API" : "已关闭自动切换副 API")}
                    />
                </div>
            </div>
        </div>
    );
}
