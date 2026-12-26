// lib/tools/tool-shared.ts
// Shared tool execution types and low-level HTTP / media / string helpers
// used across tool-executor.ts and its modular sub-executors (mcp-client, rest-executor, toolbox-manager).

import { MEMORY_WRITE_CAPABILITY_ID } from "../internal-capability-storage";
import type { MemoryWriteScope } from "../core/tool-registry";
import { extractBase64Blocks, storeMediaBase64 } from "../media-cache-storage";

export type { MemoryWriteScope };
import { isAbortError, throwIfAborted } from "../abort-utils";
import { httpFetch, isNativeHttpAvailable } from "../native-http";

export type MemoryWriteRequest = {
    capabilityId: typeof MEMORY_WRITE_CAPABILITY_ID;
    sessionId: string;
    characterId: string;
    content: string;
    importance: number;
    reason?: string;
};

export type ToolExecutionContext = {
    appId?: string;
    sessionId?: string;
    characterId?: string;
    requestId?: string;
    sourceEngine?: "chat" | "group_chat" | "custom_app";
    memoryWriteScope?: MemoryWriteScope;
    isIsolatedBranch?: boolean;
    signal?: AbortSignal;
};

export type MediaAttachment = {
    type: "audio" | "image" | "video" | "file";
    url: string;
    title?: string;
};

export type ToolCall = {
    actor?: string;
    name: string;
    args: Record<string, unknown>;
};

export type ToolResult = {
    name: string;
    success: boolean;
    data?: string;
    error?: string;
    actorName?: string;
    actorCharacterId?: string;
    continueConversation?: boolean;
    persistToHistory?: boolean;
    userNotice?: string;
    pendingApproval?: boolean;
    pendingRequest?: MemoryWriteRequest;
    mediaAttachments?: MediaAttachment[];
};

export const MAX_RESULT_LENGTH = 2000;
const MIN_B64_MEDIA_LENGTH = 500;
export const MAX_LOCAL_DATA_RESULT_LENGTH = 12000;

export function truncate(text: string, maxChars?: number): string {
    const limit = maxChars && maxChars > 0 ? maxChars : MAX_RESULT_LENGTH;
    if (text.length > limit) return text.slice(0, limit);
    return text;
}

export function cleanToolString(value: unknown, maxLength: number): string {
    return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export function clampToolInteger(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(parsed)));
}

export function optionalStringArg(args: Record<string, unknown>, key: string): string | undefined {
    const value = args[key];
    return typeof value === "string" ? value.trim() : undefined;
}

export function requiredStringArg(args: Record<string, unknown>, key: string): string {
    const value = optionalStringArg(args, key);
    if (!value) throw new Error(`缺少必填参数 ${key}`);
    return value;
}

export function stringArrayArg(args: Record<string, unknown>, key: string): string[] | undefined {
    const value = args[key];
    if (!Array.isArray(value)) return undefined;
    return value
        .map(item => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean);
}

export function stringifyLocalDataResult(value: unknown): string {
    const json = JSON.stringify(value, null, 2);
    if (json.length <= MAX_LOCAL_DATA_RESULT_LENGTH) return json;
    return `${json.slice(0, MAX_LOCAL_DATA_RESULT_LENGTH)}\n...（结果较长，已截断；请使用字段筛选、搜索或分页继续查看）`;
}

export async function replaceBase64WithRefs(
    text: string,
    signal?: AbortSignal,
): Promise<{ text: string; attachments: MediaAttachment[] }> {
    throwIfAborted(signal);
    const blocks = extractBase64Blocks(text);
    if (blocks.length === 0) return { text, attachments: [] };

    const attachments: MediaAttachment[] = [];
    let result = text;
    let offset = 0;

    for (const block of blocks) {
        throwIfAborted(signal);
        if (block.b64.length < MIN_B64_MEDIA_LENGTH) continue;
        try {
            const { ref, category, mime } = await storeMediaBase64(block.b64, block.declaredMime);
            throwIfAborted(signal);
            const placeholder = `${ref} (${mime})`;
            const adjustedStart = block.start + offset;
            result = result.slice(0, adjustedStart) + placeholder + result.slice(adjustedStart + block.fullMatch.length);
            offset += placeholder.length - block.fullMatch.length;
            attachments.push({ type: category, url: ref });
        } catch { /* ignore invalid embedded media */ }
    }

    return { text: result, attachments };
}

