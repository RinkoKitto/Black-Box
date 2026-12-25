// lib/tool-executor.ts
// Tool call parser, composite orchestrator, and dispatcher.
// Heavy subsystems live in dedicated modules:
// - lib/tools/mcp-client.ts       (MCP JSON-RPC / SSE / OAuth2 PKCE)
// - lib/tools/rest-executor.ts    (REST template engine & HTTP/ZIP executor)
// - lib/tools/toolbox-manager.ts  (AI toolbox CRUD)
// - features/music/tools.ts       (Music control tools via lib/core/tool-registry)

import type {
    CompositeToolConfig,
    CompositeToolStep,
    InternalCapabilityConfig,
} from "./settings-types";
import {
    loadCompositeTools,
    loadCompositeToolPackages,
    loadRestTools,
    loadRestToolPackages,
    loadMcpServers,
    expandToolNameMacros,
    toolNameMatches,
} from "./tool-storage";
import { characterWorkspace, agentComputerRequest, isAgentComputerConfigured } from "./agent-computer";
import {
    AGENT_COMPUTER_CAPABILITY_ID,
    CALENDAR_MANAGEMENT_CAPABILITY_ID,
    LOCAL_DATA_LIBRARY_CAPABILITY_ID,
    MEMORY_MANAGE_CAPABILITY_ID,
    MEMORY_WRITE_CAPABILITY_ID,
    SEND_FILE_CAPABILITY_ID,
    TIMED_WAKE_CAPABILITY_ID,
    getInternalCapability,
} from "./internal-capability-storage";
import { loadMemoryEntriesByType, saveMemoryEntry, loadMemoryConfig } from "./memory-storage";
import { retrieveMemoriesForPrompt } from "./memory-service";
import { executeRegisteredTool, isMainlineMemoryWriteBlocked } from "./core/tool-registry";
import type { MemoryEntry } from "./memory-types";
import { loadCharacters } from "./character-storage";
import {
    clockForCalendarOwner,
    deleteCalendarScheduleItem,
    loadCalendarWeekPlan,
    loadOwnerCalendarPlans,
    upsertCalendarScheduleItem,
} from "./calendar-storage";
import type { CalendarOwnerType, CalendarScheduleItem } from "./calendar-types";
import {
    formatIsoDate,
    getWeekDates,
    getWeekStartIso,
    getWeekdayLabel,
    isCalendarTimeRangeAllowed,
    normalizeTime,
    parseIsoDate,
    sanitizeScheduleEmoji,
    sortScheduleItems,
} from "./calendar-utils";
import {
    inspectLocalDataFields,
    listLocalDataDirectory,
    readLocalDataFile,
    readLocalDataRecord,
    searchLocalDataRecords,
} from "./local-data-fs";
import { makeTimedWakeId, saveTimedWakeSchedule } from "./timed-wake-storage";
import { resolveUserIdentity } from "./settings-storage";
import {
    addTodoItem,
    completeTodoByKeyword,
    markMedicationTakenByKeyword,
} from "./life-hub/storage";
import { isAbortError, throwIfAborted } from "./abort-utils";
import { storeMediaBlob } from "./media-cache-storage";
import {
    clampToolInteger,
    cleanToolString,
    optionalStringArg,
    proxyFetch,
    requiredStringArg,
    stringArrayArg,
    stringifyLocalDataResult,
    truncate,
    type MediaAttachment,
    type MemoryWriteRequest,
    type ToolCall,
    type ToolExecutionContext,
    type ToolResult,
} from "./tools/tool-shared";
import { executeToolboxManagementTool, isToolboxManagementToolName } from "./tools/toolbox-manager";
import { executeRestTool } from "./tools/rest-executor";
import {
    executeMcpRestEndpoint,
    executeMcpTool,
    discoverMcpTools,
    startMcpOAuth,
    completePendingMcpOAuthCallback,
} from "./tools/mcp-client";

export type {
    MediaAttachment,
    MemoryWriteRequest,
    ToolCall,
    ToolExecutionContext,
    ToolResult,
};

export {
    discoverMcpTools,
    startMcpOAuth,
    completePendingMcpOAuthCallback,
};

function isSupportedChatToolContext(
    context?: ToolExecutionContext,
): context is ToolExecutionContext & { characterId: string } {
    return Boolean(
        context?.characterId
        && (
            (context.appId === "chat" && context.sourceEngine === "chat")
            || (context.appId === "group_chat" && context.sourceEngine === "group_chat")
        ),
    );
}


export type ToolFetch = { actor?: string; name: string };

/**
 * Parse ["角色名"获取指令:动作类别名] or [获取指令:动作类别名] tags.
 * Backward compatible with the old 获取工具 wording.
 * Does NOT strip tags from text (raw text preserved in history).
 */
export function parseToolFetches(text: string): ToolFetch[] {
    const results: ToolFetch[] = [];
    const pattern = /\[[""\u201C]?([^""\u201D\]]*?)[""\u201D]?\s*(?:获取指令|获取工具)[:：]\s*([^\]]+?)\s*\]/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
        results.push({ actor: match[1]?.trim() || undefined, name: match[2].trim() });
    }
    return results;
}


type ParsedToolCallSpan = {
    start: number;
    end: number;
    actor?: string;
    name: string;
    argsRaw: string;
};

function cleanToolActor(raw: string): string | undefined {
    const actor = raw.trim().replace(/^["“]+|["”]+$/g, "").trim();
    return actor || undefined;
}

