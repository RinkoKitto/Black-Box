// lib/api-log-storage.ts
// 本地 API 调用日志（仅保存在本机，最多保留最近 300 条；绝不记录 API Key 与完整提示词）。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const API_LOGS_KEY = "safehouse_api_logs_v1";
const MAX_API_LOGS = 300;
registerKvMigration(API_LOGS_KEY);

export type ApiLogEntry = {
    id: string;
    timestamp: string;
    source: string;
    apiLabel: string;
    model: string;
    endpointHost: string;
    durationMs: number;
    ok: boolean;
    errorMessage?: string;
};

export function loadApiLogs(): ApiLogEntry[] {
    const raw = kvGet(API_LOGS_KEY);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as ApiLogEntry[]) : [];
    } catch {
        return [];
    }
}

export function appendApiLog(entry: Omit<ApiLogEntry, "id" | "timestamp">): void {
    try {
        const current = loadApiLogs();
        const next: ApiLogEntry = {
            ...entry,
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            timestamp: new Date().toISOString(),
            // 仅保留简短错误摘要，防止意外写入过长响应体
            errorMessage: entry.errorMessage ? entry.errorMessage.slice(0, 260) : undefined,
        };
        const trimmed = [next, ...current].slice(0, MAX_API_LOGS);
        kvSet(API_LOGS_KEY, JSON.stringify(trimmed));
    } catch {
        // 日志写入失败绝不影响主流程
    }
}

export function clearApiLogs(): void {
    kvSet(API_LOGS_KEY, "[]");
}

export function safeHostOf(url: string): string {
    try {
        const u = new URL(url);
        return `${u.host}${u.pathname}`;
    } catch {
        return url.slice(0, 64);
    }
}
