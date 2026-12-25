// lib/tools/mcp-client.ts
// MCP JSON-RPC / Streamable HTTP / SSE / OAuth2 PKCE client.
// Extracted from lib/tool-executor.ts.

import type { McpServerConfig } from "../settings-types";
import { loadMcpServers, saveMcpServers } from "../tool-storage";
import {
    MCP_OAUTH_CALLBACK_STORAGE_KEY,
    MCP_OAUTH_PENDING_STORAGE_KEY,
    readStorageJson,
    removeStorageKey,
    writeStorageJson,
    type McpOAuthCallbackState,
    type McpOAuthPendingState,
} from "../mcp-oauth-state";
import { detectMediaType, storeMediaBase64, storeMediaBlob } from "../media-cache-storage";
import { attachAbortSignal, isAbortError, throwIfAborted } from "../abort-utils";
import { httpFetch, isNativeHttpAvailable } from "../native-http";
import {
    directMcpFetch,
    proxyFetch,
    replaceBase64WithRefs,
    truncate,
    tryLocalDevMcpProxy,
    type MediaAttachment,
    type ToolResult,
} from "./tool-shared";
import { extractMediaFromZip, formatHttpToolError, sniffBlobType } from "./rest-executor";

const MCP_CACHE_TTL_MS = 5 * 60 * 1000;
const _mcpResultCache = new Map<string, { expiresAt: number; result: ToolResult }>();

const MCP_PROTOCOL_VERSION = "2024-11-05";
const MCP_CLIENT_INFO = { name: "ai-virtual-phone", version: "1.0.0" };

type McpOAuthMetadata = {
    issuer?: string;
    authorization_endpoint?: string;
    token_endpoint?: string;
    registration_endpoint?: string;
    code_challenge_methods_supported?: string[];
    grant_types_supported?: string[];
    response_types_supported?: string[];
    scopes_supported?: string[];
};

type McpProtectedResourceMetadata = {
    authorization_servers?: string[];
};

type ResolvedMcpOAuthMetadata = {
    metadata: McpOAuthMetadata;
    protectedResourceMetadataUrl?: string;
    authorizationServerUrl?: string;
};

const MCP_OAUTH_MAX_AGE_MS = 10 * 60 * 1000;
const MCP_OAUTH_CALLBACK_TIMEOUT_MS = 10 * 60 * 1000;
// Per-probe timeout for OAuth metadata discovery. Candidates are tried in parallel,
// so a missing/hanging .well-known URL fails fast instead of stalling the whole flow.
const MCP_OAUTH_DISCOVERY_TIMEOUT_MS = 8000;

// In-memory caches
const _mcpSessions = new Map<string, string>(); // serverId → sessionId
const _mcpSseEndpoints = new Map<string, string>(); // serverId → resolved message endpoint URL

/**
 * Detect if an MCP server uses SSE transport (by URL pattern).
 * SSE servers typically end with /sse, Streamable HTTP with /mcp.
 */
function isSseUrl(url: string): boolean {
    return url.endsWith("/sse") || url.includes("/sse?");
}

/**
 * Discover the SSE message endpoint by connecting to the SSE URL.
 * Returns the full message endpoint URL.
 */
async function discoverSseEndpoint(serverUrl: string, serverId: string, signal?: AbortSignal): Promise<string> {
    const cached = _mcpSseEndpoints.get(serverId);
    if (cached) return cached;

    const res = await proxyFetch(serverUrl, { method: "SSE_DISCOVER", signal });
    const data = JSON.parse(res.text);
    const endpointPath = data.endpointPath;

    if (!endpointPath) {
        const debug = data.debug || "";
        throw new Error(`SSE 服务器未返回 endpoint 路径。收到: ${debug.slice(0, 200)}`);
    }

    // Resolve relative path against server URL, preserving original query params (like key=xxx)
    let fullUrl: string;
    if (endpointPath.startsWith("http")) {
        fullUrl = endpointPath;
    } else {
        const base = new URL(serverUrl);
        const endpointUrl = new URL(endpointPath, base.origin);
        // Merge original query params (e.g., key=xxx) into the endpoint URL
        for (const [k, v] of base.searchParams.entries()) {
            if (!endpointUrl.searchParams.has(k)) {
                endpointUrl.searchParams.set(k, v);
            }
        }
        fullUrl = endpointUrl.toString();
    }

    _mcpSseEndpoints.set(serverId, fullUrl);
    return fullUrl;
}

// ── MCP JSON-RPC helper ───────────────────────

let _mcpRequestId = 1;

function extractSseMessageData(text: string): string[] {
    const messages: string[] = [];
    let eventName = "";
    let dataLines: string[] = [];

    const flush = () => {
        if (dataLines.length > 0 && (!eventName || eventName === "message")) {
            const data = dataLines.join("\n").trim();
            if (data && data !== "[DONE]") messages.push(data);
        }
        eventName = "";
        dataLines = [];
    };

    for (const rawLine of text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")) {
        if (rawLine === "") {
            flush();
            continue;
        }
        if (rawLine.startsWith(":")) continue;

        const separator = rawLine.indexOf(":");
        const field = separator >= 0 ? rawLine.slice(0, separator) : rawLine;
        let value = separator >= 0 ? rawLine.slice(separator + 1) : "";
        if (value.startsWith(" ")) value = value.slice(1);

        if (field === "event") eventName = value.trim();
        else if (field === "data") dataLines.push(value);
    }

    flush();
    return messages;
}