function parseToolArgsJson(raw: string): Record<string, unknown> | null {
    const trimmed = raw.trim();
    const parseObject = (text: string): Record<string, unknown> | null => {
        try {
            const parsed = JSON.parse(text) as unknown;
            if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
                return parsed as Record<string, unknown>;
            }
        } catch { /* try fallback below */ }
        return null;
    };
    return parseObject(trimmed) || parseObject(trimmed.replace(/'/g, '"'));
}

function parseToolCallAt(text: string, start: number): ParsedToolCallSpan | null {
    if (text[start] !== "[") return null;

    let opener = -1;
    for (let i = start + 1; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === "\n" || ch === "]") return null;
        if (ch === "(" || ch === "（") {
            opener = i;
            break;
        }
    }
    if (opener < 0) return null;

    const header = text.slice(start + 1, opener).trim();
    const actionMatch = /^(.*?)\s*(?:执行动作|工具调用)\s*[:：]\s*(.+)$/.exec(header);
    if (!actionMatch) return null;

    const actor = cleanToolActor(actionMatch[1] || "");
    const name = actionMatch[2].trim();
    if (!name) return null;

    let depth = 1;
    let quote: '"' | "'" | null = null;
    let escaped = false;
    for (let i = opener + 1; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            if (escaped) {
                escaped = false;
            } else if (ch === "\\") {
                escaped = true;
            } else if (ch === quote) {
                quote = null;
            }
            continue;
        }

        if (ch === "\"" || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === "]" && depth === 1) {
            const argsRaw = text.slice(opener + 1, i);
            if (parseToolArgsJson(argsRaw)) {
                return {
                    start,
                    end: i + 1,
                    actor,
                    name,
                    argsRaw,
                };
            }
            continue;
        }
        if (ch === "(" || ch === "（") {
            depth += 1;
            continue;
        }
        if (ch !== ")" && ch !== "）") continue;

        depth -= 1;
        if (depth !== 0) continue;

        let closeBracket = i + 1;
        while (closeBracket < text.length && /\s/.test(text[closeBracket])) closeBracket += 1;
        if (text[closeBracket] !== "]") return null;

        return {
            start,
            end: closeBracket + 1,
            actor,
            name,
            argsRaw: text.slice(opener + 1, i),
        };
    }

    return null;
}

export function findToolCallEnd(text: string, start: number): number | null {
    return parseToolCallAt(text, start)?.end ?? null;
}

export function parseToolCalls(text: string): { cleanText: string; toolCalls: ToolCall[] } {
    const toolCalls: ToolCall[] = [];
    const spans: ParsedToolCallSpan[] = [];

    let pos = 0;
    while (pos < text.length) {
        const start = text.indexOf("[", pos);
        if (start < 0) break;
        const span = parseToolCallAt(text, start);
        if (!span) {
            pos = start + 1;
            continue;
        }
        const args = parseToolArgsJson(span.argsRaw) || {};
        toolCalls.push({ name: span.name, args, actor: span.actor });
        spans.push(span);
        pos = span.end;
    }

    let cleanText = "";
    let cursor = 0;
    for (const span of spans) {
        cleanText += text.slice(cursor, span.start);
        cursor = span.end;
    }
    cleanText += text.slice(cursor);
    cleanText = cleanText.replace(/\n{3,}/g, "\n\n").trim();
    return { cleanText, toolCalls };
}

// ── Execute tool calls (unified entry) ────────

export async function executeToolCalls(toolCalls: ToolCall[], context?: ToolExecutionContext): Promise<ToolResult[]> {
    throwIfAborted(context?.signal);
    const mcpServerCallCounts = new Map<string, number>();
    return Promise.all(toolCalls.map(call => executeSingleToolCall(call, context, { depth: 0, mcpServerCallCounts })));
}

type ToolExecutionHint = {
    depth: number;
    toolType?: CompositeToolStep["toolType"];
    toolId?: string;
    serverId?: string;
    mcpServerCallCounts?: Map<string, number>;
};

const MAX_COMPOSITE_DEPTH = 2;

function buildToolNameMacroContext(context?: ToolExecutionContext) {
    const characterName = context?.characterId
        ? loadCharacters().find(character => character.id === context.characterId)?.name
        : undefined;
    const userName =
        resolveUserIdentity(context?.characterId, context?.appId)?.name
        || resolveUserIdentity(undefined, context?.appId)?.name
        || "用户";
    return { characterName, userName };
}

async function executeSingleToolCall(
    call: ToolCall,
    context: ToolExecutionContext | undefined,
    hint: ToolExecutionHint,
): Promise<ToolResult> {
    throwIfAborted(context?.signal);
    const registeredResult = await executeRegisteredTool(
        { id: call.name, name: call.name, arguments: call.args ?? {} },
        {
            characterId: context?.characterId ?? "",
            sessionId: context?.sessionId,
            isGroup: context?.sourceEngine === "group_chat",
            memoryScope: context?.memoryScope,
            isIsolatedBranch: isMainlineMemoryWriteBlocked(context),
        },
    );
    if (registeredResult) {
        return {
            name: registeredResult.name,
            success: registeredResult.success,
            data: registeredResult.data,
            error: registeredResult.error,
            continueConversation: registeredResult.continueConversation ?? true,
            persistToHistory: registeredResult.persistToHistory ?? true,
            userNotice: registeredResult.userNotice,
        };
    }
    const preferredType = hint.toolType && hint.toolType !== "auto" && hint.toolType !== "script" ? hint.toolType : undefined;
    const restTools = loadRestTools();
    const restPackages = loadRestToolPackages();
    const restPackageIds = new Set(restPackages.map(pkg => pkg.id));
    const enabledRestPackageIds = new Set(restPackages.filter(pkg => pkg.enabled).map(pkg => pkg.id));
    const compositeTools = loadCompositeTools();
    const compositePackages = loadCompositeToolPackages();
    const compositePackageIds = new Set(compositePackages.map(pkg => pkg.id));
    const enabledCompositePackageIds = new Set(compositePackages.filter(pkg => pkg.enabled).map(pkg => pkg.id));
    const mcpServers = loadMcpServers();
    const nameMacroContext = buildToolNameMacroContext(context);

    const tryInternal = async () => {
        const internalResult = await executeInternalTool(call, context);
        return internalResult ? normalizeInternalToolResult(internalResult) : null;
    };

    const tryRest = () => {
        const restTool = restTools.find(t => (
            t.enabled
            && (!hint.toolId || t.id === hint.toolId)
            && toolNameMatches(t.name, call.name, nameMacroContext)
            && (!t.packageId || !restPackageIds.has(t.packageId) || enabledRestPackageIds.has(t.packageId))
        ));
        if (restTool) return executeRestTool(restTool, call.args, context?.signal);
        return null;
    };

    const tryMcp = () => {
        for (const server of mcpServers) {
            if (!server.enabled) continue;
            if (hint.serverId && server.id !== hint.serverId) continue;
            if (server.scope === "characters" && context?.characterId) {
                if (!server.allowedCharacterIds?.includes(context.characterId)) continue;
            }
            if (server.connectionType === "rest") {
                const ep = (server.restEndpoints || []).find(item => item.name.trim() === call.name);
                if (!ep) continue;
                if (server.maxCallsPerReply && server.maxCallsPerReply > 0 && hint.mcpServerCallCounts) {
                    const prev = hint.mcpServerCallCounts.get(server.id) || 0;
                    if (prev >= server.maxCallsPerReply) {
                        return Promise.resolve<ToolResult>({
                            name: call.name,
                            success: false,
                            error: `已达到「${server.name}」单次回复最多调用 ${server.maxCallsPerReply} 个工具的限制，请直接根据已获得的信息回复。`,
                        });
                    }
                    hint.mcpServerCallCounts.set(server.id, prev + 1);
                }
                const effectiveArgs = server.injectActor && nameMacroContext.characterName
                    ? { ...call.args, _actor: nameMacroContext.characterName }
                    : call.args;
                return executeMcpRestEndpoint(server, ep, effectiveArgs, context?.signal);
            }
            if (!server.discoveredTools) continue;
            if (server.enabledToolNames !== undefined && !server.enabledToolNames.includes(call.name)) {
                continue;
            }
            if (server.discoveredTools.find(t => t.name === call.name)) {
                if (server.maxCallsPerReply && server.maxCallsPerReply > 0 && hint.mcpServerCallCounts) {
                    const prev = hint.mcpServerCallCounts.get(server.id) || 0;
                    if (prev >= server.maxCallsPerReply) {
                        return Promise.resolve<ToolResult>({
                            name: call.name,
                            success: false,
                            error: `已达到「${server.name}」单次回复最多调用 ${server.maxCallsPerReply} 个工具的限制，请直接根据已获得的信息回复。`,
                        });
                    }
                    hint.mcpServerCallCounts.set(server.id, prev + 1);
                }
                const effectiveArgs = server.injectActor && nameMacroContext.characterName
                    ? { ...call.args, _actor: nameMacroContext.characterName }
                    : call.args;
                return executeMcpTool(server, call.name, effectiveArgs, context?.signal);
            }
        }
        return null;
    };

    const tryComposite = () => {
        const compositeTool = compositeTools.find(t => (
            t.enabled
            && (!hint.toolId || t.id === hint.toolId)
            && toolNameMatches(t.name, call.name, nameMacroContext)
            && (!t.packageId || !compositePackageIds.has(t.packageId) || enabledCompositePackageIds.has(t.packageId))
        ));
        if (compositeTool) return executeCompositeTool(compositeTool, call.args, context, hint.depth);
        return null;
    };

    if (preferredType === "internal") {
        const result = await tryInternal();
        return result || { name: call.name, success: false, error: "动作未找到" };
    }
    if (preferredType === "rest") return tryRest() || { name: call.name, success: false, error: "动作未找到" };
    if (preferredType === "mcp") return tryMcp() || { name: call.name, success: false, error: "动作未找到" };
    if (preferredType === "composite") return tryComposite() || { name: call.name, success: false, error: "动作未找到" };

    const internalResult = await tryInternal();
    throwIfAborted(context?.signal);
    if (internalResult) return internalResult;

    const restResult = tryRest();
    if (restResult) return restResult;

    const compositeResult = tryComposite();
    if (compositeResult) return compositeResult;

    const mcpResult = tryMcp();
    if (mcpResult) return mcpResult;

    return { name: call.name, success: false, error: "动作未找到" };
}

