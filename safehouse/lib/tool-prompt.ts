import type { EnabledTool } from "./tool-storage";
import { MacroEngine, postProcessTrim } from "./macro-engine";

export const toolResultBoundary = "以实际返回结果为准，不要再次执行相同的动作。";

export const groupToolTemplate = [
    "<available_actions>",
    "按需使用以下动作。已有格式时直接执行，以返回结果为准。",
    "",
    "{{toolList}}",
    "",
    '群聊每轮仅一名成员操作。先 ["角色名"获取指令:动作类别名]，再 ["角色名"执行动作:动作名(参数JSON)]。',
    "</available_actions>",
].join("\n");
export const toolTemplate = [
    "<available_actions>",
    "按需使用以下动作。已有格式时直接执行，以返回结果为准。",
    "",
    "{{toolList}}",
    "",
    "先 [获取指令:动作类别名]，再 [执行动作:动作名(参数JSON)]。",
    "</available_actions>",
].join("\n");

export type ToolSchemaFormatContext = {
    characterName?: string;
    userName?: string;
};

function expandToolMacros(text: string, context?: ToolSchemaFormatContext): string {
    if (!context) return text;
    const engine = new MacroEngine(context.characterName ?? "", context.userName ?? "用户");
    return postProcessTrim(engine.expand(text));
}

/**
 * Format enabled tools as compact list (name + description only, no params).
 * Returns empty string if no tools (TRIM removes the line).
 */
export function formatToolsForPrompt(tools: EnabledTool[]): string {
    if (tools.length === 0) return "";

    const toolList = tools.map(t => `${t.name}: ${t.description}`).join("\n");

    return toolTemplate.replace("{{toolList}}", () => toolList);
}

/**
 * Format enabled tools for GROUP CHAT — includes actor name prefix in format.
 */
export function formatGroupToolsForPrompt(tools: EnabledTool[]): string {
    if (tools.length === 0) return "";

    const toolList = tools.map(t => `${t.name}: ${t.description}`).join("\n");

    return groupToolTemplate.replace("{{toolList}}", () => toolList);
}

/**
 * Format a single action's parameter schema for the "获取指令" response.
 */