function parseMcpJsonRpcText(text: string): { result?: unknown; error?: unknown } {
    const trimmed = text.trim();
    try {
        return JSON.parse(trimmed) as { result?: unknown; error?: unknown };
    } catch (jsonError) {
        const messages = extractSseMessageData(trimmed);
        for (const message of messages) {
            try {
                return JSON.parse(message) as { result?: unknown; error?: unknown };
            } catch {
                // Try the next SSE message before surfacing the original parse error.
            }
        }
        throw jsonError;
    }
}

function normalizeMcpJsonRpcError(error: unknown): { code: number; message: string } | undefined {
    if (!error) return undefined;
    if (typeof error === "object") {
        const record = error as Record<string, unknown>;
        const code = typeof record.code === "number" ? record.code : -1;
        const message = typeof record.message === "string" ? record.message : JSON.stringify(error);
        return { code, message };
    }
    return { code: -1, message: String(error) };
}

async function mcpRequest(
    serverUrl: string,
    method: string,
    params?: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
    isNotification?: boolean,
    useSse?: boolean,
    signal?: AbortSignal,
    directFetch?: boolean,
): Promise<{ result?: unknown; error?: { code: number; message: string }; headers: Record<string, string> }> {
    throwIfAborted(signal);
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        ...extraHeaders,
    };

    const body: Record<string, unknown> = {
        jsonrpc: "2.0",
        method,
        ...(params ? { params } : {}),
    };
    if (!isNotification) body.id = _mcpRequestId++;

    // SSE transport: use SSE_REQUEST which handles the full SSE flow
    const proxyMethod = useSse ? "SSE_REQUEST" : "POST";

    let res: { status: number; text: string; headers: Record<string, string> };
    if (directFetch) {
        if (useSse) {
            return { error: { code: -1, message: "直连模式暂不支持 SSE 传输的 MCP。请改用 Streamable HTTP 地址（通常以 /mcp 结尾），或关闭该服务器的直连模式。" }, headers: {} };
        }
        res = await directMcpFetch(serverUrl, { headers, body, signal });
    } else {
        res = await proxyFetch(serverUrl, {
            method: proxyMethod,
            headers,
            body,
            signal,
        });
    }

    if (res.status === 401) {
        // 把响应体带回去：401 可能来自应用登录网关、隧道/反代或 MCP 服务器本身，
        // 上层靠 body + WWW-Authenticate 头才能区分并给出正确指引。
        return { error: { code: 401, message: res.text.slice(0, 300) || "Unauthorized" }, headers: res.headers };
    }

    if (res.status < 200 || res.status >= 300) {
        // Try to extract detailed error from response body
        let errDetail = `HTTP ${res.status}`;
        try {
            const parsed = parseMcpJsonRpcText(res.text);
            const parsedError = normalizeMcpJsonRpcError(parsed.error);
            if (parsedError) errDetail = parsedError.message;
        } catch { errDetail += `: ${res.text.slice(0, 200)}`; }
        return { error: { code: res.status, message: errDetail }, headers: res.headers };
    }

    try {
        const json = parseMcpJsonRpcText(res.text);
        return { result: json.result, error: normalizeMcpJsonRpcError(json.error), headers: res.headers };
    } catch {
        return { error: { code: -1, message: "Invalid JSON response" }, headers: res.headers };
    }
}

// ── MCP Initialize Handshake ──────────────────

/**
 * 401 分流：同一个状态码可能来自三个完全不同的地方，指错路会让用户在
 * 「OAuth 授权」按钮上打转（服务器不支持 OAuth 时那条路是死胡同）。
 */
function describeMcpUnauthorized(wwwAuthenticate: string | undefined, bodyText: string): string {
    // 托管部署下 middleware 对 /api/tool-proxy 的登录拦截——和 MCP 服务器无关
    if (bodyText.includes("请先登录")) {
        return "鉴权失败（401）：应用登录已过期，请刷新页面重新登录后再试（与 MCP 服务器配置无关）。";
    }
    // 真正的 MCP OAuth 服务器会在 WWW-Authenticate 里带 resource_metadata；
    // 普通的 Bearer Token MCP（如黑匣子、Tavily、健康 MCP）在 Token 缺失/错误时也会返回 WWW-Authenticate: Bearer
    if (wwwAuthenticate && /resource_metadata/i.test(wwwAuthenticate)) {
        return "需要 OAuth 授权（该服务要求 OAuth 登录认证）。";
    }
    return "鉴权失败（HTTP 401）：对方服务器拒绝了当前凭证。请检查「身份验证」是否选了 Bearer、Token 是否填对（或是否过期/多复制了空格）。";
}