type CompositeStepResult = {
    name: string;
    success: boolean;
    data?: string;
    json?: unknown;
    error?: string;
    userNotice?: string;
};

function tryParseCompositeJson(text: string | undefined): unknown {
    if (!text?.trim()) return undefined;
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

function resolveCompositePath(path: string, scope: Record<string, unknown>): unknown {
    const parts = path.split(".").map(part => part.trim()).filter(Boolean);
    let current: unknown = scope;
    for (const part of parts) {
        if (current && typeof current === "object" && part in current) {
            current = (current as Record<string, unknown>)[part];
        } else {
            return "";
        }
    }
    return current ?? "";
}

function renderCompositeString(value: string, scope: Record<string, unknown>): unknown {
    const whole = value.match(/^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/);
    if (whole) return resolveCompositePath(whole[1], scope);
    return value.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, path: string) => {
        const resolved = resolveCompositePath(path, scope);
        if (resolved === undefined || resolved === null) return "";
        if (typeof resolved === "string") return resolved;
        try {
            return JSON.stringify(resolved);
        } catch {
            return String(resolved);
        }
    });
}

function renderCompositeValue(value: unknown, scope: Record<string, unknown>): unknown {
    if (typeof value === "string") return renderCompositeString(value, scope);
    if (Array.isArray(value)) return value.map(item => renderCompositeValue(item, scope));
    if (value && typeof value === "object") {
        const result: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
            result[key] = renderCompositeValue(child, scope);
        }
        return result;
    }
    return value;
}

function renderCompositeArgs(template: string | undefined, scope: Record<string, unknown>): Record<string, unknown> {
    if (!template?.trim()) return {};
    let parsed: unknown;
    try {
        parsed = JSON.parse(template);
    } catch {
        throw new Error("组合步骤 argsTemplate 必须是合法 JSON");
    }
    const rendered = renderCompositeValue(parsed, scope);
    if (!rendered || typeof rendered !== "object" || Array.isArray(rendered)) {
        throw new Error("组合步骤 argsTemplate 渲染后必须是对象");
    }
    return rendered as Record<string, unknown>;
}

function formatCompositeDefaultOutput(stepResults: CompositeStepResult[]): string {
    return stepResults.map((result, index) => {
        const body = result.success ? (result.data || result.userNotice || "执行成功") : (result.error || result.userNotice || "执行失败");
        return `步骤 ${index + 1}「${result.name}」${result.success ? "成功" : "失败"}：${body}`;
    }).join("\n\n");
}

function stringifyCompositeScriptReturn(value: unknown): string {
    if (value === undefined) return "";
    if (typeof value === "string") return value;
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value);
    }
}

async function executeCompositeScriptStep(
    tool: CompositeToolConfig,
    step: CompositeToolStep,
    stepArgs: Record<string, unknown>,
    scope: Record<string, unknown>,
): Promise<ToolResult> {
    const script = step.script?.trim();
    if (!script) {
        return { name: step.name || step.saveAs || "脚本步骤", success: false, error: "script 不能为空" };
    }

    try {
        const AsyncFunction = Object.getPrototypeOf(async function () { /* noop */ }).constructor as {
            new (...args: string[]): (...values: unknown[]) => Promise<unknown>;
        };
        const runner = new AsyncFunction("input", "steps", "last", "args", "context", script);
        const value = await runner(
            scope.input,
            scope.steps,
            scope.last,
            stepArgs,
            {
                toolId: tool.id,
                toolName: tool.name,
                stepId: step.id,
                stepName: step.name || step.saveAs || "脚本步骤",
                saveAs: step.saveAs,
            },
        );
        return {
            name: step.name || step.saveAs || "脚本步骤",
            success: true,
            data: truncate(stringifyCompositeScriptReturn(value)),
        };
    } catch (err) {
        const error = err instanceof Error ? (err.stack || err.message) : String(err);
        return {
            name: step.name || step.saveAs || "脚本步骤",
            success: false,
            error,
        };
    }
}

