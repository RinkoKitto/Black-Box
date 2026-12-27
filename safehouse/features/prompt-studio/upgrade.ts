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
