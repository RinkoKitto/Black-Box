// lib/tools/rest-executor.ts
// REST tool template engine, ZIP/media blob sniffer, and HTTP executor.
// Extracted from lib/tool-executor.ts.

import type { RestToolConfig } from "../settings-types";
import { detectMediaType, storeMediaBlob } from "../media-cache-storage";
import { attachAbortSignal, isAbortError, throwIfAborted } from "../abort-utils";
import { httpFetch } from "../native-http";
import {
    proxyFetch,
    replaceBase64WithRefs,
    truncate,
    type MediaAttachment,
    type ToolResult,
} from "./tool-shared";

const MEDIA_EXTENSIONS = /\.(png|jpe?g|gif|webp|mp3|wav|ogg|flac|mp4|webm|mkv|pdf)$/i;
const MIME_FROM_EXT: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac",
    mp4: "video/mp4", webm: "video/webm", mkv: "video/x-matroska",
    pdf: "application/pdf",
};

export async function extractMediaFromZip(blob: Blob): Promise<{ attachments: MediaAttachment[]; summary: string } | null> {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(blob);
    const attachments: MediaAttachment[] = [];
    const summaries: string[] = [];
    for (const [filename, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const extMatch = filename.match(MEDIA_EXTENSIONS);
        if (!extMatch) continue;
        const ext = extMatch[1].toLowerCase();
        const mime = MIME_FROM_EXT[ext] || "application/octet-stream";
        const { category } = detectMediaType("", mime);
        const bytes = await entry.async("uint8array");
        const fileBlob = new Blob([bytes as unknown as BlobPart], { type: mime });
        const ref = await storeMediaBlob(fileBlob, mime, category);
        attachments.push({ type: category, url: ref, title: filename });
        summaries.push(`[${category}: ${filename}]`);
    }
    return attachments.length > 0 ? { attachments, summary: summaries.join(", ") } : null;
}

export async function sniffBlobType(blob: Blob): Promise<{ mime: string; category: "audio" | "image" | "video" | "file"; isZip: boolean }> {
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (header[0] === 0x50 && header[1] === 0x4B && header[2] === 0x03 && header[3] === 0x04) {
        return { mime: "application/zip", category: "file", isZip: true };
    }
    if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4E && header[3] === 0x47) {
        return { mime: "image/png", category: "image", isZip: false };
    }
    if (header[0] === 0xFF && header[1] === 0xD8 && header[2] === 0xFF) {
        return { mime: "image/jpeg", category: "image", isZip: false };
    }
    if (header[0] === 0x47 && header[1] === 0x49 && header[2] === 0x46) {
        return { mime: "image/gif", category: "image", isZip: false };
    }
    if (header[0] === 0x52 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x46) {
        if (header[8] === 0x57 && header[9] === 0x45 && header[10] === 0x42 && header[11] === 0x50) {
            return { mime: "image/webp", category: "image", isZip: false };
        }
        if (header[8] === 0x57 && header[9] === 0x41 && header[10] === 0x56 && header[11] === 0x45) {
            return { mime: "audio/wav", category: "audio", isZip: false };
        }
    }
    if (header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33) {
        return { mime: "audio/mpeg", category: "audio", isZip: false };
    }
    if (header[0] === 0xFF && (header[1] === 0xFB || header[1] === 0xF3 || header[1] === 0xF2)) {
        return { mime: "audio/mpeg", category: "audio", isZip: false };
    }
    if (header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46) {
        return { mime: "application/pdf", category: "file", isZip: false };
    }
    return { mime: "application/octet-stream", category: "file", isZip: false };
}

// ── REST execution (direct or via proxy) ──────

const TEMPLATE_PLACEHOLDER_RE = /\{\{\{\s*([^{}\s]+)\s*\}\}\}|\{\{\s*([^{}\s]+)\s*\}\}/g;
const WHOLE_TEMPLATE_PLACEHOLDER_RE = /^\s*(?:\{\{\{\s*([^{}\s]+)\s*\}\}\}|\{\{\s*([^{}\s]+)\s*\}\})\s*$/;

type TemplateValueLookup = {
    found: boolean;
    value?: unknown;
    consumedKey?: string;
};

function resolveTemplateValue(values: Record<string, unknown>, key: string): TemplateValueLookup {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
        return { found: true, value: values[key], consumedKey: key };
    }

    const parts = key.split(".").filter(Boolean);
    if (parts.length <= 1 || !Object.prototype.hasOwnProperty.call(values, parts[0])) {
        return { found: false };
    }

    let current: unknown = values[parts[0]];
    for (const part of parts.slice(1)) {
        if (!current || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, part)) {
            return { found: false };
        }
        current = (current as Record<string, unknown>)[part];
    }

    return { found: true, value: current, consumedKey: parts[0] };
}

function stringifyTemplateValue(value: unknown, encodeForUrl = false): string {
    const text = typeof value === "string"
        ? value
        : value === null || value === undefined
            ? ""
            : typeof value === "object"
                ? JSON.stringify(value)
                : String(value);
    return encodeForUrl ? encodeURIComponent(text) : text;
}

