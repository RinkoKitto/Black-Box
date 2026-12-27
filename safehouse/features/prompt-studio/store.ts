import { createKvStore } from "@/lib/core/kv-store";
import type { PresetConfig } from "@/lib/settings-types";
import { defaults, type ModuleId } from "./defaults";

type Override = { enabled: boolean; text?: string; baseline: string };
const store = createKvStore<Partial<Record<ModuleId, Override>>>("safehouse.prompt-studio.v1", {});

export function readModule(id: ModuleId) {
    const saved = store.load()[id];
    return { enabled: saved?.enabled !== false, text: saved?.text ?? defaults[id],
        previous: saved?.baseline, changed: !!saved };
}

export function saveModule(id: ModuleId, draft?: { enabled: boolean; text: string }) {
    if (!Object.hasOwn(defaults, id)) return;
    store.update(all => {
        if (!draft || (draft.enabled && draft.text === defaults[id])) delete all[id];
        else all[id] = {
            enabled: draft.enabled,
            text: id === "history.collapse" || draft.text === defaults[id] ? undefined : draft.text,
            baseline: defaults[id],
        };
        return all;
    });
}

export function instruction(id: ModuleId) {
    const value = readModule(id);
    return value.enabled ? value.text : "";
}

export const slots: Partial<Record<string, ModuleId[]>> = Object.assign(Object.create(null), {
    chat_output_format: ["chat.style", "chat.repetition"],
    group_chat_format: ["group.style"],
});

// Resolve only standalone factory lines. Never mutate the stored preset.
export function runtimePrompts(preset: PresetConfig) {
    if (!preset.builtIn) return preset.prompts;
    return preset.prompts.map(p => {
        const ids = slots[p.identifier];
        if (!ids || !p.content) return p;
        const content = p.content.split("\n").map(line => {
            const id = ids.find(key => defaults[key] === line);
            return id ? instruction(id) : line;
        }).join("\n");
        return { ...p, content };
    });
}
