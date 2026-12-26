import type { StickerItem } from "@/lib/custom-sticker-storage";
import { kvGet, kvRemove } from "@/lib/kv-db";
import { isHashMediaId, isMediaStoreRef, MEDIA_STORE_PROTOCOL } from "@/lib/media-cache-storage";

export type VisionResult = { text: string; description: string };
export const cachePrefix = (sessionId: string) => "sticker-vision-v1:" + encodeURIComponent(sessionId) + ":";

export function stickerVersion(item: StickerItem) {
    if (item.externalUrl && !isMediaStoreRef(item.externalUrl)) return;
    const ref = item.externalUrl ? item.externalUrl.slice(MEDIA_STORE_PROTOCOL.length) : item.assetId;
    return isHashMediaId(ref) ? ref.slice(3) : undefined;
}

export function cachedVision(key: string): VisionResult | undefined {
    const raw = kvGet(key);
    if (!raw) return;
    try {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.text === "string" && typeof parsed?.description === "string") return parsed;
    } catch { /* A corrupt optional cache entry can be rebuilt. */ }
    kvRemove(key);
}

// External URLs can change in place. Only content-addressed files are safe to reuse without reading the image.
export function stickerFields(item: StickerItem, sessionId?: string) {
    const version = sessionId && stickerVersion(item);
    const cached = sessionId && version ? cachedVision(cachePrefix(sessionId) + version) : undefined;
    return { text: item.text || cached?.text, description: item.description || cached?.description };
}
