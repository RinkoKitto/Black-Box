import { kvGet, registerKvMigration } from "@/lib/kv-db";

export const VISION_API_KEY = "safehouse_vision_api_v1";
registerKvMigration(VISION_API_KEY);

export type VisionApiConfig = {
    enabled: boolean;
    mode: "preset" | "custom";
    presetId: string;
    baseUrl: string;
    apiKey: string;
    model: string;
};

const DEFAULT_VISION: VisionApiConfig = {
    enabled: false,
    mode: "preset",
    presetId: "",
    baseUrl: "",
    apiKey: "",
    model: "gpt-4o-mini",
};

export function loadVisionApiConfig(): VisionApiConfig {
    const raw = kvGet(VISION_API_KEY);
    if (!raw) return DEFAULT_VISION;
    try {
        return { ...DEFAULT_VISION, ...(JSON.parse(raw) as Partial<VisionApiConfig>) };
    } catch {
        return DEFAULT_VISION;
    }
}