async function executeCompositeTool(
    tool: CompositeToolConfig,
    args: Record<string, unknown>,
    context: ToolExecutionContext | undefined,
    depth: number,
): Promise<ToolResult> {
    throwIfAborted(context?.signal);
    const toolDisplayName = expandToolNameMacros(tool.name, buildToolNameMacroContext(context));
    if (depth >= MAX_COMPOSITE_DEPTH) {
        return { name: toolDisplayName, success: false, error: "组合工具嵌套层级过深" };
    }
    if (!Array.isArray(tool.steps) || tool.steps.length === 0) {
        return { name: toolDisplayName, success: false, error: "组合工具没有配置步骤" };
    }

    const steps: Record<string, CompositeStepResult> = {};
    const stepResults: CompositeStepResult[] = [];
    const mediaAttachments: MediaAttachment[] = [];
    let last: CompositeStepResult = { name: "", success: true, data: "" };

    try {
        for (let index = 0; index < tool.steps.length; index += 1) {
            throwIfAborted(context?.signal);
            const step = tool.steps[index];
            const scope = { input: args, last, steps };
            const stepArgs = renderCompositeArgs(step.argsTemplate, scope);
            let result: ToolResult;
            if (step.toolType === "script") {
                result = await executeCompositeScriptStep(tool, step, stepArgs, scope);
            } else {
                if (!step.toolName?.trim()) throw new Error(`步骤 ${index + 1} 缺少 toolName`);
                result = await executeSingleToolCall(
                    { name: step.toolName.trim(), args: stepArgs },
                    context,
                    {
                        depth: depth + 1,
                        toolType: step.toolType,
                        toolId: step.toolId,
                        serverId: step.serverId,
                    },
                );
            }
            throwIfAborted(context?.signal);
            const stored: CompositeStepResult = {
                name: result.name,
                success: result.success,
                data: result.data,
                json: tryParseCompositeJson(result.data),
                error: result.error,
                userNotice: result.userNotice,
            };
            const key = step.saveAs?.trim() || step.id || `step${index + 1}`;
            steps[key] = stored;
            last = stored;
            stepResults.push(stored);
            mediaAttachments.push(...(result.mediaAttachments || []));
            if (!result.success) {
                return {
                    name: toolDisplayName,
                    success: false,
                    error: `步骤 ${index + 1}「${step.toolType === "script" ? (step.name || step.saveAs || "脚本步骤") : step.toolName}」失败：${result.error || result.userNotice || "未知错误"}`,
                    mediaAttachments: mediaAttachments.length > 0 ? mediaAttachments : undefined,
                };
            }
        }

        const scope = { input: args, last, steps };
        const renderedOutput = tool.outputTemplate?.trim()
            ? renderCompositeString(tool.outputTemplate, scope)
            : formatCompositeDefaultOutput(stepResults);
        const output = typeof renderedOutput === "string"
            ? renderedOutput
            : JSON.stringify(renderedOutput, null, 2);
        return {
            name: toolDisplayName,
            success: true,
            data: truncate(output),
            userNotice: `${toolDisplayName}完成`,
            mediaAttachments: mediaAttachments.length > 0 ? mediaAttachments : undefined,
        };
    } catch (err) {
        if (isAbortError(err)) throw err;
        return {
            name: toolDisplayName,
            success: false,
            error: err instanceof Error ? err.message : String(err),
            mediaAttachments: mediaAttachments.length > 0 ? mediaAttachments : undefined,
        };
    }
}

function normalizeInternalToolResult(result: ToolResult): ToolResult {
    return {
        ...result,
        continueConversation: true,
        persistToHistory: true,
    };
}

async function executeInternalTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult | null> {
    if (isCalendarToolName(call.name)) return executeCalendarTool(call, context);
    if (isLocalDataToolName(call.name)) return executeLocalDataTool(call);
    if (isToolboxManagementToolName(call.name)) return executeToolboxManagementTool(call);
    if (call.name === "发送文件") return executeSendFileTool(call);
    if (call.name === "角色电脑") return executeAgentComputerTool(call, context);
    if (call.name === "稍后主动联系" || call.name === "设置定时醒来") return executeTimedWakeTool(call, context);
    if (isMemoryManageToolName(call.name)) return executeMemoryManageTool(call, context);

    if (call.name !== "写入记忆") return null;

    const capability = getInternalCapability(MEMORY_WRITE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "写入记忆能力未启用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "写入记忆能力未启用",
        };
    }

    return executeMemoryWriteTool(call.args, capability, context);
}

function isCalendarToolName(name: string): boolean {
    return name === "查看日程"
        || name === "添加日程"
        || name === "修改日程"
        || name === "取消日程"
        || name === "添加待办"
        || name === "完成待办"
        || name === "打卡吃药";
}

function isLocalDataToolName(name: string): boolean {
    return name === "列出资料目录"
        || name === "读取资料文件"
        || name === "查看资料字段"
        || name === "搜索资料记录"
        || name === "读取资料记录";
}


async function executeLocalDataTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(LOCAL_DATA_LIBRARY_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "本地资料库能力未启用",
            userNotice: "本地资料库能力未启用",
        };
    }

    try {
        let data: unknown;
        if (call.name === "列出资料目录") {
            data = await listLocalDataDirectory({
                path: optionalStringArg(call.args, "path"),
                limit: Number(call.args.limit),
                offset: Number(call.args.offset),
            });
        } else if (call.name === "读取资料文件") {
            data = await readLocalDataFile({
                path: requiredStringArg(call.args, "path"),
                limit: Number(call.args.limit),
                offset: Number(call.args.offset),
                fields: stringArrayArg(call.args, "fields"),
                select: stringArrayArg(call.args, "select"),
            });
        } else if (call.name === "查看资料字段") {
            data = await inspectLocalDataFields({
                path: requiredStringArg(call.args, "path"),
                sample: Number(call.args.sample),
            });
        } else if (call.name === "搜索资料记录") {
            data = await searchLocalDataRecords({
                path: optionalStringArg(call.args, "path"),
                query: typeof call.args.query === "string" ? call.args.query : "",
                limit: Number(call.args.limit),
                offset: Number(call.args.offset),
                fields: stringArrayArg(call.args, "fields"),
                select: stringArrayArg(call.args, "select"),
            });
        } else {
            data = await readLocalDataRecord({
                path: requiredStringArg(call.args, "path"),
                key: requiredStringArg(call.args, "key"),
                fields: stringArrayArg(call.args, "fields"),
                select: stringArrayArg(call.args, "select"),
            });
        }

        return {
            name: call.name,
            success: true,
            data: stringifyLocalDataResult(data),
            userNotice: `${call.name}完成`,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            userNotice: `${call.name}失败：${message}`,
        };
    }
}


