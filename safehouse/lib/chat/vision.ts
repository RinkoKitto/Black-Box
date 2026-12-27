import type { ChatMessage } from "./types";
import { isVisionPromptImageMessage } from "./vision-policy";
import { httpFetch } from "../native-http";
import { isMediaStoreRef, loadMediaBlob } from "../media-cache-storage";

const LLM_IMAGE_MAX_SIDE = 512;
const LLM_IMAGE_JPEG_QUALITY = 0.72;

function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("图片读取失败"));
        reader.readAsDataURL(blob);
    });
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(blob);
        const image = new Image();
        image.onload = () => {
            URL.revokeObjectURL(url);
            resolve(image);
        };
        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("图片解码失败"));
        };
        image.src = url;
    });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
    return new Promise((resolve) => {
        canvas.toBlob(resolve, mimeType, quality);
    });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
    const match = dataUrl.match(/^data:([^;,]+)(;base64)?,(.*)$/);
    if (!match) return null;
    const mimeType = match[1] || "application/octet-stream";
    const isBase64 = Boolean(match[2]);
    try {
        const raw = isBase64 ? atob(match[3]) : decodeURIComponent(match[3]);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
        return new Blob([bytes], { type: mimeType });
    } catch {
        return null;
    }
}

export async function readCompressedImageDataUrl(blob: Blob): Promise<string> {
    return (await rasterizeImageBlobToJpegDataUrl(blob)) ?? blobToDataUrl(blob);
}

async function rasterizeImageBlobToJpegDataUrl(blob: Blob): Promise<string | null> {
    if (typeof document === "undefined" || typeof Image === "undefined") {
        return null;
    }

    try {
        const image = await loadImageFromBlob(blob);
        const sourceWidth = image.naturalWidth || image.width;
        const sourceHeight = image.naturalHeight || image.height;
        if (!sourceWidth || !sourceHeight) return null;

        const scale = Math.min(1, LLM_IMAGE_MAX_SIDE / Math.max(sourceWidth, sourceHeight));
        const width = Math.max(1, Math.round(sourceWidth * scale));
        const height = Math.max(1, Math.round(sourceHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) return null;

        context.fillStyle = "#fff";
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);

        const compressed = await canvasToBlob(canvas, "image/jpeg", LLM_IMAGE_JPEG_QUALITY);
        return compressed ? blobToDataUrl(compressed) : null;
    } catch {
        return null;
    }
}

function getImageRefMimeType(imageRef: string): string {
    const match = imageRef.match(/^data:([^;,]+)/i);
    return match?.[1]?.toLowerCase() ?? "";
}

function isGifMimeType(mimeType: string | undefined): boolean {
    return (mimeType || "").toLowerCase().includes("image/gif");
}

function isLikelyGifImageRef(imageRef: string): boolean {
    if (/^data:image\/gif[;,]/i.test(imageRef)) return true;
    try {
        const parsed = new URL(imageRef);
        return parsed.pathname.toLowerCase().endsWith(".gif");
    } catch {
        return /\.gif(?:$|[?#])/i.test(imageRef);
    }
}

async function fetchRemoteImageBlob(url: string): Promise<Blob | null> {
    if (typeof fetch === "undefined") return null;
    try {
        const response = await httpFetch(url);
        if (!response.ok) return null;
        return response.blob();
    } catch {
        return null;
    }
}

export async function resolveCompressedImageDataUrl(imageRef: string): Promise<string | null> {
    if (isMediaStoreRef(imageRef)) {
        const result = await loadMediaBlob(imageRef);
        return result ? readCompressedImageDataUrl(result.blob) : null;
    }
    if (imageRef.startsWith("data:image/")) {
        const blob = dataUrlToBlob(imageRef);
        return blob ? readCompressedImageDataUrl(blob) : imageRef;
    }
    return imageRef;
}

type VisionImageResolveResult =
    | { url: string }
    | { drop: true }
    | { keep: true };

async function resolveVisionImageRefForApi(imageRef: string): Promise<VisionImageResolveResult> {
    if (isMediaStoreRef(imageRef)) {
        const result = await loadMediaBlob(imageRef);
        if (!result) return { keep: true };
        if (isGifMimeType(result.mimeType) || isGifMimeType(result.blob.type)) {
            const staticDataUrl = await rasterizeImageBlobToJpegDataUrl(result.blob);
            return staticDataUrl ? { url: staticDataUrl } : { drop: true };
        }
        return { url: await readCompressedImageDataUrl(result.blob) };
    }

    if (imageRef.startsWith("data:image/")) {
        const blob = dataUrlToBlob(imageRef);
        if (!blob) return { keep: true };
        if (isGifMimeType(getImageRefMimeType(imageRef)) || isGifMimeType(blob.type)) {
            const staticDataUrl = await rasterizeImageBlobToJpegDataUrl(blob);
            return staticDataUrl ? { url: staticDataUrl } : { drop: true };
        }
        return { url: await readCompressedImageDataUrl(blob) };
    }

    try {
        const parsed = new URL(imageRef);
        const isLegacyShortcutMedia = parsed.pathname === "/api/push/shortcut-commands/media";
        const isShortcutResultMedia = parsed.pathname.endsWith("/functions/v1/push-shortcut-result")
            && parsed.searchParams.get("download") === "1";
        if (isLegacyShortcutMedia || isShortcutResultMedia) return { drop: true };
    } catch {
        // 非 URL 引用继续交给下方的常规判断。
    }

    if (isLikelyGifImageRef(imageRef)) {
        const blob = await fetchRemoteImageBlob(imageRef);
        if (!blob) return { drop: true };
        const staticDataUrl = await rasterizeImageBlobToJpegDataUrl(blob);
        return staticDataUrl ? { url: staticDataUrl } : { drop: true };
    }

    return { url: imageRef };
}

export async function prepareVisionPromptImageMessage(msg: ChatMessage): Promise<void> {
    if (!isVisionPromptImageMessage(msg) || !msg.mediaUrl) return;
    const result = await resolveVisionImageRefForApi(msg.mediaUrl);
    if ("url" in result) {
        msg.mediaUrl = result.url;
    } else if ("drop" in result) {
        msg.mediaUrl = undefined;
    }
}