async function mcpInitialize(server: McpServerConfig, signal?: AbortSignal): Promise<{ success: boolean; error?: string }> {
    throwIfAborted(signal);
    // Check in-memory session cache
    const cachedSession = _mcpSessions.get(server.id);
    if (cachedSession) {
        server.sessionId = cachedSession;
        return { success: true };
    }

    // Refresh token if needed
    await ensureTokenFresh(server, signal);

    const authHeaders = buildMcpAuthHeaders(server);

    const useSse = isSseUrl(server.url);

    // For SSE: use the original SSE URL (proxy handles the full flow)
    // For Streamable HTTP: use the server URL directly
    const requestUrl = useSse ? server.url : server.url;

    // Step 1: initialize
    const initRes = await mcpRequest(requestUrl, "initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: MCP_CLIENT_INFO,
    }, authHeaders, false, useSse, signal, server.directFetch);

    // Handle 401 — 按来源分流：应用登录网关 / 真 OAuth 服务器 / Token 失效
    if (initRes.error?.code === 401) {
        return { success: false, error: describeMcpUnauthorized(initRes.headers["www-authenticate"], initRes.error.message) };
    }

    if (initRes.error) {
        return { success: false, error: initRes.error.message };
    }

    // Store session ID in memory cache
    const sessionId = initRes.headers["mcp-session-id"];
    if (sessionId) {
        server.sessionId = sessionId;
        _mcpSessions.set(server.id, sessionId);
    }

    // Step 2: send initialized notification (no id, no response expected)
    await mcpRequest(requestUrl, "notifications/initialized", {}, {
        ...authHeaders,
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
    }, true, useSse, signal, server.directFetch);

    return { success: true };
}

async function ensureTokenFresh(server: McpServerConfig, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    if (!server.accessToken || !server.tokenExpiresAt || !server.refreshToken) return;
    // Refresh if token expires within 60 seconds
    if (Date.now() < server.tokenExpiresAt - 60_000) return;

    try {
        let tokenEndpoint = server.oauthTokenEndpoint;
        if (!tokenEndpoint) {
            // We need the token endpoint — discover it from the protected resource metadata.
            const probe = await mcpRequest(server.url, "initialize", {
                protocolVersion: MCP_PROTOCOL_VERSION,
                capabilities: {},
                clientInfo: MCP_CLIENT_INFO,
            }, undefined, false, undefined, signal, server.directFetch);
            const resolved = await resolveMcpOAuthMetadata(server.url, probe.headers["www-authenticate"] || "", signal);
            tokenEndpoint = resolved.metadata.token_endpoint;
            server.oauthTokenEndpoint = tokenEndpoint;
            server.oauthAuthorizationEndpoint = resolved.metadata.authorization_endpoint;
            server.oauthRegistrationEndpoint = resolved.metadata.registration_endpoint;
            server.oauthAuthorizationServer = resolved.authorizationServerUrl;
            server.oauthProtectedResourceMetadataUrl = resolved.protectedResourceMetadataUrl;
        }
        if (!tokenEndpoint) return;

        const tokenBody: Record<string, string> = {
            grant_type: "refresh_token",
            refresh_token: server.refreshToken,
            client_id: server.oauthClientId || "ai-virtual-phone",
        };
        if (server.oauthClientSecret) tokenBody.client_secret = server.oauthClientSecret;

        const tokenRes = await proxyFetch(tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            signal,
            body: new URLSearchParams(tokenBody).toString(),
        });

        if (tokenRes.status === 200) {
            const data = JSON.parse(tokenRes.text);
            server.accessToken = data.access_token;
            if (data.refresh_token) server.refreshToken = data.refresh_token;
            server.tokenExpiresAt = data.expires_in ? Date.now() + data.expires_in * 1000 : undefined;
            persistMcpOAuthState(server);
        }
    } catch (err) {
        if (isAbortError(err)) throw err;
        // Keep the existing token if refresh fails.
    }
}

/** 用户常把 "Bearer xxx" 整段粘进 Token 栏，发出去会变成 "Bearer Bearer xxx"——这里兜底剥掉前缀。 */
function bearerAuthValue(accessToken: string): string {
    return `Bearer ${accessToken.replace(/^bearer\s+/i, "")}`;
}

function buildMcpAuthHeaders(server: McpServerConfig): Record<string, string> {
    const headers: Record<string, string> = cleanHeaders(server.headers);
    if (server.accessToken) {
        headers["Authorization"] = bearerAuthValue(server.accessToken);
    }
    return headers;
}

function getMcpSessionHeaders(server: McpServerConfig): Record<string, string> {
    const headers: Record<string, string> = cleanHeaders(server.headers);
    if (server.sessionId) headers["Mcp-Session-Id"] = server.sessionId;
    if (server.accessToken) headers["Authorization"] = bearerAuthValue(server.accessToken);
    return headers;
}

function cleanHeaders(headers?: Record<string, string>): Record<string, string> {
    const cleaned: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers || {})) {
        const headerName = key.trim();
        if (!headerName || !value) continue;
        cleaned[headerName] = value;
    }
    return cleaned;
}

function hasOAuthEndpoints(value: unknown): value is McpOAuthMetadata {
    if (!value || typeof value !== "object") return false;
    const record = value as Record<string, unknown>;
    return typeof record.authorization_endpoint === "string" && typeof record.token_endpoint === "string";
}

function parseWwwAuthenticateParam(header: string, name: string): string | undefined {
    const match = new RegExp(`${name}\\s*=\\s*(?:"([^"]+)"|([^,\\s]+))`, "i").exec(header);
    return (match?.[1] || match?.[2] || "").trim() || undefined;
}

function uniqueNonEmpty(values: Array<string | undefined>): string[] {
    return Array.from(new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))));
}

function trimTrailingSlash(value: string): string {
    return value.replace(/\/+$/, "");
}