async function executeCalendarTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(CALENDAR_MANAGEMENT_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "日历管理能力未启用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "日历管理能力未启用",
        };
    }

    if (!isSupportedChatToolContext(context)) {
        return {
            name: call.name,
            success: false,
            error: "当前场景暂不支持日历管理动作",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "当前场景暂不支持日历管理动作",
        };
    }

    try {
        switch (call.name) {
            case "查看日程":
                return executeCalendarListTool(call.args, context.characterId);
            case "添加日程":
                return executeCalendarAddTool(call.args, context.characterId);
            case "修改日程":
                return executeCalendarUpdateTool(call.args, context.characterId);
            case "取消日程":
                return executeCalendarDeleteTool(call.args, context.characterId);
            case "添加待办": {
                const text = typeof call.args.text === "string" ? call.args.text.trim() : "";
                if (!text) return { name: call.name, success: false, error: "待办内容不能为空" };
                const owner = call.args.owner === "character" ? "character" : "user";
                const charName = loadCharacters().find(c => c.id === context.characterId)?.name;
                const item = addTodoItem({
                    ownerType: owner,
                    ownerId: owner === "user" ? "self" : context.characterId,
                    text,
                    createdBy: "character",
                    createdByName: charName,
                });
                return {
                    name: call.name,
                    success: true,
                    data: `已记录到${owner === "user" ? "用户" : "角色"}待办清单：「${item.text}」`,
                    userNotice: `已帮你记入待办：${item.text}`,
                };
            }
            case "完成待办": {
                const keyword = typeof call.args.keyword === "string" ? call.args.keyword.trim() : "";
                if (!keyword) return { name: call.name, success: false, error: "请提供待办关键词" };
                const owner = call.args.owner === "character" ? "character" : "user";
                const charName = loadCharacters().find(c => c.id === context.characterId)?.name;
                const matched = completeTodoByKeyword(owner, owner === "user" ? "self" : context.characterId, keyword, charName);
                if (!matched) {
                    return { name: call.name, success: false, error: `未找到包含「${keyword}」的未完成待办` };
                }
                return {
                    name: call.name,
                    success: true,
                    data: `已将待办「${matched.text}」打勾完成`,
                    userNotice: `已帮你打勾待办：${matched.text}`,
                };
            }
            case "打卡吃药": {
                const keyword = typeof call.args.keyword === "string" ? call.args.keyword.trim() : "";
                const res = markMedicationTakenByKeyword(keyword);
                if (!res.matched) {
                    return { name: call.name, success: false, error: "今日没有待打卡的吃药提醒" };
                }
                return {
                    name: call.name,
                    success: true,
                    data: `已为「${res.medName}」完成今日吃药打卡`,
                    userNotice: `已帮你打卡吃药：${res.medName}`,
                };
            }
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${call.name}失败：${message}`,
        };
    }

    return {
        name: call.name,
        success: false,
        error: "未知日历管理动作",
        continueConversation: false,
        persistToHistory: false,
        userNotice: "未知日历管理动作",
    };
}

function isMemoryManageToolName(name: string): boolean {
    return name === "检索记忆" || name === "整理记忆";
}

/** 记忆管理：角色主动翻回忆（三维检索）/ 沉淀反思（固化循环手动触发）。 */
async function executeMemoryManageTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(MEMORY_MANAGE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "记忆管理能力未启用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "记忆管理能力未启用",
        };
    }
    if (!isSupportedChatToolContext(context)) {
        return {
            name: call.name,
            success: false,
            error: "当前场景暂不支持记忆管理动作",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "当前场景暂不支持记忆管理动作",
        };
    }
    const characterId = context.characterId;
    try {
        if (call.name === "检索记忆") {
            const query = cleanToolString(call.args.query ?? call.args.q ?? call.args.keyword, 200);
            if (!query) {
                return {
                    name: call.name, success: false, error: "缺少 query 参数",
                    continueConversation: false, persistToHistory: false, userNotice: "缺少检索内容",
                };
            }
            const limit = numberArg(call.args.limit, 1, 10, 5);
            const memConfig = loadMemoryConfig();
            const results = await retrieveMemoriesForPrompt(characterId, query, memConfig).catch(() => null);
            const top = (results ?? []).slice(0, limit).map(entry => ({
                kind: entry.kind ?? "summary",
                salience: entry.salience ?? Math.round(entry.importance * 10),
                content: entry.content,
                createdAt: entry.createdAt,
            }));
            return {
                name: call.name,
                success: true,
                data: truncate(JSON.stringify({ query, count: top.length, memories: top })),
                continueConversation: true,
                persistToHistory: true,
                userNotice: "检索了记忆",
            };
        }
        // 整理记忆
        const data = "旧版自动反思整理器已下线，请前往「黑匣子」记忆宫殿进行第一人称记忆整理。";
        return {
            name: call.name,
            success: true,
            data,
            continueConversation: true,
            persistToHistory: true,
            userNotice: "整理了记忆",
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${call.name}失败：${message}`,
        };
    }
}

function executeCalendarListTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const explicit = normalizeCalendarDate(args.date ?? args.weekDate ?? args.week_date, { fallbackToToday: false });
    const date = explicit || clockForCalendarOwner("character", characterId).dateIso;
    if (!date) return calendarToolFailure("查看日程", "日期格式无效，请使用 YYYY-MM-DD", "日期格式无效");
    const weekStart = getWeekStartIso(parseIsoDate(date));
    const plan = loadCalendarWeekPlan("character", characterId, weekStart);
    return {
        name: "查看日程",
        success: true,
        data: truncate(JSON.stringify({
            ownerType: "character",
            ownerId: characterId,
            weekStart,
            dates: getWeekDates(weekStart),
            items: sortScheduleItems(plan?.items ?? []).map(formatCalendarItemForTool),
        })),
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已查看日程",
    };
}

function executeCalendarAddTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const parsed = parseCalendarDraft(args);
    if (!parsed.ok) return calendarToolFailure("添加日程", parsed.error, parsed.notice);

    const weekStart = getWeekStartIso(parseIsoDate(parsed.item.date));
    const plan = upsertCalendarScheduleItem("character", characterId, weekStart, parsed.item);
    const saved = plan.items.find(item => item.title === parsed.item.title && item.date === parsed.item.date && item.startTime === parsed.item.startTime);
    dispatchCalendarUpdated();
    return {
        name: "添加日程",
        success: true,
        data: `日程添加成功：${formatCalendarItemSummary(saved ?? parsed.item)}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已添加日程",
    };
}

function executeCalendarUpdateTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const found = findCalendarItemByArgs(args, "character", characterId);
    if (!found) return calendarToolFailure("修改日程", "未找到匹配的日程", "未找到要修改的日程");

    const parsed = parseCalendarDraft(args);
    if (!parsed.ok) return calendarToolFailure("修改日程", parsed.error, parsed.notice);

    const nextWeekStart = getWeekStartIso(parseIsoDate(parsed.item.date));
    if (found.weekStart !== nextWeekStart) {
        deleteCalendarScheduleItem("character", characterId, found.weekStart, found.item.id);
    }
    upsertCalendarScheduleItem("character", characterId, nextWeekStart, {
        ...parsed.item,
        id: found.item.id,
        createdAt: found.item.createdAt,
    });
    dispatchCalendarUpdated();
    return {
        name: "修改日程",
        success: true,
        data: `日程修改成功：${formatCalendarItemSummary(parsed.item)}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已修改日程",
    };
}

function executeCalendarDeleteTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const found = findCalendarItemByArgs(args, "character", characterId);
    if (!found) return calendarToolFailure("取消日程", "未找到匹配的日程", "未找到要取消的日程");

    deleteCalendarScheduleItem("character", characterId, found.weekStart, found.item.id);
    dispatchCalendarUpdated();
    return {
        name: "取消日程",
        success: true,
        data: `日程已取消：${formatCalendarItemSummary(found.item)}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已取消日程",
    };
}


function numberArg(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.round(parsed)));
}

type CalendarDraftParseResult =
    | { ok: true; item: Omit<CalendarScheduleItem, "id" | "weekday" | "colorKey" | "createdAt" | "updatedAt"> }
    | { ok: false; error: string; notice: string };

function parseCalendarDraft(args: Record<string, unknown>): CalendarDraftParseResult {
    const date = normalizeCalendarDate(args.date, { fallbackToToday: false });
    if (!date) return { ok: false, error: "缺少有效日期，请使用 YYYY-MM-DD", notice: "日期格式无效" };

    const startTime = normalizeTime(cleanToolString(args.startTime ?? args.start_time ?? args.start, 16));
    const endTime = normalizeTime(cleanToolString(args.endTime ?? args.end_time ?? args.end, 16));
    if (!startTime || !endTime || !isCalendarTimeRangeAllowed(startTime, endTime)) {
        return { ok: false, error: "时间无效，需使用 HH:MM 且开始时间早于结束时间", notice: "日程时间无效" };
    }

    const title = cleanToolString(args.title ?? args.task ?? args.content, 120);
    if (!title) return { ok: false, error: "缺少 title 参数", notice: "日程事项为空" };

    const location = cleanToolString(args.location ?? args.place, 80) || "无";
    const emoji = sanitizeScheduleEmoji(cleanToolString(args.emoji ?? args.icon, 16));
    return {
        ok: true,
        item: {
            date,
            startTime,
            endTime,
            location,
            title,
            emoji,
            source: "generated",
        },
    };
}

function normalizeCalendarDate(value: unknown, options?: { fallbackToToday?: boolean }): string | null {
    const rawInput = cleanToolString(value, 24);
    const raw = rawInput || (options?.fallbackToToday ? formatIsoDate(new Date()) : "");
    if (!raw) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
    const date = parseIsoDate(raw);
    if (Number.isNaN(date.getTime())) return null;
    return formatIsoDate(date) === raw ? raw : null;
}

function findCalendarItemByArgs(
    args: Record<string, unknown>,
    ownerType: CalendarOwnerType,
    ownerId: string,
): { weekStart: string; item: CalendarScheduleItem } | null {
    const itemId = cleanToolString(args.itemId ?? args.item_id ?? args.id, 120);
    const keyword = cleanToolString(args.keyword ?? args.query ?? args.title, 120);
    const date = normalizeCalendarDate(args.date, { fallbackToToday: false });

    if (itemId) {
        for (const plan of loadOwnerCalendarPlans(ownerType, ownerId)) {
            const found = plan.items.find(item => item.id === itemId);
            if (found) return { weekStart: plan.weekStart, item: found };
        }
    }

    if (!keyword) return null;
    for (const weekStart of getCalendarSearchWeekStarts(date)) {
        const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
        if (!plan) continue;
        const found = plan.items.find(item => calendarKeywordMatch(keyword, item.title, item.location));
        if (found) return { weekStart, item: found };
    }
    return null;
}

function getCalendarSearchWeekStarts(dateHint: string | null): string[] {
    const starts = new Set<string>();
    if (dateHint) starts.add(getWeekStartIso(parseIsoDate(dateHint)));
    const now = new Date();
    for (let offset = -4; offset <= 4; offset++) {
        const d = new Date(now);
        d.setDate(d.getDate() + offset * 7);
        starts.add(getWeekStartIso(d));
    }
    return [...starts];
}

function calendarKeywordMatch(keyword: string, title: string, location?: string): boolean {
    const kw = keyword.replace(/\s+/g, "");
    const t = title.replace(/\s+/g, "");
    if (!kw || !t) return false;
    if (t.includes(kw) || kw.includes(t)) return true;
    if (location && location !== "无") {
        const loc = location.replace(/\s+/g, "");
        const combined1 = loc + t;
        const combined2 = t + loc;
        if (kw.includes(combined1) || combined1.includes(kw)) return true;
        if (kw.includes(combined2) || combined2.includes(kw)) return true;
    }
    return false;
}

function formatCalendarItemForTool(item: CalendarScheduleItem): Record<string, unknown> {
    return {
        itemId: item.id,
        date: item.date,
        weekday: item.weekday || getWeekdayLabel(item.date),
        startTime: item.startTime,
        endTime: item.endTime,
        location: item.location,
        title: item.title,
        emoji: item.emoji || "",
        source: item.source,
    };
}

function formatCalendarItemSummary(item: Pick<CalendarScheduleItem, "date" | "startTime" | "endTime" | "location" | "title">): string {
    return `${item.date} ${item.startTime}-${item.endTime} @${item.location || "无"} ${item.title}`;
}

function calendarToolFailure(name: string, error: string, userNotice: string): ToolResult {
    return {
        name,
        success: false,
        error,
        continueConversation: false,
        persistToHistory: false,
        userNotice,
    };
}

function dispatchCalendarUpdated(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("calendar-updated"));
    }
}

// ── 角色电脑（角色自己的云端小电脑）───────────────

function agentComputerMimeFor(path: string): string {
    const ext = path.split(".").pop()?.toLowerCase() || "";
    const map: Record<string, string> = {
        png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
        mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4",
        mp4: "video/mp4", webm: "video/webm",
        txt: "text/plain", md: "text/markdown", json: "application/json", html: "text/html",
    };
    return map[ext] || "application/octet-stream";
}

async function executeAgentComputerTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const failed = (error: string, userNotice?: string): ToolResult => ({
        name: call.name, success: false, error, continueConversation: false, persistToHistory: false, userNotice,
    });
    const capability = getInternalCapability(AGENT_COMPUTER_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") return failed("角色电脑能力未启用");
    if (!isAgentComputerConfigured()) return failed("角色电脑尚未连接（设置 → 角色电脑）");
    if (!isSupportedChatToolContext(context)) return failed("当前场景暂不支持角色电脑");

    const workspace = characterWorkspace(context.characterId);
    const args = call.args || {};
    const op = String(args.op ?? "").trim();
    const path = String(args.path ?? "").trim();
    const baseName = path.split("/").pop() || path;

    try {
        if (op === "write") {
            const content = String(args.content ?? "");
            if (!path) return failed("缺少 path");
            if (!content) return failed("缺少 content");
            await agentComputerRequest("write", workspace, { path, content });
            return {
                name: call.name, success: true,
                data: `已写入自己电脑：${path}（${content.length} 字符）`,
                continueConversation: true, persistToHistory: false,
                userNotice: `📂 在自己的电脑上写下了《${baseName}》`,
            };
        }
        if (op === "read") {
            if (!path) return failed("缺少 path");
            const data = await agentComputerRequest<{ content: string; truncated: boolean }>("read", workspace, { path, maxChars: 20000 });
            return {
                name: call.name, success: true,
                data: `${path} 的内容：\n${data.content}${data.truncated ? "\n…（已截断）" : ""}`,
                continueConversation: true, persistToHistory: false,
            };
        }
        if (op === "list") {
            const data = await agentComputerRequest<{ entries: Array<{ name: string; dir: boolean }> }>("list", workspace, { path: path || "/" });
            const listing = data.entries.length
                ? data.entries.map(entry => `${entry.dir ? "[目录]" : "[文件]"} ${entry.name}`).join("\n")
                : "（空目录）";
            return {
                name: call.name, success: true,
                data: `${path || "/"} 下：\n${listing}`,
                continueConversation: true, persistToHistory: false,
            };
        }
        if (op === "send") {
            if (!path) return failed("缺少 path");
            const data = await agentComputerRequest<{ base64: string }>("read_base64", workspace, { path });
            const mime = agentComputerMimeFor(path);
            const bytes = Uint8Array.from(atob(data.base64), c => c.charCodeAt(0));
            const type = inferMediaAttachmentType(path, baseName);
            const url = await storeMediaBlob(new Blob([bytes], { type: mime }), mime, type);
            return {
                name: call.name, success: true,
                data: `文件已发送：${baseName}`,
                continueConversation: true, persistToHistory: false,
                mediaAttachments: [{ type, url, title: baseName }],
            };
        }
        if (op === "exec") {
            const command = String(args.command ?? "").trim();
            if (!command) return failed("缺少 command");
            try {
                const data = await agentComputerRequest<{ exitCode: number; stdout: string; stderr: string }>(
                    "exec", workspace, { command });
                const parts = [`$ ${command}`, `退出码：${data.exitCode}`];
                if (data.stdout) parts.push(`stdout：\n${data.stdout}`);
                if (data.stderr) parts.push(`stderr：\n${data.stderr}`);
                if (!data.stdout && !data.stderr) parts.push("（无输出）");
                return {
                    name: call.name, success: true,
                    data: parts.join("\n"),
                    continueConversation: true, persistToHistory: false,
                    userNotice: `💻 在自己的电脑上运行了一条命令`,
                };
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (/shell 不可用|execution backend/i.test(message)) {
                    return failed("这台电脑是基础模式（没有 shell），改用 write / read / list 完成吧");
                }
                throw err;
            }
        }
        return failed("op 需为 write / read / list / send / exec 之一");
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return failed(`角色电脑操作失败：${message}`);
    }
}

// ── Send File Tool ───────────────────────────────

async function executeSendFileTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(SEND_FILE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "发送文件能力未启用", continueConversation: false, persistToHistory: false };
    }

    const args = call.args || {};
    const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
    const fileType = typeof args.type === "string" ? args.type : "";
    const title = typeof args.title === "string" ? args.title.trim() : "";

    if (!rawUrl) {
        return { name: call.name, success: false, error: "缺少文件 URL", continueConversation: false };
    }

    const validTypes = ["audio", "image", "video", "file"] as const;
    const resolvedType = validTypes.includes(fileType as typeof validTypes[number])
        ? (fileType as typeof validTypes[number])
        : inferMediaAttachmentType(rawUrl, title);

    let finalUrl = rawUrl;

    if (/^https?:\/\//.test(rawUrl)) {
        try {
            const res = await proxyFetch(rawUrl, { method: "GET" });
            if (res.status >= 200 && res.status < 300) {
                let blob: Blob;
                try {
                    const parsed = JSON.parse(res.text);
                    if (parsed._binary && parsed.data) {
                        const raw = Uint8Array.from(atob(parsed.data), c => c.charCodeAt(0));
                        blob = new Blob([raw], { type: parsed.contentType || "application/octet-stream" });
                    } else {
                        blob = new Blob([res.text], { type: "application/octet-stream" });
                    }
                } catch {
                    blob = new Blob([res.text], { type: "application/octet-stream" });
                }
                finalUrl = await storeMediaBlob(blob, blob.type, resolvedType);
            }
        } catch { /* proxy failed — fall back to raw URL */ }
    }

    return {
        name: call.name,
        success: true,
        data: `文件已发送：${title || rawUrl}`,
        continueConversation: true,
        persistToHistory: false,
        mediaAttachments: [{ type: resolvedType, url: finalUrl, title: title || undefined }],
    };
}

function inferMediaAttachmentType(url: string, title: string): MediaAttachment["type"] {
    const source = `${title} ${url.split(/[?#]/)[0]}`.toLowerCase();
    if (/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(source)) return "image";
    if (/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(source)) return "audio";
    if (/\.(mp4|webm|mov|m4v|avi|mkv)$/i.test(source)) return "video";
    return "file";
}

async function executeMemoryWriteTool(
    args: Record<string, unknown>,
    capability: InternalCapabilityConfig,
    context?: ToolExecutionContext,
): Promise<ToolResult> {
    if (isMainlineMemoryWriteBlocked(context)) {
        return {
            name: "写入记忆",
            success: false,
            error: "当前处于隔离/只读记忆作用域（如 IF 线），程序已拦截写入主线记忆。",
            continueConversation: true,
            persistToHistory: false,
            userNotice: "当前处于隔离模式，已拦截写入主线记忆",
        };
    }
    if (!isSupportedChatToolContext(context) || !context.sessionId) {
        return {
            name: "写入记忆",
            success: false,
            error: "当前场景暂不支持写入记忆",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "当前场景暂不支持写入记忆",
        };
    }

    const content = String(args.content ?? "").trim();
    if (!content) {
        return {
            name: "写入记忆",
            success: false,
            error: "缺少 content 参数",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "记忆内容为空，未写入",
        };
    }
    if (content.length > 240) {
        return {
            name: "写入记忆",
            success: false,
            error: "记忆内容过长，请精简后再写入",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "记忆内容过长，未写入",
        };
    }

    const importance = clampImportance(args.importance);
    const reason = String(args.reason ?? "").trim() || undefined;

    const duplicate = await isDuplicateLongTermMemory(context.characterId, content);
    if (duplicate) {
        return {
            name: "写入记忆",
            success: true,
            data: "这条长期记忆已存在，未重复写入。",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "这条记忆已存在，未重复写入",
        };
    }

    const request: MemoryWriteRequest = {
        capabilityId: MEMORY_WRITE_CAPABILITY_ID,
        sessionId: context.sessionId,
        characterId: context.characterId,
        content,
        importance,
        ...(reason ? { reason } : {}),
    };

    if (capability.mode === "confirm") {
        return {
            name: "写入记忆",
            success: true,
            data: "这条记忆需要用户确认后才会写入。",
            continueConversation: false,
            persistToHistory: false,
            pendingApproval: true,
            pendingRequest: request,
            userNotice: "对方想记住一件事，等待你确认",
        };
    }

    const saved = await persistMemoryWriteRequest(request, { approvedByUser: false });
    if (!saved.success) return saved;

    return {
        ...saved,
        userNotice: saved.userNotice || "已写入长期记忆",
        continueConversation: false,
        persistToHistory: false,
    };
}

async function executeTimedWakeTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(TIMED_WAKE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: "稍后主动联系",
            success: false,
            error: "稍后主动联系能力未启用",
            userNotice: "稍后主动联系能力未启用",
        };
    }

    if (!context?.sessionId || !context.characterId || context.appId !== "chat" || context.sourceEngine !== "chat") {
        return {
            name: "稍后主动联系",
            success: false,
            error: "当前场景暂不支持稍后主动联系",
            userNotice: "当前场景暂不支持稍后主动联系",
        };
    }

    const intent = cleanToolString(call.args.intent, 300);
    if (!intent) {
        return {
            name: "稍后主动联系",
            success: false,
            error: "缺少 intent 参数",
            userNotice: "缺少主动联系的目的",
        };
    }

    const delayMinutes = numberArg(call.args.delayMinutes ?? call.args.delay_minutes, 1, 10080, 15);
    const now = Date.now();
    const schedule = {
        id: makeTimedWakeId(context.sessionId),
        sessionId: context.sessionId,
        characterId: context.characterId,
        createdAt: now,
        fireAt: now + delayMinutes * 60 * 1000,
        delayMinutes,
        intent,
    };
    saveTimedWakeSchedule(schedule);

    return {
        name: "稍后主动联系",
        success: true,
        data: `已设置稍后主动联系：约 ${delayMinutes} 分钟后到点。\n目的：${intent}`,
        userNotice: `已设置 ${delayMinutes} 分钟后主动联系`,
    };
}

function clampImportance(value: unknown): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return 0.8;
    return Math.max(0, Math.min(1, parsed));
}

