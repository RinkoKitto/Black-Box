import type { PresetConfig } from "@/lib/settings-types";

// Recognize intact v264 entries and subsequent stamped versions. Preserve local edits, order, flags and sampling.
const original: Record<string, string> = {
    "chat_optional_actions": "601-3150381814",
    "group_chat_optional_actions": "918-2178270232",
    "chat_immersion_instruction": "444-549504684",
    "chat_output_format": "3713-1349593361",
    "group_chat_format": "4610-3161570275",
    "chat_output_reminder": "110-4167058619",
    "group_chat_reminder": "114-3593496069"
};

function fingerprint(text: string) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return text.length + "-" + (hash >>> 0);
}

export function stampFactoryText(preset: PresetConfig): PresetConfig {
    for (const p of preset.prompts) {
        if (Object.hasOwn(original, p.identifier)) p.factoryFingerprint = fingerprint(p.content);
    }
    return preset;
}

export function refreshFactoryText(preset: PresetConfig, factory: () => PresetConfig) {
    if (!preset.builtIn) return;
    let fresh: PresetConfig | undefined;
    for (const p of preset.prompts) {
        if (!Object.hasOwn(original, p.identifier) || typeof p.content !== "string") continue;
        if (fingerprint(p.content) !== (p.factoryFingerprint ?? original[p.identifier])) continue;
        fresh ??= factory();
        const replacement = fresh.prompts.find(item => item.identifier === p.identifier);
        if (replacement) {
            p.content = replacement.content;
            p.factoryFingerprint = replacement.factoryFingerprint;
        }
    }
}

// Only retire exact legacy defaults. Local edits and independent copies stay intact.
const retired: Record<string, string> = {
    "story_output_format": "1030-3129750570",
    "vn_output_format": "1112-685647173",
    "vn_story_beats": "174-3799787260",
    "moments_post": "922-1768353709",
    "moments_comment": "762-2318688811",
    "moments_npc_reaction": "1619-1343202895",
    "moments_reply": "510-2700077729",
    "moments_npc_reply": "458-2707081875",
    "moments_optional_actions": "428-2976095250",
    "diary_entry_generation": "1104-1762663383",
    "diary_notewall_generation": "1340-838676158",
    "diary_notewall_reply": "829-2657392137",
    "xiaohongshu_bilingual_text": "35-3497588521",
    "xiaohongshu_character_activity": "2251-412798036",
    "xiaohongshu_user_post_reaction": "1212-3411333781",
    "xiaohongshu_comment_reply": "1123-2554013643",
    "xiaohongshu_mention_reply": "1065-2214937675",
    "adventure_react": "1036-945513772"
};

export function toolEntries(): PresetConfig["prompts"] {
    return ["chat", "group_chat"].map(scope => ({
        identifier: scope + "_tools",
        name: scope === "chat" ? "私聊 · 可用工具" : "群聊 · 可用工具",
        content: scope === "chat" ? "{{tools}}" : "{{groupTools}}",
        tags: [scope, "text"], role: "system", enabled: true, injection_position: 0, injection_depth: 0,
    }));
}

export function pruneRetired(preset: PresetConfig) {
    if (!preset.builtIn || (preset.builtInVersion ?? 0) >= 267) return false;
    preset.prompts = preset.prompts.filter(p =>
        !Object.hasOwn(retired, p.identifier) || retired[p.identifier] !== fingerprint(p.content ?? ""));
    const order = preset.prompt_order ??= preset.prompts.map(({identifier, enabled}) => ({identifier, enabled}));
    for (const tool of toolEntries()) {
        const macro = tool.content;
        if (preset.prompts.some(p => p.identifier === tool.identifier ||
            (!p.marker && p.content?.replace(/\s/g, "").includes(macro)))) continue;
        preset.prompts.push(tool);
        if (!order.some(p => p.identifier === tool.identifier)) {
            const index = order.findIndex(p => p.identifier === "shortTermMemory");
            order.splice(index < 0 ? order.length : index, 0, { identifier: tool.identifier, enabled: true });
        }
    }
    const ids = new Set(preset.prompts.map(p => p.identifier));
    preset.prompt_order = preset.prompt_order?.filter(p => ids.has(p.identifier));
    preset.builtInVersion = 267;
    return true;
}