function getProtectedResourceMetadataUrls(serverUrl: string, wwwAuthenticate: string): string[] {
    const fromHeader = parseWwwAuthenticateParam(wwwAuthenticate, "resource_metadata")
        || parseWwwAuthenticateParam(wwwAuthenticate, "resource_metadata_uri");

    const candidates: Array<string | undefined> = [fromHeader];
    try {
        const url = new URL(serverUrl);
        const pathBase = trimTrailingSlash(url.pathname || "");
        if (pathBase) {
            candidates.push(`${url.origin}${pathBase}/.well-known/oauth-protected-resource`);
        }
        candidates.push(`${url.origin}/.well-known/oauth-protected-resource`);
    } catch {
        candidates.push(`${trimTrailingSlash(serverUrl)}/.well-known/oauth-protected-resource`);
    }

    return uniqueNonEmpty(candidates);
}

function getAuthorizationServerMetadataUrls(authorizationServerUrl: string): string[] {
    const candidates: Array<string | undefined> = [];
    try {
        const url = new URL(authorizationServerUrl);
        const pathBase = trimTrailingSlash(url.pathname || "");
        if (pathBase) {
            candidates.push(`${url.origin}${pathBase}/.well-known/oauth-authorization-server`);
        }
        candidates.push(`${url.origin}/.well-known/oauth-authorization-server`);
    } catch {
        candidates.push(`${trimTrailingSlash(authorizationServerUrl)}/.well-known/oauth-authorization-server`);
    }
    return uniqueNonEmpty(candidates);
}

async function fetchJsonObject(url: string, signal?: AbortSignal): Promise<unknown | null> {
    try {
        const res = await proxyFetch(url, { method: "GET", signal, timeoutMs: MCP_OAUTH_DISCOVERY_TIMEOUT_MS });
        if (res.status < 200 || res.status >= 300) return null;
        const parsed = JSON.parse(res.text);
        return parsed && typeof parsed === "object" ? parsed : null;
    } catch (err) {
        // A user-initiated abort cancels the whole flow; a per-probe timeout (or any
        // network error) just means this candidate failed — skip it and try the rest.
        if (signal?.aborted) throw err;
        return null;
    }
}

async function resolveAuthorizationServerMetadata(
    authorizationServerUrl: string,
    signal?: AbortSignal,
): Promise<{ metadata: McpOAuthMetadata; metadataUrl: string } | null> {
    // Probe all candidate URLs in parallel, then pick the first valid one in priority order.
    const metadataUrls = getAuthorizationServerMetadataUrls(authorizationServerUrl);
    const fetched = await Promise.all(
        metadataUrls.map((metadataUrl) => fetchJsonObject(metadataUrl, signal).then((parsed) => ({ metadataUrl, parsed }))),
    );
    for (const { metadataUrl, parsed } of fetched) {
        if (hasOAuthEndpoints(parsed)) {
            return { metadata: parsed, metadataUrl };
        }
    }
    return null;
}

async function resolveMcpOAuthMetadata(
    serverUrl: string,
    wwwAuthenticate = "",
    signal?: AbortSignal,
): Promise<ResolvedMcpOAuthMetadata> {
    // Probe all protected-resource metadata candidates in parallel; evaluate results
    // in priority order so behaviour matches the old sequential loop, minus the stalls.
    const prmUrls = getProtectedResourceMetadataUrls(serverUrl, wwwAuthenticate);
    const fetched = await Promise.all(
        prmUrls.map((url) => fetchJsonObject(url, signal).then((parsed) => ({ url, parsed }))),
    );

    for (const { url: protectedResourceMetadataUrl, parsed } of fetched) {
        if (!parsed) continue;

        if (hasOAuthEndpoints(parsed)) {
            return { metadata: parsed, protectedResourceMetadataUrl };
        }

        const protectedResource = parsed as McpProtectedResourceMetadata;
        const authorizationServers = Array.isArray(protectedResource.authorization_servers)
            ? protectedResource.authorization_servers.filter((url): url is string => typeof url === "string" && Boolean(url.trim()))
            : [];

        // Resolve the linked authorization servers in parallel, first valid in priority order.
        const resolvedList = await Promise.all(
            authorizationServers.map((authorizationServerUrl) =>
                resolveAuthorizationServerMetadata(authorizationServerUrl, signal).then((resolved) => ({ authorizationServerUrl, resolved })),
            ),
        );
        for (const { authorizationServerUrl, resolved } of resolvedList) {
            if (resolved) {
                return {
                    metadata: resolved.metadata,
                    protectedResourceMetadataUrl,
                    authorizationServerUrl,
                };
            }
        }
    }

    throw new Error("无法发现 OAuth 授权端点——该服务器可能不支持 OAuth。若已有 Token，直接填入「访问 Token」即可，无需授权。");
}

function persistMcpOAuthState(server: McpServerConfig): void {
    const servers = loadMcpServers();
    const idx = servers.findIndex(s => s.id === server.id);
    if (idx >= 0) {
        servers[idx] = {
            ...servers[idx],
            accessToken: server.accessToken,
            refreshToken: server.refreshToken,
            tokenExpiresAt: server.tokenExpiresAt,
            oauthClientId: server.oauthClientId,
            oauthClientSecret: server.oauthClientSecret,
            oauthTokenEndpoint: server.oauthTokenEndpoint,
            oauthAuthorizationEndpoint: server.oauthAuthorizationEndpoint,
            oauthRegistrationEndpoint: server.oauthRegistrationEndpoint,
            oauthAuthorizationServer: server.oauthAuthorizationServer,
            oauthProtectedResourceMetadataUrl: server.oauthProtectedResourceMetadataUrl,
        };
        saveMcpServers(servers);
    }
}