function normalizeMemoryContent(text: string): string {
    return text
        .toLowerCase()
        .replace(/[，。！？；：、,.!?:;\s]+/g, "")
        .trim();
}

async function isDuplicateLongTermMemory(characterId: string, content: string): Promise<boolean> {
    const entries = await loadMemoryEntriesByType(characterId, "long_term");
    const recent = entries.slice(-20);
    const normalized = normalizeMemoryContent(content);
    return recent.some(entry => normalizeMemoryContent(entry.content) === normalized);
}

async function persistMemoryWriteRequest(
    request: MemoryWriteRequest,
    options?: { approvedByUser?: boolean },
): Promise<ToolResult> {
    const duplicate = await isDuplicateLongTermMemory(request.characterId, request.content);
    if (duplicate) {
        return {
            name: "写入记忆",
            success: true,
            data: "这条长期记忆已存在，未重复写入。",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "这条记忆已存在，未重复写入",
        };
    }

    const now = new Date().toISOString();
    const entry: MemoryEntry = {
        id: `mem_lt_manual_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        characterId: request.characterId,
        sourceApp: "chat",
        type: "long_term",
        content: request.content,
        importance: request.importance,
        createdAt: now,
        updatedAt: now,
        metadata: {
            origin: "ai_tool",
            sessionId: request.sessionId,
            ...(request.reason ? { reason: request.reason } : {}),
            ...(options?.approvedByUser ? { approvedByUser: true } : {}),
        },
    };

    await saveMemoryEntry(entry);

    return {
        name: "写入记忆",
        success: true,
        data: `记忆写入成功：${request.content}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: options?.approvedByUser ? "已写入长期记忆" : "已自动写入长期记忆",
    };
}

export async function approveMemoryWriteRequest(request: MemoryWriteRequest): Promise<ToolResult> {
    return persistMemoryWriteRequest(request, { approvedByUser: true });
}

// ── ZIP media extraction ─────────────────────


export function formatToolResults(results: ToolResult[]): string {
    const items = results.map(r => {
        if (r.success && r.data) {
            return `<action_result name="${r.name}">${r.data}</action_result>`;
        }
        return `<action_result name="${r.name}" error="${r.error || "未知错误"}"></action_result>`;
    }).join("\n");
    return `以下是系统处理结果：\n${items}\n请基于以上结果，继续以角色身份回复用户。不要重复你之前已经说过的内容，不要再次执行相同的动作。`;
}
