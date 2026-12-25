// lib/tools/toolbox-manager.ts
// AI Toolbox management tools (create/update/toggle/delete REST & Composite tools and packages).
// Extracted from lib/tool-executor.ts.

import type {
    CompositeToolConfig,
    CompositeToolPackageConfig,
    CompositeToolStep,
    RestToolConfig,
    RestToolPackageConfig,
} from "../settings-types";
import {
    loadCompositeTools,
    loadCompositeToolPackages,
    loadRestTools,
    loadRestToolPackages,
    saveCompositeTools,
    saveCompositeToolPackages,
    saveRestTools,
    saveRestToolPackages,
} from "../tool-storage";
import {
    TOOLBOX_MANAGEMENT_CAPABILITY_ID,
    getInternalCapability,
} from "../internal-capability-storage";
import {
    optionalStringArg,
    requiredStringArg,
    stringArrayArg,
    stringifyLocalDataResult,
    type ToolCall,
    type ToolResult,
} from "./tool-shared";

export function isToolboxManagementToolName(name: string): boolean {
    return name === "添加REST套件"
        || name === "更新REST套件"
        || name === "设置REST套件启用"
        || name === "删除REST套件"
        || name === "添加REST工具"
        || name === "更新REST工具"
        || name === "设置REST工具启用"
        || name === "删除REST工具"
        || name === "添加组合工具套件"
        || name === "更新组合工具套件"
        || name === "设置组合工具套件启用"
        || name === "删除组合工具套件"
        || name === "添加组合工具"
        || name === "更新组合工具"
        || name === "设置组合工具启用"
        || name === "删除组合工具";
}

function objectStringMapArg(value: unknown, fieldName: string): Record<string, string> | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "object" || Array.isArray(value)) throw new Error(`${fieldName} 必须是对象`);
    const result: Record<string, string> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (child === undefined || child === null) continue;
        result[key] = String(child);
    }
    return result;
}

function optionalBooleanArg(value: unknown): boolean | undefined {
    return typeof value === "boolean" ? value : undefined;
}

function validateHttpEndpoint(endpoint: string): void {
    try {
        const url = new URL(endpoint);
        if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
    } catch {
        throw new Error("endpoint 必须是有效的 http/https 地址");
    }
}

function validateJsonString(text: string, fieldName: string): void {
    try {
        JSON.parse(text);
    } catch {
        throw new Error(`${fieldName} 必须是合法 JSON 字符串`);
    }
}

function normalizeRestToolPatch(raw: Record<string, unknown>, existing?: RestToolConfig): Partial<RestToolConfig> {
    const patch: Partial<RestToolConfig> = {};

    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("工具名称不能为空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("endpoint" in raw) {
        const endpoint = String(raw.endpoint || "").trim();
        validateHttpEndpoint(endpoint);
        patch.endpoint = endpoint;
    }
    if ("method" in raw) {
        const method = String(raw.method || "").toUpperCase();
        if (method !== "GET" && method !== "POST") throw new Error("method 只能是 GET 或 POST");
        patch.method = method;
    }
    if ("headers" in raw) patch.headers = objectStringMapArg(raw.headers, "headers");
    if ("fixedParams" in raw) patch.fixedParams = objectStringMapArg(raw.fixedParams, "fixedParams");
    if ("bodyTemplate" in raw) {
        const bodyTemplate = String(raw.bodyTemplate || "").trim();
        if (bodyTemplate) validateJsonString(bodyTemplate, "bodyTemplate");
        patch.bodyTemplate = bodyTemplate;
    }
    if ("parameterSchema" in raw) {
        const parameterSchema = String(raw.parameterSchema || "").trim();
        if (!parameterSchema) throw new Error("parameterSchema 不能为空");
        validateJsonString(parameterSchema, "parameterSchema");
        patch.parameterSchema = parameterSchema;
    }
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);
    if ("directFetch" in raw) patch.directFetch = optionalBooleanArg(raw.directFetch);

    const next = { ...existing, ...patch } as Partial<RestToolConfig>;
    if (!next.name?.trim()) throw new Error("工具名称不能为空");
    if (!next.endpoint?.trim()) throw new Error("endpoint 不能为空");
    validateHttpEndpoint(next.endpoint);
    if (next.method !== "GET" && next.method !== "POST") throw new Error("method 只能是 GET 或 POST");
    if (!next.parameterSchema?.trim()) throw new Error("parameterSchema 不能为空");
    validateJsonString(next.parameterSchema, "parameterSchema");
    if (next.bodyTemplate?.trim()) validateJsonString(next.bodyTemplate, "bodyTemplate");

    return patch;
}