function clearMcpOAuthFlow(): void {
    removeStorageKey(MCP_OAUTH_PENDING_STORAGE_KEY);
    removeStorageKey(MCP_OAUTH_CALLBACK_STORAGE_KEY);
}

function consumeStoredOAuthCallback(expectedState: string): McpOAuthCallbackState | null {
    const callback = readStorageJson<McpOAuthCallbackState>(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    if (!callback || callback.state !== expectedState) return null;
    removeStorageKey(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    return callback;
}

export async function completePendingMcpOAuthCallback(): Promise<{ completed: boolean; success?: boolean; error?: string; serverName?: string }> {
    const pending = readStorageJson<McpOAuthPendingState>(MCP_OAUTH_PENDING_STORAGE_KEY);
    const callback = readStorageJson<McpOAuthCallbackState>(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    if (!pending || !callback || pending.state !== callback.state) {
        return { completed: false };
    }

    if (Date.now() - pending.createdAt > MCP_OAUTH_MAX_AGE_MS) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: "OAuth 授权已过期，请重新授权。", serverName: pending.serverName };
    }

    if (callback.error) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: callback.error, serverName: pending.serverName };
    }

    if (!callback.code) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: "OAuth 回调没有返回授权码。", serverName: pending.serverName };
    }

    try {
        const tokenBody: Record<string, string> = {
            grant_type: "authorization_code",
            code: callback.code,
            redirect_uri: pending.redirectUri,
            client_id: pending.clientId,
            code_verifier: pending.codeVerifier,
        };
        if (pending.clientSecret) tokenBody.client_secret = pending.clientSecret;

        const tokenRes = await proxyFetch(pending.tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(tokenBody).toString(),
        });

        if (tokenRes.status !== 200) {
            clearMcpOAuthFlow();
            return { completed: true, success: false, error: `Token 请求失败: ${tokenRes.text.slice(0, 200)}`, serverName: pending.serverName };
        }

        const tokenData = JSON.parse(tokenRes.text);
        const servers = loadMcpServers();
        const idx = servers.findIndex(s => s.id === pending.serverId);
        const now = Date.now();
        const baseServer: McpServerConfig = idx >= 0 ? servers[idx] : {
            id: pending.serverId,
            name: pending.serverName,
            description: pending.serverDescription,
            url: pending.serverUrl,
            enabled: pending.serverEnabled,
            headers: pending.serverHeaders,
            createdAt: pending.createdAt,
            updatedAt: now,
        };

        const nextServer: McpServerConfig = {
            ...baseServer,
            name: baseServer.name || pending.serverName,
            url: baseServer.url || pending.serverUrl,
            accessToken: tokenData.access_token,
            refreshToken: tokenData.refresh_token,
            tokenExpiresAt: tokenData.expires_in ? now + tokenData.expires_in * 1000 : undefined,
            oauthClientId: pending.clientId,
            oauthClientSecret: pending.clientSecret,
            oauthTokenEndpoint: pending.tokenEndpoint,
            oauthAuthorizationEndpoint: pending.authorizationEndpoint,
            oauthRegistrationEndpoint: pending.registrationEndpoint,
            oauthAuthorizationServer: pending.authorizationServerUrl,
            oauthProtectedResourceMetadataUrl: pending.protectedResourceMetadataUrl,
            updatedAt: now,
        };

        if (idx >= 0) {
            servers[idx] = nextServer;
        } else {
            servers.unshift(nextServer);
        }
        saveMcpServers(servers);
        clearMcpOAuthFlow();
        return { completed: true, success: true, serverName: nextServer.name };
    } catch (err) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: err instanceof Error ? err.message : String(err), serverName: pending.serverName };
    }
}

// ── MCP REST Endpoint Execution ───────────────

export async function executeMcpRestEndpoint(
    server: McpServerConfig,
    ep: NonNullable<McpServerConfig["restEndpoints"]>[number],
    args: Record<string, unknown>,
    signal?: AbortSignal,
): Promise<ToolResult> {
    try {
        throwIfAborted(signal);
        const cacheKey = server.cacheResult !== false
            ? `${server.id}:rest:${ep.name}:${JSON.stringify(args)}`
            : null;
        if (cacheKey) {
            const cached = _mcpResultCache.get(cacheKey);
            if (cached && cached.expiresAt > Date.now()) {
                return { ...cached.result };
            }
        }

        let url = ep.url.trim();
        const usedInUrl = new Set<string>();
        url = url.replace(/\{\{\{?([^}]+)\}?\}\}/g, (_, key: string) => {
            const trimmed = key.trim();
            usedInUrl.add(trimmed);
            const val = args[trimmed];
            return val !== undefined && val !== null ? String(val) : "";
        });

        const headers: Record<string, string> = { ...(server.headers || {}) };
        let body: string | undefined;
        const remainingEntries = Object.entries(args).filter(([k]) => !usedInUrl.has(k));

        if (ep.method === "GET" || ep.method === "DELETE") {
            if (remainingEntries.length > 0) {
                const u = new URL(url);
                for (const [k, v] of remainingEntries) {
                    if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
                }
                url = u.toString();
            }
        } else {
            headers["Content-Type"] = headers["Content-Type"] || "application/json";
            body = JSON.stringify(Object.fromEntries(remainingEntries));
        }

        let status = 0;
        let text = "";
        try {
            const res = await httpFetch(url, {
                method: ep.method,
                headers,
                body,
                signal,
            });
            status = res.status;
            text = await res.text();
        } catch (err) {
            if (isAbortError(err)) throw err;
            const viaDevProxy = await tryLocalDevMcpProxy(url, {
                method: ep.method,
                headers,
                body,
                signal,
            });
            if (!viaDevProxy) throw err;
            status = viaDevProxy.status;
            text = viaDevProxy.text;
        }
        if (status < 200 || status >= 300) {
            return { name: ep.name, success: false, error: `HTTP ${status}: ${truncate(text, 300)}` };
        }
        const toolResult: ToolResult = {
            name: ep.name,
            success: true,
            data: truncate(text, server.maxResultChars),
        };
        if (cacheKey) {
            _mcpResultCache.set(cacheKey, { expiresAt: Date.now() + MCP_CACHE_TTL_MS, result: toolResult });
        }
        return toolResult;
    } catch (err) {
        if (isAbortError(err)) throw err;
        return { name: ep.name, success: false, error: err instanceof Error ? err.message : String(err) };
    }
}

