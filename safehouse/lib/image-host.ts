// lib/image-host.ts
// 独立图床核心模块（支持 Supabase Storage / ImgBB / 自定义接口）：
// - 新图自动上传开关、上传成功后删除本机字节开关
// - Supabase Storage 测试连接并自动创建公开存储桶
// - 一键把存量图片搬上图床 & 一键把图床上的图搬回本机

import { loadCharacters, saveCharacters } from "./character-storage";
import { httpFetch } from "./native-http";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const IMAGE_HOST_STORAGE_KEY = "safehouse_image_host_v1";
registerKvMigration(IMAGE_HOST_STORAGE_KEY);

export type ImageHostProvider = "supabase" | "imgbb" | "custom";

export type ImageHostConfig = {
    autoUpload: boolean;
    provider: ImageHostProvider;
    // Supabase Storage
    supabaseUrl: string;
    supabaseKey: string;
    supabaseBucket: string;
    // ImgBB
    imgbbApiKey: string;
    // Custom POST endpoint
    customUrl: string;
    customToken: string;
    // 本机瘦身选项
    deleteLocalAfterUpload: boolean;
};

const DEFAULT_CONFIG: ImageHostConfig = {
    autoUpload: false,
    provider: "supabase",
    supabaseUrl: "",
    supabaseKey: "",
    supabaseBucket: "safehouse-images",
    imgbbApiKey: "",
    customUrl: "",
    customToken: "",
    deleteLocalAfterUpload: false,
};

export function loadImageHostConfig(): ImageHostConfig {
    const raw = kvGet(IMAGE_HOST_STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    try {
        return { ...DEFAULT_CONFIG, ...(JSON.parse(raw) as Partial<ImageHostConfig>) };
    } catch {
        return DEFAULT_CONFIG;
    }
}

export function saveImageHostConfig(cfg: ImageHostConfig): void {
    kvSet(IMAGE_HOST_STORAGE_KEY, JSON.stringify(cfg));
}

function cleanUrl(url: string): string {
    return (url || "").trim().replace(/\/+$/, "");
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; ext: string; mime: string } {
    const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
    if (!match) throw new Error("无效的 Base64 图片数据");
    const mime = match[1];
    const b64 = match[2];
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : mime.includes("gif") ? "gif" : "jpg";
    return { blob: new Blob([bytes], { type: mime }), ext, mime };
}

function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error || new Error("读取图片失败"));
        reader.readAsDataURL(blob);
    });
}

/**
 * 测试图床连通性：
 * 若为 Supabase Storage，会自动检查存储桶是否存在；不存在时自动创建一个【公开】存储桶。
 */
