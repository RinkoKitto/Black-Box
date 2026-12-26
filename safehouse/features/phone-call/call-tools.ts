import { getEnabledTools, loadMcpServers } from "@/lib/tool-storage";
import { executeToolCalls, parseToolCalls, type MediaAttachment } from "@/lib/tool-executor";
import { getInternalCapability, getInternalCapabilitySubToolDefinitions,
    CALENDAR_MANAGEMENT_CAPABILITY_ID, MUSIC_CONTROL_CAPABILITY_ID, SEND_FILE_CAPABILITY_ID } from "@/lib/internal-capability-storage";
import { isAppToolEffectAllowed } from "@/lib/core/app-permissions";
import { listRegisteredTools } from "@/lib/core/tool-registry";

type Action = { name: string; description: string; schema: string; serverId?: string };
const supported = new Set([CALENDAR_MANAGEMENT_CAPABILITY_ID, MUSIC_CONTROL_CAPABILITY_ID, SEND_FILE_CAPABILITY_ID]);

function available(characterId: string) {
    const servers = loadMcpServers().filter(s => s.enabled && s.mode !== "memory"
        && (s.scope !== "characters" || s.allowedCharacterIds?.includes(characterId)));
    const handlers = listRegisteredTools();
    const actions: Action[] = [];
    for (const tool of getEnabledTools("chat")) {
        if (tool.source === "mcp_server" && servers.some(s => s.id === tool.sourceId)) {
            for (const sub of tool.mcpTools ?? []) actions.push({
                name: sub.name, serverId: tool.sourceId, description: sub.description ?? "",
                schema: JSON.stringify(sub.inputSchema ?? {}),
            });
        }
        if (tool.source !== "internal" || !supported.has(tool.sourceId)) continue;
        const capability = getInternalCapability(tool.sourceId);
        if (!capability) continue;
        const children = getInternalCapabilitySubToolDefinitions(capability);
        for (const item of children.length ? children : [tool]) {
            const handler = handlers.find(h => h.name === item.name);
            if (handler && isAppToolEffectAllowed(handler.ownerFeature, handler.effect ?? "read", characterId))
                actions.push({ name: item.name, description: item.description, schema: item.parameterSchema });
        }
    }
    return actions.filter(action => actions.filter(other => other.name === action.name).length === 1);
}

const MAX_CALL_ACTIONS = 3;

export function callToolPrompt(characterId: string, trigger: "user" | "greeting" | "silence" = "user") {
    const tools = available(characterId);
    if (!tools.length) return "";
    return [
        "当前本地时间：" + new Date().toLocaleString("zh-CN"),
        trigger === "user" ? "根据当前对话按需使用工具。" : "本轮是主动问候或安静接话，也可按需使用工具。不要重复之前已完成的操作。",
        "如需执行，按顺序输出最多 " + MAX_CALL_ACTIONS + " 个 [执行动作:动作名(参数JSON)]，每个单独一行。等真实结果再说话，不要假称完成。",
        "给用户记日程用 owner=user。发图片用发送文件的 type=image 和真实 http(s) 图片 url，禁止编造链接。",
        ...tools.map(t => t.name + " " + t.description + " " + t.schema),
    ].join("\n");
}

export async function handleCallAction(raw: string, ctx: {
    characterId: string; sessionId: string; turnId?: string; signal: AbortSignal;
    deliver: (attachment: MediaAttachment) => Promise<boolean>;
    speakResult: (data: string) => Promise<string>;
}) {
    const { toolCalls } = parseToolCalls(raw);
    if (!toolCalls.length) return /\[(?:执行动作|获取指令|调用工具)[:：]/.test(raw) ? "没能识别这个操作。" : null;
    if (!ctx.turnId || ctx.signal.aborted) return "";
    const counts = new Map<string, number>();
    const receipts: string[] = [];
    const data: string[] = [];
    for (const call of toolCalls.slice(0, MAX_CALL_ACTIONS)) {
        if (ctx.signal.aborted) return "";
        const action = available(ctx.characterId).find(t => t.name === call.name);
        if (!action) {
            receipts.push(call.name + "现在不可用。");
            continue;
        }
        if (!action.serverId && call.name === "发送文件" && !call.args.content && !/^https?:\/\//i.test(String(call.args.url || ""))) {
            receipts.push("我需要一个可用的文件链接。");
            continue;
        }
        const [result] = await executeToolCalls([call], {
            characterId: ctx.characterId, sessionId: ctx.sessionId, signal: ctx.signal, sourceEngine: "chat",
            requestId: "call:" + ctx.sessionId + ":" + ctx.turnId, appId: "chat", memoryWriteScope: "readonly",
        }, action.serverId, counts);
        if (ctx.signal.aborted) return "";
        if (!result?.success || result.pendingApproval) {
            receipts.push(result?.userNotice || call.name + "未完成。");
            continue;
        }
        if (result.mediaAttachments?.length) {
            let delivered = true;
            for (const file of result.mediaAttachments) {
                if (ctx.signal.aborted) return "";
                if (!await ctx.deliver(file).catch(() => false)) delivered = false;
            }
            receipts.push(delivered ? "发到聊天里了，你看看。" : "没能确认聊天附件已送达。");
        } else if (result.data && (result.continueConversation || action.serverId)) {
            data.push(result.data.slice(0, 5000));
        } else {
            receipts.push(result.userNotice || call.name + "已完成。");
        }
    }
    if (data.length && !ctx.signal.aborted) {
        const spoken = await ctx.speakResult(data.join("\n")).catch(() => "");
        receipts.push(spoken && !spoken.includes("[") ? spoken : "操作已完成。");
    }
    if (toolCalls.length > MAX_CALL_ACTIONS) receipts.push("这轮只处理了前三项。");
    return ctx.signal.aborted ? "" : receipts.join("\n");
}