export function combineAbortSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
    if (!a) return b;
    if (!b) return a;
    const anyFn = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
    if (typeof anyFn === "function") return anyFn([a, b]);
    const controller = new AbortController();
    if (a.aborted || b.aborted) {
        controller.abort();
    } else {
        const onAbort = () => controller.abort();
        a.addEventListener("abort", onAbort, { once: true });
        b.addEventListener("abort", onAbort, { once: true });
    }
    return controller.signal;
}

export async function tryLocalDevMcpProxy(
    url: string,
    options: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
): Promise<{ status: number; text: string; headers: Record<string, string> } | null> {
    if (typeof window === "undefined" || isNativeHttpAvailable()) return null;
    try {
        const res = await fetch("/__mcp_proxy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                url,
                method: options.method || "POST",
                headers: options.headers || {},
                body: options.body,
            }),
            signal: options.signal,
        });
        if (!res.ok) return null;
        const data = await res.json() as { status?: number; text?: string; headers?: Record<string, string> };
        if (typeof data.status === "number") {
            return { status: data.status, text: data.text ?? "", headers: data.headers ?? {} };
        }
        return null;
    } catch {
        return null;
    }
}

export async function proxyFetch(
    url: string,
    options: { method?: string; headers?: Record<string, string>; body?: unknown; signal?: AbortSignal; timeoutMs?: number },
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
    throwIfAborted(options.signal);

    let signal = options.signal;
    let timeoutController: AbortController | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    if (options.timeoutMs && options.timeoutMs > 0) {
        timeoutController = new AbortController();
        timeoutId = setTimeout(() => timeoutController!.abort(), options.timeoutMs);
        signal = combineAbortSignals(options.signal, timeoutController.signal);
    }

    try {
        const bodyStr = options.body === undefined
            ? undefined
            : (typeof options.body === "string" ? options.body : JSON.stringify(options.body));
        const viaDevProxy = await tryLocalDevMcpProxy(url, {
            method: options.method || "POST",
            headers: options.headers || {},
            body: bodyStr,
            signal,
        });
        if (viaDevProxy) return viaDevProxy;

        const res = await httpFetch(url, {
            method: options.method || "POST",
            headers: options.headers || {},
            signal,
            body: bodyStr,
        });

        const text = await res.text();
        throwIfAborted(options.signal);

        const headers: Record<string, string> = {};
        const sessionId = res.headers.get("mcp-session-id");
        if (sessionId) headers["mcp-session-id"] = sessionId;
        const wwwAuth = res.headers.get("www-authenticate");
        if (wwwAuth) headers["www-authenticate"] = wwwAuth;

        return { status: res.status, text, headers };
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

export async function directMcpFetch(
    url: string,
    options: { headers?: Record<string, string>; body?: unknown; signal?: AbortSignal },
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
    throwIfAborted(options.signal);
    const bodyStr = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    let res: Response;
    try {
        res = await httpFetch(url, {
            method: "POST",
            headers: options.headers,
            body: bodyStr,
            signal: options.signal,
        });
    } catch (err) {
        if (isAbortError(err)) throw err;
        const viaDevProxy = await tryLocalDevMcpProxy(url, {
            method: "POST",
            headers: options.headers,
            body: bodyStr,
            signal: options.signal,
        });
        if (viaDevProxy) return viaDevProxy;
        throw new Error(
            isNativeHttpAvailable()
                ? `直连请求失败：无法连接 MCP 服务器（${err instanceof Error ? err.message : String(err)}）。请确认服务器已启动、地址端口正确。`
                : "直连请求失败：无法连接 MCP 服务器，或被浏览器 CORS 拦截。"
                    + "请确认服务器已启动、地址端口正确，且允许了跨域（Access-Control-Allow-Origin）。",
            { cause: err },
        );
    }
    const text = await res.text();
    const headers: Record<string, string> = {};
    const sessionId = res.headers.get("mcp-session-id");
    if (sessionId) headers["mcp-session-id"] = sessionId;
    const wwwAuth = res.headers.get("www-authenticate");
    if (wwwAuth) headers["www-authenticate"] = wwwAuth;
    return { status: res.status, text, headers };
}