function renderTemplateString(
    template: string,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
    options?: { encodeForUrl?: boolean },
): string {
    return template.replace(TEMPLATE_PLACEHOLDER_RE, (_match, rawKey: string | undefined, encodedKey: string | undefined) => {
        const key = (rawKey || encodedKey || "").trim();
        const resolved = resolveTemplateValue(values, key);
        if (!resolved.found) throw new Error(`工具模板缺少参数：${key}`);
        if (resolved.consumedKey) consumedKeys.add(resolved.consumedKey);
        return stringifyTemplateValue(resolved.value, rawKey ? false : options?.encodeForUrl);
    });
}

function renderBodyTemplateValue(
    value: unknown,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
): unknown {
    if (typeof value === "string") {
        const whole = value.match(WHOLE_TEMPLATE_PLACEHOLDER_RE);
        if (whole) {
            const key = (whole[1] || whole[2] || "").trim();
            const resolved = resolveTemplateValue(values, key);
            if (!resolved.found) throw new Error(`请求体模板缺少参数：${key}`);
            if (resolved.consumedKey) consumedKeys.add(resolved.consumedKey);
            return resolved.value;
        }
        return renderTemplateString(value, values, consumedKeys);
    }

    if (Array.isArray(value)) {
        return value.map(item => renderBodyTemplateValue(item, values, consumedKeys));
    }

    if (value && typeof value === "object") {
        const rendered: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(value)) {
            rendered[key] = renderBodyTemplateValue(child, values, consumedKeys);
        }
        return rendered;
    }

    return value;
}

function renderRestBodyTemplate(
    template: string,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
): unknown {
    let parsed: unknown;
    try {
        parsed = JSON.parse(template);
    } catch {
        throw new Error("请求体模板不是有效 JSON");
    }
    return renderBodyTemplateValue(parsed, values, consumedKeys);
}

function renderRestHeaders(
    headers: Record<string, string>,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
): Record<string, string> {
    const rendered: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
        rendered[key] = renderTemplateString(value, values, consumedKeys);
    }
    return rendered;
}

