"use client";

import { useState } from "react";
import { Cloud, CloudDownload, CloudUpload, Database, KeyRound, Link2, ShieldCheck, Trash2, Image as ImageIcon } from "lucide-react";
import { Input, Toggle } from "@/components/ui/form";
import {
    getLocalImageStats,
    loadImageHostConfig,
    migrateLocalImagesToHost,
    pullHostImagesBackToLocal,
    saveImageHostConfig,
    testImageHostConnection,
    type ImageHostConfig,
    type ImageHostProvider,
} from "@/lib/image-host";

export function ImageHostingSettings({ onNotice }: { onNotice?: (msg: string) => void }) {
    const [cfg, setCfg] = useState<ImageHostConfig>(() => loadImageHostConfig());
    const [stats, setStats] = useState(() => getLocalImageStats());
    const [busy, setBusy] = useState<string | null>(null);
    const [progressText, setProgressText] = useState<string>("");

    const save = (next: ImageHostConfig, msg?: string) => {
        setCfg(next);
        saveImageHostConfig(next);
        if (msg) onNotice?.(msg);
    };

    const refreshStats = () => setStats(getLocalImageStats());

    const cardStyle = {
        borderRadius: 18,
        background: "var(--surface-glass, rgba(255,255,255,0.75))",
        border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
        overflow: "hidden",
    };

    const rowStyle = {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        padding: "12px 14px",
        borderTop: "1px solid var(--border-subtle, rgba(0,0,0,0.06))",
    };

    const iconBox = (bg: string) => ({
        width: 28,
        height: 28,
        borderRadius: 8,
        background: bg,
        color: "#fff",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
    });

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={cardStyle}>
                <div style={{ padding: "12px 14px 8px", fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.55 }}>
                    把 App 里的图片搬到你自己的图床，本机只留一条链接。好处：数据库瘦身、备份文件大幅缩小、导入导出快很多。网址与密钥只保存在你的设备上。
                </div>

                {/* 新图自动上传 */}
                <div style={rowStyle}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span style={iconBox("#60a5fa")}><ImageIcon size={15} /></span>
                        <div>
                            <div style={{ fontSize: 14, fontWeight: 500 }}>新图自动上传图床</div>
                            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>先存本机秒出、落地后后台上传；关闭时不发任何请求</div>
                        </div>
                    </div>
                    <Toggle
                        checked={cfg.autoUpload}
                        onChange={v => save({ ...cfg, autoUpload: v }, v ? "已开启新图自动上传图床" : "已关闭新图自动上传")}
                    />
                </div>

                {/* 图床服务选择 */}
                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={iconBox("#818cf8")}><Database size={15} /></span>
                        <span style={{ fontSize: 14 }}>图床服务</span>
                    </span>
                    <select
                        value={cfg.provider}
                        onChange={e => save({ ...cfg, provider: e.target.value as ImageHostProvider })}
                        style={{ padding: "5px 8px", borderRadius: 8, border: "1px solid var(--border-subtle, rgba(0,0,0,0.12))", fontSize: 13 }}
                    >
                        <option value="supabase">Supabase Storage（推荐）</option>
                        <option value="imgbb">ImgBB（免费轻量）</option>
                        <option value="custom">自定义上传接口</option>
                    </select>
                </div>

                {cfg.provider === "supabase" && (
                    <>
                        <div style={{ padding: "6px 14px 4px", fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                            填项目网址与 service_role 密钥后按「测试连接」，会自动建一个【公开】存储桶。注意：图床桶必须是公开的，否则图片链接读不出来。
                        </div>
                        <div style={{ ...rowStyle, flexDirection: "column", alignItems: "stretch", gap: 6 }}>
                            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                                <span style={iconBox("#4ade80")}><Link2 size={14} /></span> 项目网址
                            </label>
                            <Input
                                type="text"
                                value={cfg.supabaseUrl}
                                onChange={e => save({ ...cfg, supabaseUrl: e.target.value })}
                                placeholder="https://xxxx.supabase.co"
                            />
                        </div>
                        <div style={{ ...rowStyle, flexDirection: "column", alignItems: "stretch", gap: 6 }}>
                            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                                <span style={iconBox("#f472b6")}><KeyRound size={14} /></span> 密钥（service_role）
                            </label>
                            <Input
                                type="password"
                                value={cfg.supabaseKey}
                                onChange={e => save({ ...cfg, supabaseKey: e.target.value })}
                                placeholder="输入 Supabase service_role 密钥..."
                            />
                        </div>
                        <div style={{ ...rowStyle, flexDirection: "column", alignItems: "stretch", gap: 6 }}>
                            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                                <span style={iconBox("#2dd4bf")}><Cloud size={14} /></span> 存储桶名称
                            </label>
                            <Input
                                type="text"
                                value={cfg.supabaseBucket}
                                onChange={e => save({ ...cfg, supabaseBucket: e.target.value })}
                                placeholder="safehouse-images"
                            />
                        </div>
                    </>
                )}

                {cfg.provider === "imgbb" && (
                    <div style={{ ...rowStyle, flexDirection: "column", alignItems: "stretch", gap: 6 }}>
                        <label style={{ fontSize: 13 }}>ImgBB API Key</label>
                        <Input
                            type="password"
                            value={cfg.imgbbApiKey}
                            onChange={e => save({ ...cfg, imgbbApiKey: e.target.value })}
                            placeholder="填入 ImgBB API Key..."
                        />
                    </div>
                )}

                {cfg.provider === "custom" && (
                    <>
                        <div style={{ ...rowStyle, flexDirection: "column", alignItems: "stretch", gap: 6 }}>
                            <label style={{ fontSize: 13 }}>自定义上传地址（POST multipart file）</label>
                            <Input
                                type="text"
                                value={cfg.customUrl}
                                onChange={e => save({ ...cfg, customUrl: e.target.value })}
                                placeholder="https://your-host/upload"
                            />
                        </div>
                        <div style={{ ...rowStyle, flexDirection: "column", alignItems: "stretch", gap: 6 }}>
                            <label style={{ fontSize: 13 }}>访问令牌（可选）</label>
                            <Input
                                type="password"
                                value={cfg.customToken}
                                onChange={e => save({ ...cfg, customToken: e.target.value })}
                                placeholder="Bearer Token..."
                            />
                        </div>
                    </>
                )}

                {/* 测试连接 */}
                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={iconBox("#2dd4bf")}><ShieldCheck size={15} /></span>
                        <span style={{ fontSize: 14 }}>测试连接</span>
                    </span>
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={async () => {
                            setBusy("test");
                            const res = await testImageHostConnection(cfg);
                            setBusy(null);
                            setProgressText(res.message);
                            onNotice?.(res.message);
                        }}
                        style={{ border: "none", background: "transparent", color: "#0ea5e9", fontWeight: 600, fontSize: 13.5, cursor: "pointer" }}
                    >
                        {busy === "test" ? "测试中..." : "测试"}
                    </button>
                </div>

                {/* 上传成功后删除本机字节 */}
                <div style={rowStyle}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span style={iconBox("#ef4444")}><Trash2 size={15} /></span>
                        <div>
                            <div style={{ fontSize: 14, fontWeight: 500 }}>上传成功后删除本机字节</div>
                            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                                开启后本机真正瘦身；图床失效时将无法看图，请确保图床可靠
                            </div>
                        </div>
                    </div>
                    <Toggle
                        checked={cfg.deleteLocalAfterUpload}
                        onChange={v => save({ ...cfg, deleteLocalAfterUpload: v })}
                    />
                </div>

                {/* 统计条 */}
                <div style={{ padding: "8px 14px", fontSize: 12, color: "var(--text-secondary)", background: "rgba(0,0,0,0.025)" }}>
                    本机图片：{stats.localCount} 张（约 {stats.localApproxMb.toFixed(2)} MB） · 已在图床：{stats.hostedCount} 张
                </div>

                {/* 一键把存量图片搬上图床 */}
                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={iconBox("#6366f1")}><CloudUpload size={15} /></span>
                        <div>
                            <div style={{ fontSize: 14, fontWeight: 500 }}>一键把存量图片搬上图床</div>
                            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>将本机 Base64 图片迁移为云端外链</div>
                        </div>
                    </span>
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={async () => {
                            setBusy("up");
                            setProgressText("正在扫描并搬运存量图片...");
                            const res = await migrateLocalImagesToHost(cfg, (d, t) => setProgressText(`搬运进度：${d} / ${t}`));
                            setBusy(null);
                            refreshStats();
                            const msg = `搬运完成：成功 ${res.migrated} 张，失败 ${res.failed} 张`;
                            setProgressText(msg);
                            onNotice?.(msg);
                        }}
                        style={{ border: "none", background: "transparent", color: "#0ea5e9", fontWeight: 600, fontSize: 13.5, cursor: "pointer", flexShrink: 0 }}
                    >
                        {busy === "up" ? "搬运中..." : "开始搬运"}
                    </button>
                </div>

                {/* 把图床上的图搬回本机 */}
                <div style={rowStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={iconBox("#4ade80")}><CloudDownload size={15} /></span>
                        <div>
                            <div style={{ fontSize: 14, fontWeight: 500 }}>把图床上的图搬回本机</div>
                            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>换图床或停用图床时一键收齐，不删除远端文件</div>
                        </div>
                    </span>
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={async () => {
                            setBusy("down");
                            setProgressText("正在从图床拉回本机...");
                            const res = await pullHostImagesBackToLocal((d, t) => setProgressText(`拉回进度：${d} / ${t}`));
                            setBusy(null);
                            refreshStats();
                            const msg = `搬回完成：成功 ${res.restored} 张，失败 ${res.failed} 张`;
                            setProgressText(msg);
                            onNotice?.(msg);
                        }}
                        style={{ border: "none", background: "transparent", color: "#0ea5e9", fontWeight: 600, fontSize: 13.5, cursor: "pointer", flexShrink: 0 }}
                    >
                        {busy === "down" ? "搬回中..." : "搬回本机"}
                    </button>
                </div>
            </div>

            {progressText && (
                <div style={{ fontSize: 12, color: "var(--text-secondary)", padding: "8px 12px", borderRadius: 12, background: "rgba(0,0,0,0.04)" }}>
                    {progressText}
                </div>
            )}
        </div>
    );
}