// ── MCP Tool Execution (with handshake) ───────

export async function executeMcpTool(server: McpServerConfig, toolName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    try {
        throwIfAborted(signal);
        const cacheKey = server.cacheResult !== false
            ? `${server.id}:${toolName}:${JSON.stringify(args)}`
            : null;
        if (cacheKey) {
            const cached = _mcpResultCache.get(cacheKey);
            if (cached && cached.expiresAt > Date.now()) {
                return { ...cached.result };
            }
        }
        // Ensure initialized
        const init = await mcpInitialize(server, signal);
        if (!init.success) {
            return { name: toolName, success: false, error: init.error || "MCP 初始化失败" };
        }

        const useSse = isSseUrl(server.url);
        const requestUrl = server.url;
        const res = await mcpRequest(requestUrl, "tools/call", {
            name: toolName,
            arguments: args,
        }, getMcpSessionHeaders(server), false, useSse, signal, server.directFetch);

        // Session expired — retry once
        if (res.error?.code === 401 || res.error?.code === 404) {
            server.sessionId = undefined;
            _mcpSessions.delete(server.id);
            _mcpSseEndpoints.delete(server.id);
            const reinit = await mcpInitialize(server, signal);
            if (!reinit.success) {
                return { name: toolName, success: false, error: reinit.error || "MCP 重新初始化失败" };
            }
            const retry = await mcpRequest(server.url, "tools/call", {
                name: toolName,
                arguments: args,
            }, getMcpSessionHeaders(server), false, useSse, signal, server.directFetch);

            if (retry.error) {
                return { name: toolName, success: false, error: retry.error.message };
            }
            const retryResult = await extractMcpToolResult(toolName, retry.result, signal, server.maxResultChars);
            if (cacheKey && retryResult.success) {
                _mcpResultCache.set(cacheKey, { expiresAt: Date.now() + MCP_CACHE_TTL_MS, result: retryResult });
            }
            return retryResult;
        }

        if (res.error) {
            return { name: toolName, success: false, error: res.error.message };
        }

        const extracted = await extractMcpToolResult(toolName, res.result, signal, server.maxResultChars);
        if (cacheKey && extracted.success) {
            _mcpResultCache.set(cacheKey, { expiresAt: Date.now() + MCP_CACHE_TTL_MS, result: extracted });
        }
        return extracted;
    } catch (err) {
        if (isAbortError(err)) throw err;
        return { name: toolName, success: false, error: String(err) };
    }
}

async function extractMcpToolResult(toolName: string, result: unknown, signal?: AbortSignal, maxResultChars?: number): Promise<ToolResult> {
    throwIfAborted(signal);
    const r = result as { content?: { type?: string; text?: string; data?: string; mimeType?: string }[] } | undefined;
    const textParts: string[] = [];
    const mcpAttachments: MediaAttachment[] = [];

    if (Array.isArray(r?.content)) {
        for (const c of r.content) {
            throwIfAborted(signal);
            if (c.type === "text" && c.text) {
                textParts.push(c.text);
            } else if ((c.type === "image" || c.type === "resource") && c.data) {
                try {
                    const { ref, category } = await storeMediaBase64(c.data, c.mimeType);
                    throwIfAborted(signal);
                    mcpAttachments.push({ type: category, url: ref });
                } catch { /* skip */ }
            }
        }
    }

    const data = textParts.length > 0 ? textParts.join("\n") : JSON.stringify(result);
    const { text: processed, attachments: b64Attachments } = await replaceBase64WithRefs(data, signal);
    const allAttachments = [...mcpAttachments, ...b64Attachments];

    const toolResult: ToolResult = { name: toolName, success: true, data: truncate(processed, maxResultChars) };
    if (allAttachments.length > 0) {
        toolResult.mediaAttachments = allAttachments;
        const labels = allAttachments.map(a => ({ audio: "音频", image: "图片", video: "视频", file: "文件" })[a.type] || "文件");
        const unique = [...new Set(labels)];
        toolResult.data = allAttachments.length === 1
            ? `${unique[0]}已自动发送给用户。不要再用文字标签描述或重复发送。`
            : `${unique.join("/")}已自动发送给用户（共 ${allAttachments.length} 个）。不要再用文字标签描述或重复发送。`;
    }
    return toolResult;
}

// ── MCP Tool Discovery (with handshake) ───────