function generateToolboxToolId(): string {
    return `tool_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateToolboxPackageId(): string {
    return `rest_pkg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateToolboxCompositeId(): string {
    return `composite_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateToolboxCompositePackageId(): string {
    return `composite_pkg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function findRestToolByIdOrName(tools: RestToolConfig[], args: Record<string, unknown>): RestToolConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim();
    const name = optionalStringArg(args, "name")?.trim();
    if (id) return tools.find(tool => tool.id === id);
    if (name) return tools.find(tool => tool.name === name);
    return undefined;
}

function assertAiOwnedRestTool(tool: RestToolConfig | undefined): RestToolConfig {
    if (!tool) throw new Error("工具不存在");
    if (tool.builtIn || tool.createdBy !== "ai") throw new Error("只能修改 AI 自己创建的 REST 工具");
    return tool;
}

function findRestPackageByIdOrName(packages: RestToolPackageConfig[], args: Record<string, unknown>): RestToolPackageConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim() || optionalStringArg(args, "packageId")?.trim();
    const name = optionalStringArg(args, "name")?.trim() || optionalStringArg(args, "packageName")?.trim();
    if (id) return packages.find(pkg => pkg.id === id);
    if (name) return packages.find(pkg => pkg.name === name);
    return undefined;
}

function assertAiOwnedRestPackage(pkg: RestToolPackageConfig | undefined): RestToolPackageConfig {
    if (!pkg) throw new Error("REST 套件不存在");
    if (pkg.builtIn || pkg.createdBy !== "ai") throw new Error("只能修改 AI 自己创建的 REST 套件");
    return pkg;
}

function resolveOptionalAiRestPackageId(args: Record<string, unknown>, packages: RestToolPackageConfig[]): string | undefined {
    const hasPackageId = "packageId" in args;
    const hasPackageName = "packageName" in args;
    const packageId = optionalStringArg(args, "packageId")?.trim();
    const packageName = optionalStringArg(args, "packageName")?.trim();
    if (!hasPackageId && !hasPackageName) return undefined;
    if (!packageId && !packageName) return undefined;
    return assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, args)).id;
}

function summarizeRestTool(tool: RestToolConfig): string {
    return JSON.stringify({
        id: tool.id,
        packageId: tool.packageId,
        name: tool.name,
        description: tool.description,
        endpoint: tool.endpoint,
        method: tool.method,
        enabled: tool.enabled,
        directFetch: tool.directFetch ?? true,
        createdBy: tool.createdBy,
    }, null, 2);
}

function summarizeRestPackage(pkg: RestToolPackageConfig): string {
    return JSON.stringify({
        id: pkg.id,
        name: pkg.name,
        description: pkg.description,
        enabled: pkg.enabled,
        createdBy: pkg.createdBy,
    }, null, 2);
}

function normalizeRestPackagePatch(raw: Record<string, unknown>, existing?: RestToolPackageConfig): Partial<RestToolPackageConfig> {
    const patch: Partial<RestToolPackageConfig> = {};
    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("套件名称不能为空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);
    const next = { ...existing, ...patch } as Partial<RestToolPackageConfig>;
    if (!next.name?.trim()) throw new Error("套件名称不能为空");
    return patch;
}

function findCompositeToolByIdOrName(tools: CompositeToolConfig[], args: Record<string, unknown>): CompositeToolConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim();
    const name = optionalStringArg(args, "name")?.trim();
    if (id) return tools.find(tool => tool.id === id);
    if (name) return tools.find(tool => tool.name === name);
    return undefined;
}

function assertAiOwnedCompositeTool(tool: CompositeToolConfig | undefined): CompositeToolConfig {
    if (!tool) throw new Error("组合工具不存在");
    if (tool.builtIn || tool.createdBy !== "ai") throw new Error("只能修改 AI 自己创建的组合工具");
    return tool;
}