export async function testImageHostConnection(cfg: ImageHostConfig): Promise<{ ok: boolean; message: string }> {
    if (cfg.provider === "supabase") {
        const base = cleanUrl(cfg.supabaseUrl);
        const key = (cfg.supabaseKey || "").trim();
        const bucket = (cfg.supabaseBucket || "safehouse-images").trim();
        if (!base || !key || !bucket) {
            return { ok: false, message: "请填全 Supabase 项目网址、密钥和存储桶名称" };
        }
        try {
            const headers = {
                Authorization: `Bearer ${key}`,
                apikey: key,
                "Content-Type": "application/json",
            };
            const checkRes = await httpFetch(`${base}/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
                method: "GET",
                headers,
            });
            if (checkRes.ok) {
                const info = (await checkRes.json().catch(() => ({}))) as { public?: boolean };
                if (info.public === false) {
                    return { ok: true, message: `已连通，但存储桶「${bucket}」当前为私有，建议在 Supabase 后台设为 Public 否则外链无法显示` };
                }
                return { ok: true, message: `连接成功！公开存储桶「${bucket}」已就绪` };
            }
            // 不存在时自动创建公开桶
            const createRes = await httpFetch(`${base}/storage/v1/bucket`, {
                method: "POST",
                headers,
                body: JSON.stringify({ id: bucket, name: bucket, public: true }),
            });
            if (createRes.ok) {
                return { ok: true, message: `连接成功！已自动创建公开存储桶「${bucket}」` };
            }
            const err = await createRes.text().catch(() => "");
            return { ok: false, message: `建桶失败 (HTTP ${createRes.status}): ${err.slice(0, 120)}` };
        } catch (err) {
            return { ok: false, message: `连接异常: ${err instanceof Error ? err.message : String(err)}` };
        }
    }

    if (cfg.provider === "imgbb") {
        if (!cfg.imgbbApiKey.trim()) return { ok: false, message: "请填写 ImgBB API Key" };
        return { ok: true, message: "ImgBB API Key 已填写（上传时自动验证）" };
    }

    if (!cfg.customUrl.trim()) return { ok: false, message: "请填写自定义图床上传地址" };
    return { ok: true, message: "自定义图床地址已保存" };
}

/**
 * 上传单张 Base64 图片到当前配置的图床，返回公开 URL。
 */
export async function uploadDataUrlToHost(
    dataUrl: string,
    cfg: ImageHostConfig = loadImageHostConfig(),
    prefix: string = "img",
): Promise<string> {
    const { blob, ext, mime } = dataUrlToBlob(dataUrl);

    if (cfg.provider === "supabase") {
        const base = cleanUrl(cfg.supabaseUrl);
        const key = (cfg.supabaseKey || "").trim();
        const bucket = (cfg.supabaseBucket || "safehouse-images").trim();
        if (!base || !key || !bucket) throw new Error("Supabase 图床配置不完整");

        const objectPath = `${prefix}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const uploadUrl = `${base}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`;
        const res = await httpFetch(uploadUrl, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${key}`,
                apikey: key,
                "Content-Type": mime,
                "x-upsert": "true",
            },
            body: blob,
        });
        if (!res.ok) {
            const err = await res.text().catch(() => "");
            throw new Error(`Supabase 上传失败 (${res.status}): ${err.slice(0, 120)}`);
        }
        return `${base}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectPath}`;
    }

    if (cfg.provider === "imgbb") {
        const key = cfg.imgbbApiKey.trim();
        if (!key) throw new Error("请先填写 ImgBB API Key");
        const base64Body = dataUrl.split(",")[1] || "";
        const fd = new FormData();
        fd.append("image", base64Body);
        const res = await httpFetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(key)}`, {
            method: "POST",
            body: fd,
        });
        if (!res.ok) throw new Error(`ImgBB 上传失败 (${res.status})`);
        const data = (await res.json()) as { data?: { url?: string } };
        if (!data.data?.url) throw new Error("ImgBB 未返回图片链接");
        return data.data.url;
    }

    const customUrl = cleanUrl(cfg.customUrl);
    if (!customUrl) throw new Error("未配置自定义图床地址");
    const fd = new FormData();
    fd.append("file", blob, `${prefix}.${ext}`);
    const res = await httpFetch(customUrl, {
        method: "POST",
        headers: cfg.customToken ? { Authorization: `Bearer ${cfg.customToken}` } : undefined,
        body: fd,
    });
    if (!res.ok) throw new Error(`自定义图床上传失败 (${res.status})`);
    const data = (await res.json()) as { url?: string; data?: { url?: string } };
    const url = data.url || data.data?.url;
    if (!url) throw new Error("自定义图床未返回 url 字段");
    return url;
}

export type LocalImageStats = {
    localCount: number;
    localApproxMb: number;
    hostedCount: number;
};

export function getLocalImageStats(): LocalImageStats {
    const chars = loadCharacters();
    let localCount = 0;
    let localBytes = 0;
    let hostedCount = 0;

    for (const c of chars) {
        if (!c.avatar) continue;
        if (c.avatar.startsWith("data:image/")) {
            localCount += 1;
            localBytes += Math.round((c.avatar.length * 3) / 4);
        } else if (/^https?:\/\//i.test(c.avatar)) {
            hostedCount += 1;
        }
    }

    return {
        localCount,
        localApproxMb: localBytes / (1024 * 1024),
        hostedCount,
    };
}

/**
 * 一键把存量本机图片（角色头像等）搬上图床。
 */
export async function migrateLocalImagesToHost(
    cfg: ImageHostConfig,
    onProgress?: (done: number, total: number) => void,
): Promise<{ migrated: number; failed: number }> {
    const chars = loadCharacters();
    const targets = chars.filter(c => Boolean(c.avatar && c.avatar.startsWith("data:image/")));
    let migrated = 0;
    let failed = 0;

    for (let i = 0; i < targets.length; i++) {
        const char = targets[i];
        try {
            const url = await uploadDataUrlToHost(char.avatar!, cfg, "avatars");
            char.avatar = url;
            migrated += 1;
        } catch {
            failed += 1;
        }
        onProgress?.(i + 1, targets.length);
    }

    if (migrated > 0) saveCharacters(chars);
    return { migrated, failed };
}

/**
 * 把图床上的图片重新下载搬回本机（不删除图床远端文件，安全防丢图）。
 */
export async function pullHostImagesBackToLocal(
    onProgress?: (done: number, total: number) => void,
): Promise<{ restored: number; failed: number }> {
    const chars = loadCharacters();
    const targets = chars.filter(c => Boolean(c.avatar && /^https?:\/\//i.test(c.avatar)));
    let restored = 0;
    let failed = 0;

    for (let i = 0; i < targets.length; i++) {
        const char = targets[i];
        try {
            const res = await httpFetch(char.avatar!, { method: "GET" });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const blob = await res.blob();
            char.avatar = await blobToDataUrl(blob);
            restored += 1;
        } catch {
            failed += 1;
        }
        onProgress?.(i + 1, targets.length);
    }

    if (restored > 0) saveCharacters(chars);
    return { restored, failed };
}