export async function discoverMcpTools(serverUrl: string, server?: McpServerConfig): Promise<{ name: string; description: string; inputSchema: object }[]> {
    // Initialize if server object provided
    if (server) {
        const init = await mcpInitialize(server);
        if (!init.success) throw new Error(init.error || "初始化失败");
    }

    const headers = server ? getMcpSessionHeaders(server) : { "MCP-Protocol-Version": MCP_PROTOCOL_VERSION };

    const useSse = isSseUrl(serverUrl);
    const res = await mcpRequest(serverUrl, "tools/list", {}, headers, false, useSse, undefined, server?.directFetch);

    if (res.error) throw new Error(res.error.message);

    const tools = (res.result as { tools?: unknown[] })?.tools;
    if (!Array.isArray(tools)) return [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return tools.map((t: any) => ({
        name: t.name,
        description: t.description || "",
        inputSchema: t.inputSchema || {},
    }));
}

// ══════════════════════════════════════════════
// OAuth 2.1 + PKCE
// ══════════════════════════════════════════════

function generateCodeVerifier(): string {
    const array = new Uint8Array(32);
    crypto.getRandomValues(array);
    return btoa(String.fromCharCode(...array)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function generateCodeChallenge(verifier: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(verifier);
    const hash = await crypto.subtle.digest("SHA-256", data);
    return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

/**
 * Start OAuth authorization flow for an MCP server.
 * Opens a popup for user to authorize. Returns when authorization is complete.
 */
function renderMcpOAuthPopupLoading(popup: Window, server: McpServerConfig): void {
    const targetName = /notion/i.test(`${server.name} ${server.url}`) ? "Notion" : "MCP";
    const title = `正在连接 ${targetName}`;
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title}</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f7f7f8;
      color: #111827;
    }
    .wrap {
      width: min(360px, calc(100vw - 48px));
      text-align: center;
    }
    .mark {
      width: 42px;
      height: 42px;
      margin: 0 auto 18px;
      border: 2px solid rgba(17, 24, 39, 0.16);
      border-top-color: #111827;
      border-radius: 50%;
      animation: spin 0.9s linear infinite;
    }
    h1 {
      margin: 0;
      font-size: 18px;
      line-height: 1.4;
      font-weight: 700;
      letter-spacing: 0;
    }
    p {
      margin: 10px 0 0;
      color: #6b7280;
      font-size: 13px;
      line-height: 1.6;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #111827; color: #f9fafb; }
      .mark { border-color: rgba(249, 250, 251, 0.18); border-top-color: #f9fafb; }
      p { color: #9ca3af; }
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="mark" aria-hidden="true"></div>
    <h1><span id="label">${title}</span><span id="dots">...</span></h1>
    <p>正在准备授权页面，请不要关闭这个窗口。</p>
  </main>
  <script>
    var dots = document.getElementById("dots");
    var n = 0;
    setInterval(function () {
      n = (n + 1) % 4;
      dots.textContent = ".".repeat(n);
    }, 420);
  </script>
</body>
</html>`;

    try {
        popup.document.open();
        popup.document.write(html);
        popup.document.close();
    } catch { /* If the popup is not writable, it will remain about:blank. */ }
}

export async function startMcpOAuth(server: McpServerConfig): Promise<{ success: boolean; error?: string }> {
    // Open popup IMMEDIATELY (synchronous, from user click context) to avoid browser blocking
    const popup = window.open("about:blank", "mcp_oauth", "width=600,height=700,left=200,top=100");
    if (!popup) {
        return { success: false, error: "浏览器阻止了弹窗，请允许弹窗后重试" };
    }
    renderMcpOAuthPopupLoading(popup, server);

    try {
        // Step 1: Probe server to get www-authenticate header
        const probe = await mcpRequest(server.url, "initialize", {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: MCP_CLIENT_INFO,
        });

        if (probe.error?.code !== 401) {
            popup.close();
            const init = await mcpInitialize(server);
            return init;
        }

        // Step 2: Discover OAuth metadata. Notion MCP follows RFC 9470 protected
        // resource metadata, which then points to RFC 8414 authorization metadata.
        let resolvedMetadata: ResolvedMcpOAuthMetadata;
        try {
            resolvedMetadata = await resolveMcpOAuthMetadata(server.url, probe.headers["www-authenticate"] || "");
        } catch (err) {
            popup.close();
            return { success: false, error: err instanceof Error ? err.message : "无法获取 OAuth 元数据" };
        }

        const metadata = resolvedMetadata.metadata;
        const authEndpoint = metadata.authorization_endpoint;
        const tokenEndpoint = metadata.token_endpoint;
        const registrationEndpoint = metadata.registration_endpoint;

        if (!authEndpoint || !tokenEndpoint) {
            popup.close();
            return { success: false, error: "OAuth 元数据缺少必要端点" };
        }

        // Step 4: Dynamic client registration (if endpoint available)
        let clientId = server.oauthClientId || "ai-virtual-phone";
        let clientSecret: string | undefined = server.oauthClientSecret;
        const redirectUri = `${window.location.origin}/api/oauth-callback`;

        if (registrationEndpoint && !server.oauthClientId) {
            const regRes = await proxyFetch(registrationEndpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: {
                    client_name: "AI Virtual Phone",
                    redirect_uris: [redirectUri],
                    grant_types: ["authorization_code", "refresh_token"],
                    response_types: ["code"],
                    token_endpoint_auth_method: "none",
                },
            });

            if (regRes.status === 200 || regRes.status === 201) {
                const regData = JSON.parse(regRes.text);
                clientId = regData.client_id || clientId;
                clientSecret = regData.client_secret;
            } else {
                popup.close();
                return { success: false, error: `OAuth 动态客户端注册失败: ${regRes.text.slice(0, 200)}` };
            }
        }

        // Step 5: PKCE
        const codeVerifier = generateCodeVerifier();
        const codeChallenge = await generateCodeChallenge(codeVerifier);

        // Step 6: Open authorization popup
        const state = crypto.randomUUID();
        const authUrl = new URL(authEndpoint);
        authUrl.searchParams.set("response_type", "code");
        authUrl.searchParams.set("client_id", clientId);
        authUrl.searchParams.set("redirect_uri", redirectUri);
        authUrl.searchParams.set("code_challenge", codeChallenge);
        authUrl.searchParams.set("code_challenge_method", "S256");
        authUrl.searchParams.set("state", state);

        writeStorageJson(MCP_OAUTH_PENDING_STORAGE_KEY, {
            state,
            serverId: server.id,
            serverName: server.name,
            serverDescription: server.description,
            serverUrl: server.url,
            serverEnabled: server.enabled,
            serverHeaders: server.headers,
            redirectUri,
            codeVerifier,
            clientId,
            clientSecret,
            authorizationEndpoint: authEndpoint,
            tokenEndpoint,
            registrationEndpoint,
            authorizationServerUrl: resolvedMetadata.authorizationServerUrl,
            protectedResourceMetadataUrl: resolvedMetadata.protectedResourceMetadataUrl,
            createdAt: Date.now(),
        } satisfies McpOAuthPendingState);
        removeStorageKey(MCP_OAUTH_CALLBACK_STORAGE_KEY);

        // Navigate the already-opened popup to the auth URL
        popup.location.href = authUrl.toString();
        const authCode = await waitForAuthCallback(popup, state);
        if (!authCode) {
            return { success: false, error: "授权被取消，或等待超过 10 分钟仍未完成。" };
        }

        // Step 7: Exchange code for token
        const tokenBody: Record<string, string> = {
            grant_type: "authorization_code",
            code: authCode,
            redirect_uri: redirectUri,
            client_id: clientId,
            code_verifier: codeVerifier,
        };
        if (clientSecret) tokenBody.client_secret = clientSecret;

        const tokenRes = await proxyFetch(tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(tokenBody).toString(),
        });

        if (tokenRes.status !== 200) {
            clearMcpOAuthFlow();
            return { success: false, error: `Token 请求失败: ${tokenRes.text.slice(0, 200)}` };
        }

        const tokenData = JSON.parse(tokenRes.text);
        server.accessToken = tokenData.access_token;
        server.refreshToken = tokenData.refresh_token;
        server.tokenExpiresAt = tokenData.expires_in ? Date.now() + tokenData.expires_in * 1000 : undefined;
        server.oauthClientId = clientId;
        server.oauthClientSecret = clientSecret;
        server.oauthTokenEndpoint = tokenEndpoint;
        server.oauthAuthorizationEndpoint = authEndpoint;
        server.oauthRegistrationEndpoint = registrationEndpoint;
        server.oauthAuthorizationServer = resolvedMetadata.authorizationServerUrl;
        server.oauthProtectedResourceMetadataUrl = resolvedMetadata.protectedResourceMetadataUrl;

        persistMcpOAuthState(server);
        clearMcpOAuthFlow();

        return { success: true };
    } catch (err) {
        try { popup.close(); } catch { /* ignore */ }
        return { success: false, error: String(err) };
    }
}

/**
 * Wait for the OAuth callback from an already-opened popup.
 */
function waitForAuthCallback(popup: Window, expectedState: string): Promise<string | null> {
    return new Promise((resolve) => {
        const timeout = setTimeout(() => {
            cleanup();
            resolve(null);
        }, MCP_OAUTH_CALLBACK_TIMEOUT_MS);

        function finishFromCallback(callback: McpOAuthCallbackState | null): boolean {
            if (!callback) return false;
            cleanup();
            if (callback.error) {
                resolve(null);
            } else {
                resolve(callback.code || null);
            }
            return true;
        }

        function checkStoredCallback(): boolean {
            return finishFromCallback(consumeStoredOAuthCallback(expectedState));
        }

        // Listen for postMessage from the callback page
        function onMessage(e: MessageEvent) {
            if (e.origin !== window.location.origin) return;
            if (e.data?.type !== "mcp-oauth-callback") return;
            if (e.data.state !== expectedState) return;

            cleanup();
            if (e.data.error) {
                resolve(null);
            } else {
                resolve(e.data.code || null);
            }
        }

        function onStorage(e: StorageEvent) {
            if (e.key !== MCP_OAUTH_CALLBACK_STORAGE_KEY) return;
            checkStoredCallback();
        }

        window.addEventListener("message", onMessage);
        window.addEventListener("storage", onStorage);

        // Also poll for popup close (user closed manually)
        const closeCheck = setInterval(() => {
            if (checkStoredCallback()) return;
            if (popup.closed) {
                cleanup();
                resolve(null);
            }
        }, 1000);

        function cleanup() {
            clearTimeout(timeout);
            clearInterval(closeCheck);
            window.removeEventListener("message", onMessage);
            window.removeEventListener("storage", onStorage);
            try { popup?.close(); } catch { /* ignore */ }
        }
    });
}

// ── Format results for prompt injection ───────