export function formatToolSchema(tool: EnabledTool, context?: ToolSchemaFormatContext): string {
    if (tool.usageGuide) return expandToolMacros(tool.usageGuide, context);

    if (tool.source === "rest_package") {
        const lines: string[] = [];
        lines.push(`REST 工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.restTools || tool.restTools.length === 0) {
            lines.push("这个套件里没有已启用的 REST 子工具。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体动作如下。执行时必须使用具体动作名，不要输出套件名称本身。");
        for (const restTool of tool.restTools) {
            lines.push("");
            lines.push(`动作：${restTool.name}`);
            if (restTool.description) lines.push(`描述：${restTool.description}`);
            try {
                const schema = JSON.parse(restTool.parameterSchema);
                const props = schema.properties || {};
                const entries = Object.entries(props);
                if (entries.length > 0) {
                    lines.push("参数：");
                    for (const [key, val] of entries) {
                        lines.push(formatParameter(key, val, schema?.required));
                    }
                }
            } catch { /* ignore invalid schema */ }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体动作，并使用格式：",
            "[执行动作:具体动作名({参数JSON})]",
            "禁止输出 REST 工具套件名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    if (tool.source === "composite_package") {
        const lines: string[] = [];
        lines.push(`组合工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.compositeTools || tool.compositeTools.length === 0) {
            lines.push("这个套件里没有已启用的组合工具。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体组合工具如下。执行时必须使用具体组合工具名，不要输出套件名称本身。");
        for (const compositeTool of tool.compositeTools) {
            lines.push("");
            lines.push(`动作：${compositeTool.name}`);
            if (compositeTool.description) lines.push(`描述：${compositeTool.description}`);
            try {
                const schema = JSON.parse(compositeTool.parameterSchema);
                const props = schema.properties || {};
                const entries = Object.entries(props);
                if (entries.length > 0) {
                    lines.push("参数：");
                    for (const [key, val] of entries) {
                        lines.push(formatParameter(key, val, schema?.required));
                    }
                }
            } catch { /* ignore invalid schema */ }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体组合工具，并使用格式：",
            "[执行动作:具体组合工具名({参数JSON})]",
            "禁止输出组合工具套件名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    if (tool.source === "mcp_server") {
        const lines: string[] = [];
        lines.push(`MCP：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.mcpTools || tool.mcpTools.length === 0) {
            lines.push("这个 MCP 还没有发现到具体动作，请先让用户在设置里点击“发现工具”。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体动作如下。执行时必须使用具体动作名，不要输出 MCP 名称本身。");
        for (const mcpTool of tool.mcpTools) {
            lines.push("");
            lines.push(`动作：${mcpTool.name}`);
            if (mcpTool.description) lines.push(`描述：${mcpTool.description}`);
            const schema = mcpTool.inputSchema as { required?: string[]; properties?: Record<string, Record<string, unknown>> } | undefined;
            const props = schema?.properties || {};
            const entries = Object.entries(props);
            if (entries.length > 0) {
                lines.push("参数：");
                for (const [key, val] of entries) {
                    lines.push(formatParameter(key, val, schema?.required));
                }
            }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体动作，并使用格式：",
            "[执行动作:具体动作名({参数JSON})]",
            "禁止输出 MCP 名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    if (tool.source === "custom_app_package") {
        const lines: string[] = [];
        lines.push(`自定义 APP 工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.customAppTools || tool.customAppTools.length === 0) {
            lines.push("这个 APP 当前没有可执行的子工具。");
            return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}`, context);
        }

        lines.push("可执行的具体动作如下。执行时必须使用具体动作名，不要输出工具套件名称本身。");
        for (const customAppTool of tool.customAppTools) {
            lines.push("");
            lines.push(`动作：${customAppTool.name}`);
            if (customAppTool.description) lines.push(`描述：${customAppTool.description}`);
            const schema = customAppTool.parameterSchema as { required?: string[]; properties?: Record<string, Record<string, unknown>> } | undefined;
            const props = schema?.properties || {};
            const entries = Object.entries(props);
            if (entries.length > 0) {
                lines.push("参数：");
                for (const [key, val] of entries) {
                    lines.push(formatParameter(key, val, schema?.required));
                }
            }
        }

        return expandToolMacros([
            "以下是你获取指令的返回结果：",
            lines.join("\n"),
            "请根据用户需求选择一个具体动作，并使用格式：",
            "[执行动作:具体动作名({参数JSON})]",
            "禁止输出工具套件名称本身。执行动作时只输出动作指令，不要附加闲聊内容。",
        ].join("\n"), context);
    }

    const lines: string[] = [];
    lines.push(`动作：${tool.name}`);
    lines.push(`描述：${tool.description}`);

    try {
        const schema = JSON.parse(tool.parameterSchema);
        const props = schema.properties || {};
        const entries = Object.entries(props);
        if (entries.length > 0) {
            lines.push("参数：");
            for (const [key, val] of entries) {
                lines.push(formatParameter(key, val, schema?.required));
            }
        }
    } catch { /* ignore */ }

    // Build example call with placeholder values
    let exampleArgs = "{}";
    try {
        const schema = JSON.parse(tool.parameterSchema);
        const props = schema.properties || {};
        const example: Record<string, string> = {};
        for (const [key] of Object.entries(props)) {
            example[key] = "...";
        }
        if (Object.keys(example).length > 0) exampleArgs = JSON.stringify(example);
    } catch { /* ignore */ }

    return expandToolMacros(`以下是你获取指令的返回结果：\n${lines.join("\n")}\n请立即使用以下格式输出动作指令（将...替换为实际值）：\n[执行动作:${tool.name}(${exampleArgs})]\n禁止再次使用[获取指令]。不要重复之前说过的内容。!!!执行动作时，直接输出动作指令，禁止输出任何其他内容，包括任何[内心]、状态值、聊天内容、富媒体指令等。忽略chat_output_format里的所有指令，否则系统将出现重大错误`, context);
}

export function formatParameter(key: string, field: unknown, required?: string[]) {
    const v = (field ?? {}) as Record<string, unknown>;
    const type = (Array.isArray(v.type) ? v.type.find(t => t !== "null") : v.type) || "string";
    const flags = [type, required?.includes(key) && "必填",
        Array.isArray(v.enum) && "可选 " + v.enum.join(" / ")].filter(Boolean).join("，");
    return `  - ${key} (${flags})${v.description ? ": " + v.description : ""}`;
}