function findCompositePackageByIdOrName(packages: CompositeToolPackageConfig[], args: Record<string, unknown>): CompositeToolPackageConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim() || optionalStringArg(args, "packageId")?.trim();
    const name = optionalStringArg(args, "name")?.trim() || optionalStringArg(args, "packageName")?.trim();
    if (id) return packages.find(pkg => pkg.id === id);
    if (name) return packages.find(pkg => pkg.name === name);
    return undefined;
}

function assertAiOwnedCompositePackage(pkg: CompositeToolPackageConfig | undefined): CompositeToolPackageConfig {
    if (!pkg) throw new Error("组合工具套件不存在");
    if (pkg.builtIn || pkg.createdBy !== "ai") throw new Error("只能修改 AI 自己创建的组合工具套件");
    return pkg;
}

function resolveOptionalAiCompositePackageId(args: Record<string, unknown>, packages: CompositeToolPackageConfig[]): string | undefined {
    const hasPackageId = "packageId" in args;
    const hasPackageName = "packageName" in args;
    const packageId = optionalStringArg(args, "packageId")?.trim();
    const packageName = optionalStringArg(args, "packageName")?.trim();
    if (!hasPackageId && !hasPackageName) return undefined;
    if (!packageId && !packageName) return undefined;
    return assertAiOwnedCompositePackage(findCompositePackageByIdOrName(packages, args)).id;
}

function normalizeCompositeStep(raw: unknown, index: number): CompositeToolStep {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`steps[${index}] 必须是对象`);
    const item = raw as Record<string, unknown>;
    const rawToolType = String(item.toolType || "auto").trim();
    const toolType = ["auto", "rest", "internal", "mcp", "composite", "script"].includes(rawToolType)
        ? rawToolType as CompositeToolStep["toolType"]
        : "auto";
    const toolName = String(item.toolName || item.name || "").trim();
    if (toolType !== "script" && !toolName) throw new Error(`steps[${index}].toolName 不能为空`);
    let argsTemplate: string | undefined;
    if ("argsTemplate" in item) {
        if (typeof item.argsTemplate === "string") {
            argsTemplate = item.argsTemplate.trim();
        } else if (item.argsTemplate && typeof item.argsTemplate === "object" && !Array.isArray(item.argsTemplate)) {
            argsTemplate = JSON.stringify(item.argsTemplate);
        } else {
            throw new Error(`steps[${index}].argsTemplate 必须是对象或 JSON 字符串`);
        }
        if (argsTemplate) validateJsonString(argsTemplate, `steps[${index}].argsTemplate`);
    }
    return {
        id: String(item.id || `step_${index + 1}`).trim(),
        name: typeof item.name === "string" ? item.name.trim() : undefined,
        toolType,
        toolId: optionalStringArg(item, "toolId")?.trim(),
        serverId: optionalStringArg(item, "serverId")?.trim(),
        toolName: toolName || undefined,
        argsTemplate: argsTemplate || "{}",
        script: optionalStringArg(item, "script"),
        saveAs: optionalStringArg(item, "saveAs")?.trim() || `step${index + 1}`,
    };
}

function normalizeCompositeSteps(value: unknown): CompositeToolStep[] {
    if (!Array.isArray(value)) throw new Error("steps 必须是数组");
    return value.map((item, index) => normalizeCompositeStep(item, index));
}

function normalizeCompositeToolPatch(raw: Record<string, unknown>, existing?: CompositeToolConfig): Partial<CompositeToolConfig> {
    const patch: Partial<CompositeToolConfig> = {};
    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("组合工具名称不能为空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("parameterSchema" in raw) {
        const parameterSchema = String(raw.parameterSchema || "").trim();
        if (!parameterSchema) throw new Error("parameterSchema 不能为空");
        validateJsonString(parameterSchema, "parameterSchema");
        patch.parameterSchema = parameterSchema;
    }
    if ("steps" in raw) patch.steps = normalizeCompositeSteps(raw.steps);
    if ("outputTemplate" in raw) patch.outputTemplate = String(raw.outputTemplate || "");
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);

    const next = { ...existing, ...patch } as Partial<CompositeToolConfig>;
    if (!next.name?.trim()) throw new Error("组合工具名称不能为空");
    if (!next.parameterSchema?.trim()) throw new Error("parameterSchema 不能为空");
    validateJsonString(next.parameterSchema, "parameterSchema");
    if (!Array.isArray(next.steps)) throw new Error("steps 必须是数组");
    return patch;
}

