import { createBuiltinPreset } from "@/lib/builtin-preset";
import { loadPresets } from "@/lib/settings-storage";
import { writePresetsCacheAsync } from "@/lib/settings-db";
import { groupToolTemplate, toolTemplate, toolResultBoundary } from "@/lib/tool-prompt";
import { CORE_MEMORY_HEADER, LONG_TERM_MEMORY_HEADER } from "@/lib/memory-injector";
import { gapTemplate } from "@/lib/prompt-time";
import * as status from "@/lib/chat-status-region";
import * as bilingual from "@/lib/bilingual-prompt-defaults";
import { defaults, titles, type ModuleId } from "./defaults";
import { readModule, runtimePrompts, slots } from "./store";

export type Entry = {
    id: string; title: string; category: string; scene: string; source: string;
    raw: string; current: string; state: string; edit?: ModuleId; previous?: string; template?: { presetId: string; content: string; builtin: boolean };
};

function category(id: string, marker?: boolean) {
    if (id.endsWith("_tools")) return "工具调用";
    if (/memory/i.test(id)) return "记忆系统";
    if (/calendar/i.test(id)) return "时间与情境";
    if (marker) return "角色与世界观";
    if (/wake|followup|reconnect|care/.test(id)) return "后台任务";
    if (/format|blacklist|actions|reminder/.test(id)) return "交互行为";
    return id.startsWith("chat_") ? "基础聊天" : "其他 App";
}

export async function saveTemplate(item: Entry, text: string) {
    const target = item.template;
    if (!target || !text.trim()) throw new Error("请选择可编辑的非空模板");
    const presets = loadPresets();
    const preset = presets.find(p => p.id === target.presetId);
    const prompt = preset?.prompts.find(p => p.identifier === item.id);
    if (!preset || !prompt || prompt.marker || prompt.content !== target.content)
        throw new Error("预设已变化，请重新打开后再编辑");
    prompt.content = text;
    preset.updatedAt = Date.now();
    await writePresetsCacheAsync(presets);
    window.dispatchEvent(new Event("settings-presets-updated"));
}