export async function executeRestTool(tool: RestToolConfig, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    try {
        throwIfAborted(signal);
        const typedFixed: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.fixedParams || {})) {
            if (v === "true") { typedFixed[k] = true; }
            else if (v === "false") { typedFixed[k] = false; }
            else if (v !== "" && !isNaN(Number(v))) { typedFixed[k] = Number(v); }
            else { typedFixed[k] = v; }
        }
        const mergedArgs = { ...args, ...typedFixed };
        const consumedKeys = new Set<string>();
        const headers: Record<string, string> = renderRestHeaders({ ...tool.headers }, mergedArgs, consumedKeys);

        let url = renderTemplateString(tool.endpoint, mergedArgs, consumedKeys, { encodeForUrl: true });
        let body: unknown = undefined;

        if (tool.method === "GET") {
            const params = new URLSearchParams();
            for (const [k, v] of Object.entries(mergedArgs)) {
                if (!consumedKeys.has(k) && v !== undefined && v !== "") params.set(k, String(v));
            }
            const query = params.toString();
            if (query) {
                const sep = url.includes("?") ? "&" : "?";
                url = `${url}${sep}${query}`;
            }
        } else {
            headers["Content-Type"] = headers["Content-Type"] || "application/json";
            body = tool.bodyTemplate?.trim()
                ? renderRestBodyTemplate(tool.bodyTemplate.trim(), mergedArgs, consumedKeys)
                : mergedArgs;
        }

        let resStatus: number;
        let resText: string;
        let binaryAttachments: MediaAttachment[] | undefined;

        if (tool.directFetch ?? true) {
            const controller = new AbortController();
            const detachExternalAbort = attachAbortSignal(controller, signal);
            const timeout = setTimeout(() => controller.abort(), 120_000);
            const fetchOptions: RequestInit = { method: tool.method, headers, signal: controller.signal };
            if (body !== undefined && tool.method !== "GET") {
                fetchOptions.body = JSON.stringify(body);
            }
            let res: Response;
            try {
                res = await httpFetch(url, fetchOptions);
                throwIfAborted(signal);
                resStatus = res.status;
            } finally {
                clearTimeout(timeout);
                detachExternalAbort();
            }

            if (resStatus >= 200 && resStatus < 300) {
                const ct = (res.headers.get("content-type") || "").toLowerCase();
                const isBinaryCt = ct.includes("zip") || ct.includes("octet-stream") || ct.includes("pdf")
                    || ct.startsWith("image/") || ct.startsWith("audio/") || ct.startsWith("video/");

                if (isBinaryCt) {
                    const blob = await res.blob();
                    throwIfAborted(signal);
                    const sniffed = await sniffBlobType(blob);
                    throwIfAborted(signal);

                    if (sniffed.isZip || ct.includes("zip")) {
                        const extracted = await extractMediaFromZip(blob).catch(() => null);
                        if (extracted) {
                            binaryAttachments = extracted.attachments;
                            resText = extracted.summary;
                        } else {
                            const ref = await storeMediaBlob(blob, sniffed.mime, "file");
                            throwIfAborted(signal);
                            binaryAttachments = [{ type: "file", url: ref, title: "archive.zip" }];
                            resText = "[file: archive.zip]";
                        }
                    } else {
                        const mime = sniffed.mime !== "application/octet-stream" ? sniffed.mime : (blob.type || ct);
                        const category = sniffed.category;
                        const ext = mime.split("/").pop() || "bin";
                        const ref = await storeMediaBlob(blob, mime, category);
                        throwIfAborted(signal);
                        binaryAttachments = [{ type: category, url: ref, title: `file.${ext}` }];
                        resText = `[${category}: file.${ext}]`;
                    }
                } else {
                    resText = await res.text();
                    throwIfAborted(signal);
                }
            } else {
                resText = await res.text();
                throwIfAborted(signal);
            }
        } else {
            const res = await proxyFetch(url, { method: tool.method, headers, body, signal });
            resStatus = res.status;
            if (resStatus >= 200 && resStatus < 300) {
                try {
                    const parsed = JSON.parse(res.text);
                    if (parsed._binary && parsed.data) {
                        const ct = (parsed.contentType || "").toLowerCase();
                        const raw = Uint8Array.from(atob(parsed.data), c => c.charCodeAt(0));
                        const blob = new Blob([raw], { type: ct });
                        throwIfAborted(signal);
                        const sniffed = await sniffBlobType(blob);
                        throwIfAborted(signal);

                        if (sniffed.isZip || ct.includes("zip")) {
                            const extracted = await extractMediaFromZip(blob).catch(() => null);
                            if (extracted) {
                                binaryAttachments = extracted.attachments;
                                resText = extracted.summary;
                            } else {
                                const ref = await storeMediaBlob(blob, sniffed.mime, "file");
                                throwIfAborted(signal);
                                binaryAttachments = [{ type: "file", url: ref, title: "archive.zip" }];
                                resText = "[file: archive.zip]";
                            }
                        } else {
                            const mime = sniffed.mime !== "application/octet-stream" ? sniffed.mime : (ct || "application/octet-stream");
                            const category = sniffed.category;
                            const ext = mime.split("/").pop() || "bin";
                            const ref = await storeMediaBlob(blob, mime, category);
                            throwIfAborted(signal);
                            binaryAttachments = [{ type: category, url: ref, title: `file.${ext}` }];
                            resText = `[${category}: file.${ext}]`;
                        }
                    } else {
                        resText = res.text;
                    }
                } catch {
                    resText = res.text;
                }
            } else {
                resText = res.text;
            }
        }

        if (resStatus < 200 || resStatus >= 300) {
            return { name: tool.name, success: false, error: formatHttpToolError(resStatus, resText) };
        }

        if (binaryAttachments?.length) {
            const labels = binaryAttachments.map(a => ({ audio: "音频", image: "图片", video: "视频", file: "文件" })[a.type] || "文件");
            const unique = [...new Set(labels)];
            return {
                name: tool.name, success: true,
                data: `${unique.join("/")}已自动发送给用户（共 ${binaryAttachments.length} 个）。不要再用文字标签描述或重复发送。`,
                mediaAttachments: binaryAttachments,
            };
        }

        const { text: processed, attachments } = await replaceBase64WithRefs(resText, signal);
        throwIfAborted(signal);
        const result: ToolResult = { name: tool.name, success: true, data: truncate(processed) };
        if (attachments.length > 0) {
            result.mediaAttachments = attachments;
            const labels = attachments.map(a => ({ audio: "音频", image: "图片", video: "视频", file: "文件" })[a.type] || "文件");
            const unique = [...new Set(labels)];
            result.data = attachments.length === 1
                ? `${unique[0]}已自动发送给用户。不要再用文字标签描述或重复发送。`
                : `${unique.join("/")}已自动发送给用户（共 ${attachments.length} 个）。不要再用文字标签描述或重复发送。`;
        }
        return result;
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
            if (signal?.aborted) throw err;
            return { name: tool.name, success: false, error: "REST 工具请求超时（120秒）" };
        }
        return { name: tool.name, success: false, error: err instanceof Error ? err.message : String(err) };
    }
}

export function formatHttpToolError(status: number, text: string): string {
    try {
        const parsed = JSON.parse(text) as { error?: unknown; cause?: unknown; url?: unknown };
        if (typeof parsed.error === "string" && parsed.error.trim()) {
            const parts = [`HTTP ${status}: ${parsed.error.trim()}`];
            if (typeof parsed.cause === "string" && parsed.cause.trim() && !parsed.error.includes(parsed.cause)) {
                parts.push(`原因：${parsed.cause.trim()}`);
            }
            if (typeof parsed.url === "string" && parsed.url.trim()) {
                parts.push(`地址：${parsed.url.trim()}`);
            }
            return parts.join("\n");
        }
    } catch {
        // Non-JSON error bodies are shown as-is below.
    }
    return `HTTP ${status}: ${text.slice(0, 200)}`;
}

// ══════════════════════════════════════════════
// MCP Protocol Implementation
// ══════════════════════════════════════════════