function normalizeCompositePackagePatch(raw: Record<string, unknown>, existing?: CompositeToolPackageConfig): Partial<CompositeToolPackageConfig> {
    const patch: Partial<CompositeToolPackageConfig> = {};
    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("组合工具套件名称不能为空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);
    const next = { ...existing, ...patch } as Partial<CompositeToolPackageConfig>;
    if (!next.name?.trim()) throw new Error("组合工具套件名称不能为空");
    return patch;
}

function summarizeCompositeTool(tool: CompositeToolConfig): string {
    return JSON.stringify({
        id: tool.id,
        packageId: tool.packageId,
        name: tool.name,
        description: tool.description,
        steps: tool.steps,
        enabled: tool.enabled,
        createdBy: tool.createdBy,
    }, null, 2);
}

function summarizeCompositePackage(pkg: CompositeToolPackageConfig): string {
    return JSON.stringify({
        id: pkg.id,
        name: pkg.name,
        description: pkg.description,
        enabled: pkg.enabled,
        createdBy: pkg.createdBy,
    }, null, 2);
}

export async function executeToolboxManagementTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(TOOLBOX_MANAGEMENT_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "工具箱管理能力未启用",
            userNotice: "工具箱管理能力未启用",
        };
    }

    try {
        const tools = loadRestTools();
        const packages = loadRestToolPackages();
        const compositeTools = loadCompositeTools();
        const compositePackages = loadCompositeToolPackages();
        const now = Date.now();

        if (call.name === "添加组合工具套件") {
            const patch = normalizeCompositePackagePatch(call.args);
            if (compositePackages.some(pkg => pkg.name === patch.name)) throw new Error(`已存在同名组合工具套件：${patch.name}`);
            const nextPackage: CompositeToolPackageConfig = {
                id: generateToolboxCompositePackageId(),
                name: patch.name!,
                description: patch.description || "",
                enabled: patch.enabled ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveCompositeToolPackages([nextPackage, ...compositePackages]);
            return {
                name: call.name,
                success: true,
                data: `已添加 AI 组合工具套件：\n${summarizeCompositePackage(nextPackage)}`,
                userNotice: `已添加组合套件：${nextPackage.name}`,
            };
        }

        if (call.name === "更新组合工具套件") {
            const target = assertAiOwnedCompositePackage(findCompositePackageByIdOrName(compositePackages, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必须是对象");
            const patch = normalizeCompositePackagePatch(rawUpdates as Record<string, unknown>, target);
            if (patch.name && compositePackages.some(pkg => pkg.id !== target.id && pkg.name === patch.name)) {
                throw new Error(`已存在同名组合工具套件：${patch.name}`);
            }
            const updated: CompositeToolPackageConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveCompositeToolPackages(compositePackages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI 组合工具套件：\n${summarizeCompositePackage(updated)}`,
                userNotice: `已更新组合套件：${updated.name}`,
            };
        }

        if (call.name === "设置组合工具套件启用") {
            const target = assertAiOwnedCompositePackage(findCompositePackageByIdOrName(compositePackages, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必须是 boolean");
            const updated: CompositeToolPackageConfig = { ...target, enabled, updatedAt: now };
            saveCompositeToolPackages(compositePackages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "启用" : "停用"} AI 组合工具套件：\n${summarizeCompositePackage(updated)}`,
                userNotice: `已${enabled ? "启用" : "停用"}组合套件：${updated.name}`,
            };
        }

        if (call.name === "删除组合工具套件") {
            const target = assertAiOwnedCompositePackage(findCompositePackageByIdOrName(compositePackages, call.args));
            const childTools = compositeTools.filter(tool => tool.packageId === target.id);
            const lockedChild = childTools.find(tool => tool.builtIn || tool.createdBy !== "ai");
            if (lockedChild) throw new Error(`套件中包含非 AI 组合工具，不能删除：${lockedChild.name}`);
            saveCompositeToolPackages(compositePackages.filter(pkg => pkg.id !== target.id));
            saveCompositeTools(compositeTools.filter(tool => tool.packageId !== target.id));
            return {
                name: call.name,
                success: true,
                data: `已删除 AI 组合工具套件：${target.name} (${target.id})，同时删除 ${childTools.length} 个组合工具。`,
                userNotice: `已删除组合套件：${target.name}`,
            };
        }

        if (call.name === "添加组合工具") {
            const packageId = resolveOptionalAiCompositePackageId(call.args, compositePackages);
            const patch = normalizeCompositeToolPatch(call.args);
            if (compositeTools.some(tool => tool.name === patch.name)) throw new Error(`已存在同名组合工具：${patch.name}`);
            const nextTool: CompositeToolConfig = {
                id: generateToolboxCompositeId(),
                packageId,
                name: patch.name!,
                description: patch.description || "",
                parameterSchema: patch.parameterSchema!,
                steps: patch.steps || [],
                outputTemplate: patch.outputTemplate || "",
                enabled: patch.enabled ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveCompositeTools([nextTool, ...compositeTools]);
            return {
                name: call.name,
                success: true,
                data: `已添加 AI 组合工具：\n${summarizeCompositeTool(nextTool)}`,
                userNotice: `已添加组合工具：${nextTool.name}`,
            };
        }

        if (call.name === "更新组合工具") {
            const target = assertAiOwnedCompositeTool(findCompositeToolByIdOrName(compositeTools, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必须是对象");
            const patch = normalizeCompositeToolPatch(rawUpdates as Record<string, unknown>, target);
            if ("packageId" in rawUpdates || "packageName" in rawUpdates) {
                patch.packageId = resolveOptionalAiCompositePackageId(rawUpdates as Record<string, unknown>, compositePackages);
            }
            if (patch.name && compositeTools.some(tool => tool.id !== target.id && tool.name === patch.name)) {
                throw new Error(`已存在同名组合工具：${patch.name}`);
            }
            const updated: CompositeToolConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveCompositeTools(compositeTools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI 组合工具：\n${summarizeCompositeTool(updated)}`,
                userNotice: `已更新组合工具：${updated.name}`,
            };
        }

        if (call.name === "设置组合工具启用") {
            const target = assertAiOwnedCompositeTool(findCompositeToolByIdOrName(compositeTools, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必须是 boolean");
            const updated: CompositeToolConfig = { ...target, enabled, updatedAt: now };
            saveCompositeTools(compositeTools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "启用" : "停用"} AI 组合工具：\n${summarizeCompositeTool(updated)}`,
                userNotice: `已${enabled ? "启用" : "停用"}组合工具：${updated.name}`,
            };
        }

        if (call.name === "删除组合工具") {
            const target = assertAiOwnedCompositeTool(findCompositeToolByIdOrName(compositeTools, call.args));
            saveCompositeTools(compositeTools.filter(tool => tool.id !== target.id));
            return {
                name: call.name,
                success: true,
                data: `已删除 AI 组合工具：${target.name} (${target.id})`,
                userNotice: `已删除组合工具：${target.name}`,
            };
        }

        if (call.name === "添加REST套件") {
            const patch = normalizeRestPackagePatch(call.args);
            if (packages.some(pkg => pkg.name === patch.name)) throw new Error(`已存在同名 REST 套件：${patch.name}`);
            const nextPackage: RestToolPackageConfig = {
                id: generateToolboxPackageId(),
                name: patch.name!,
                description: patch.description || "",
                enabled: patch.enabled ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveRestToolPackages([nextPackage, ...packages]);
            return {
                name: call.name,
                success: true,
                data: `已添加 AI REST 套件：\n${summarizeRestPackage(nextPackage)}`,
                userNotice: `已添加套件：${nextPackage.name}`,
            };
        }

        if (call.name === "更新REST套件") {
            const target = assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必须是对象");
            const patch = normalizeRestPackagePatch(rawUpdates as Record<string, unknown>, target);
            if (patch.name && packages.some(pkg => pkg.id !== target.id && pkg.name === patch.name)) {
                throw new Error(`已存在同名 REST 套件：${patch.name}`);
            }
            const updated: RestToolPackageConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveRestToolPackages(packages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI REST 套件：\n${summarizeRestPackage(updated)}`,
                userNotice: `已更新套件：${updated.name}`,
            };
        }

        if (call.name === "设置REST套件启用") {
            const target = assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必须是 boolean");
            const updated: RestToolPackageConfig = { ...target, enabled, updatedAt: now };
            saveRestToolPackages(packages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "启用" : "停用"} AI REST 套件：\n${summarizeRestPackage(updated)}`,
                userNotice: `已${enabled ? "启用" : "停用"}套件：${updated.name}`,
            };
        }

        if (call.name === "删除REST套件") {
            const target = assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, call.args));
            const childTools = tools.filter(tool => tool.packageId === target.id);
            const lockedChild = childTools.find(tool => tool.builtIn || tool.createdBy !== "ai");
            if (lockedChild) throw new Error(`套件中包含非 AI 工具，不能删除：${lockedChild.name}`);
            saveRestToolPackages(packages.filter(pkg => pkg.id !== target.id));
            saveRestTools(tools.filter(tool => tool.packageId !== target.id));
            return {
                name: call.name,
                success: true,
                data: `已删除 AI REST 套件：${target.name} (${target.id})，同时删除 ${childTools.length} 个子工具。`,
                userNotice: `已删除套件：${target.name}`,
            };
        }

        if (call.name === "添加REST工具") {
            const packageId = resolveOptionalAiRestPackageId(call.args, packages);
            const patch = normalizeRestToolPatch(call.args);
            if (tools.some(tool => tool.name === patch.name)) throw new Error(`已存在同名工具：${patch.name}`);
            const nextTool: RestToolConfig = {
                id: generateToolboxToolId(),
                packageId,
                name: patch.name!,
                description: patch.description || "",
                endpoint: patch.endpoint!,
                method: patch.method || "GET",
                headers: patch.headers,
                bodyTemplate: patch.bodyTemplate,
                parameterSchema: patch.parameterSchema!,
                fixedParams: patch.fixedParams,
                enabled: patch.enabled ?? true,
                directFetch: patch.directFetch ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveRestTools([nextTool, ...tools]);
            return {
                name: call.name,
                success: true,
                data: `已添加 AI REST 工具：\n${summarizeRestTool(nextTool)}`,
                userNotice: `已添加工具：${nextTool.name}`,
            };
        }

        if (call.name === "更新REST工具") {
            const target = assertAiOwnedRestTool(findRestToolByIdOrName(tools, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必须是对象");
            const patch = normalizeRestToolPatch(rawUpdates as Record<string, unknown>, target);
            if ("packageId" in rawUpdates || "packageName" in rawUpdates) {
                patch.packageId = resolveOptionalAiRestPackageId(rawUpdates as Record<string, unknown>, packages);
            }
            if (patch.name && tools.some(tool => tool.id !== target.id && tool.name === patch.name)) {
                throw new Error(`已存在同名工具：${patch.name}`);
            }
            const updated: RestToolConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveRestTools(tools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI REST 工具：\n${summarizeRestTool(updated)}`,
                userNotice: `已更新工具：${updated.name}`,
            };
        }

        if (call.name === "设置REST工具启用") {
            const target = assertAiOwnedRestTool(findRestToolByIdOrName(tools, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必须是 boolean");
            const updated: RestToolConfig = { ...target, enabled, updatedAt: now };
            saveRestTools(tools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "启用" : "停用"} AI REST 工具：\n${summarizeRestTool(updated)}`,
                userNotice: `已${enabled ? "启用" : "停用"}工具：${updated.name}`,
            };
        }

        const target = assertAiOwnedRestTool(findRestToolByIdOrName(tools, call.args));
        saveRestTools(tools.filter(tool => tool.id !== target.id));
        return {
            name: call.name,
            success: true,
            data: `已删除 AI REST 工具：${target.name} (${target.id})`,
            userNotice: `已删除工具：${target.name}`,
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