export function catalog(presetId?: string): Entry[] {
    const factory = createBuiltinPreset();
    const presets = loadPresets();
    const local = presets.find(p => p.id === presetId) ?? presets.find(p => p.builtIn) ?? factory;
    const effective = runtimePrompts(local);
    const entries: Entry[] = (Object.keys(defaults) as ModuleId[]).map(id => {
        const v = readModule(id);
        const history = id.startsWith("history.");
        const phone = id.startsWith("phone.");
        const parent = Object.keys(slots).find(k => slots[k]?.includes(id));
        const parentPrompt = local.prompts.find(p => p.identifier === parent);
        const present = !parent || (parentPrompt?.content.split("\n").includes(defaults[id]) &&
            (local.prompt_order?.find(p => p.identifier === parent)?.enabled ?? parentPrompt.enabled));
        return {
            id, edit: id, title: titles[id], category: phone ? "查手机" : history ? "记忆系统" : "基础聊天",
            scene: phone ? (id === "phone.setup" ? "首次创建 · 所有角色" : "已创建手机的主线私聊 · 所有预设") : history ? "私聊与群聊 · 所有预设 · 提醒仅在近期折叠时触发" : "内置预设 · " + (id === "group.style" ? "群聊" : "私聊") + "文字模式",
            source: phone ? "features/bot-phone" : "features/prompt-studio/defaults.ts → " + (history ? "chat-engine / group-chat-engine" : "runtimePrompts → " + parent),
            raw: defaults[id], current: v.enabled && present ? v.text : "", previous: v.previous,
            state: (v.changed ? "已覆盖" : "默认") + (v.enabled ? " · 开启" : " · 关闭") + (present ? "" : " · 上级模板关闭或已改写，未注入"),
        };
    });
    if (!local.builtIn) entries.splice(0, entries.length, ...entries.filter(e => e.id.startsWith("history.") || e.id.startsWith("phone.")));
    for (const p of local.builtIn ? factory.prompts : local.prompts) {
        const stored = local.prompts.find(item => item.identifier === p.identifier);
        const actual = effective.find(item => item.identifier === p.identifier);
        const enabled = actual && (local.prompt_order?.find(item => item.identifier === p.identifier)?.enabled ?? actual.enabled);
        const customized = stored?.content !== p.content;
        entries.push({
            id: p.identifier, title: p.name, category: category(p.identifier, p.marker),
            scene: p.tags?.join(" + ") || "按预设顺序与上下文命中",
            source: local.name + " → lib/llm-prompt-assembler.ts · " + (p.marker ? "getMarkerContent" : "buildProcessingOrder"),
            raw: p.content, current: enabled ? actual.content : "",
            template: stored && !stored.marker && !p.marker ? {
                presetId: local.id, content: stored.content, builtin: !!local.builtIn,
            } : undefined,
            state: (p.marker ? "动态数据 · 展开值见请求" : "预设正文") +
                (enabled ? " · 按场景" : " · 未启用或缺失") + (customized && actual ? " · 本地编辑" : ""),
        });
    }
    function locked(id: string, title: string, category: string, scene: string, source: string, raw: string) {
        entries.push({ id, title, category, scene, source, raw, current: raw, state: "动态模板 · 只读 · 按条件触发" });
    }
    locked("core.header", "核心记忆前言", "记忆系统", "有核心记忆时", "lib/memory-injector.ts → formatCoreMemories", CORE_MEMORY_HEADER);
    locked("long.header", "长期记忆前言", "记忆系统", "检索命中时", "lib/memory-injector.ts → formatLongTermMemories", LONG_TERM_MEMORY_HEADER);
    locked("gap", "聊天间隔", "时间与情境", "时间感知开启且相隔至少 30 分钟", "lib/prompt-time.ts → buildTurnGapNote", gapTemplate);
    locked("tool.result", "执行结果约束", "工具调用", "原生及文本工具返回后", "lib/chat-engine.ts / lib/tool-executor.ts → toolResultBoundary", toolResultBoundary);
    locked("tools", "私聊动作发现", "工具调用", "启用文本工具", "lib/tool-prompt.ts → formatToolsForPrompt", toolTemplate);
    locked("groupTools", "群聊动作发现", "工具调用", "群聊启用文本工具", "lib/tool-prompt.ts → formatGroupToolsForPrompt", groupToolTemplate);
    for (const [key, value] of Object.entries(status)) {
        if (key.startsWith("NATIVE_STATUS_REGION_") && typeof value === "string") {
            locked(key, key.replace("NATIVE_STATUS_REGION_", "原生状态栏 · "), "交互行为", "会话使用原生状态栏", "lib/chat-status-region.ts → resolveStatusRegion*", value);
        }
    }
    for (const [key, value] of Object.entries(bilingual)) {
        if (typeof value === "string") locked(key, key, "交互行为", "双语开启 · 可由会话覆盖", "lib/bilingual-prompt-defaults.ts → resolveBilingualPrompt", value);
    }
    return entries;
}

export const macros: Record<string, string> = {
    tools: "私聊可用工具，原生调用时由接口提供", groupTools: "群聊可用工具",
    state: "上一轮角色状态", char: "角色名", user: "用户名", group: "群名", groupRoster: "群成员", timeContext: "当前时间与时区",
    gap: "聊天间隔", last: "上条时间", toolList: "已授权工具列表", customStickers: "可用表情包", stickerExample: "表情示例",
    statusRegionComposition: "状态区组成", statusRegionSection: "状态区格式", statusRegionExampleLine: "状态示例行",
    statusRegionFullExample: "完整状态示例", chatBilingualInstruction: "双语协议", offlineBilingualInstruction: "线下双语协议",
    offlineSummaryTag: "总结标签", customAppRichMediaDirectives: "应用富媒体标记", count: "跟进次数", delay: "跟进延迟",
    timedWakeElapsedMinutes: "唤醒间隔分钟", timedWakeIntent: "唤醒意图", periodCareContext: "关怀上下文",
    diaryEntryContext: "日记素材", noteWallContext: "留言墙", vnBeats: "剧情节拍", vnCurrentBeat: "当前节拍",
    vnScenes: "场景", vnSprites: "立绘", affinity: "好感度", xiaohongshuBilingualInstruction: "双语规则",
    xiaohongshuCommentContext: "评论", xiaohongshuMentionContext: "提及", xiaohongshuFeedContext: "动态",
    xiaohongshuUserPostContext: "用户帖子",
};
