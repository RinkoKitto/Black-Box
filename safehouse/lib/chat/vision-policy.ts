import type { ChatMessage } from "./types";

export const DEFAULT_VISION_IMAGE_PROMPT_LIMIT = 1;
export const MAX_VISION_IMAGE_PROMPT_LIMIT = 20;

export function normalizeVisionImagePromptLimit(value: unknown): number {
    if (value === undefined || value === null || value === "") return DEFAULT_VISION_IMAGE_PROMPT_LIMIT;
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_VISION_IMAGE_PROMPT_LIMIT;
    return Math.max(0, Math.min(MAX_VISION_IMAGE_PROMPT_LIMIT, Math.floor(parsed)));
}

export function isVisionPromptImageMessage(msg: ChatMessage): boolean {
    return msg.mediaType === "image"
        || (msg.mediaType === "media_file" && msg.mediaData?.fileType === "image");
}

export function applyVisionImagePromptLimit(history: ChatMessage[], limitValue: unknown): ChatMessage[] {
    const limit = normalizeVisionImagePromptLimit(limitValue);
    let remaining = limit;

    for (let index = history.length - 1; index >= 0; index -= 1) {
        const msg = history[index];
        if (!isVisionPromptImageMessage(msg) || !msg.mediaUrl) continue;
        if (remaining > 0) {
            remaining -= 1;
            continue;
        }
        history[index] = { ...msg, mediaUrl: undefined };
    }

    return history;
}
