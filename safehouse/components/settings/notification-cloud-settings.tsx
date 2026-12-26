"use client";

import { useState } from "react";
import { Bell, Cloud, RefreshCw, Play, CheckCircle2, UploadCloud, KeyRound, Save } from "lucide-react";
import { Input, Toggle } from "@/components/ui/form";
import {
    loadNotifyCloudConfig,
    saveNotifyCloudConfig,
    type NotifyCloudConfig,
} from "@/lib/cloud-config";
import {
    syncCloudLifecycle,
    pauseCloud,
    resetWorldStatus,
    syncStateToCloud,
    testCloudHealth,
    triggerCloudTickOnce,
} from "@/lib/cloud-sync";

export { loadNotifyCloudConfig, type NotifyCloudConfig };

export function NotificationCloudSettings({ onNotice }: { onNotice?: (msg: string) => void }) {
    const [cfg, setCfg] = useState<NotifyCloudConfig>(() => loadNotifyCloudConfig());
    const [draftUrl, setDraftUrl] = useState<string>(() => loadNotifyCloudConfig().relayUrl);
    const [draftToken, setDraftToken] = useState<string>(() => loadNotifyCloudConfig().relayToken);
    const [busy, setBusy] = useState<string | null>(null);
    const [statusNote, setStatusNote] = useState<string>("");

    const hasUnsavedDraft = draftUrl !== cfg.relayUrl || draftToken !== cfg.relayToken;

    const save = (next: NotifyCloudConfig, msg?: string) => {
        if (cfg.relayUrl !== next.relayUrl || cfg.relayToken !== next.relayToken || !next.syncEnabled)
            resetWorldStatus();
        if (cfg.syncEnabled && !next.syncEnabled && cfg.relayUrl)
            void pauseCloud(cfg.relayUrl, cfg.relayToken).then(setStatusNote);
        setCfg(next);
        saveNotifyCloudConfig(next);
        syncCloudLifecycle();
        if (msg) onNotice?.(msg);
    };

    const commitDraftConnection = () => {
        const next: NotifyCloudConfig = {
            ...cfg,
            relayUrl: draftUrl.trim(),
            relayToken: draftToken,
        };
        setDraftUrl(next.relayUrl);
        save(next, next.relayUrl ? "已保存云端地址与令牌并更新连接" : "已清空云端地址并断开连接");
    };

    const handleToggleNotify = async (next: boolean) => {
        if (next && typeof Notification !== "undefined" && Notification.permission === "default") {
            const perm = await Notification.requestPermission().catch(() => "denied");
            if (perm !== "granted") {
                onNotice?.("浏览器未授予通知权限，请在浏览器地址栏允许通知");
                return;
            }
        }
        save({ ...cfg, browserNotifyEnabled: next }, next ? "已开启消息弹窗通知" : "已关闭消息弹窗通知");
    };

    const cardStyle = {
        padding: 14,
        borderRadius: 16,
        background: "var(--surface-glass, rgba(255,255,255,0.75))",
        border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
        display: "flex",
        flexDirection: "column" as const,
        gap: 12,
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={cardStyle}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <Bell size={18} style={{ color: "#f472b6" }} />
                        <div>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>消息通知弹窗</div>
                            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>网页端走系统通知，打包 APK 后自动切换安卓原生通知栏</div>
                        </div>
                    </div>
                    <Toggle checked={cfg.browserNotifyEnabled} onChange={v => void handleToggleNotify(v)} />
                </div>
            </div>

            <div style={cardStyle}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Cloud size={18} style={{ color: "#8b5cf6" }} />
                    <div>
                        <div style={{ fontSize: 14, fontWeight: 600 }}>云端中继 / 跨设备同步接口</div>
                        <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>同步后台角色、人设、近期互动条数与城市映射。关闭时会通知云端暂停后台活动。</div>
                    </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>中继 / 同步服务地址</label>
                    <Input
                        type="text"
                        value={draftUrl}
                        onChange={e => setDraftUrl(e.target.value)}
                        placeholder="如 http://192.168.0.112:18764 或抱脸服务地址"
                    />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>访问令牌（Token，仅存本机）</label>
                    <Input
                        type="password"
                        value={draftToken}
                        onChange={e => setDraftToken(e.target.value)}
                        placeholder="输入中继访问令牌..."
                    />
                </div>
                {hasUnsavedDraft && (
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 10px", borderRadius: 10, background: "rgba(139,92,246,0.08)" }}>
                        <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>地址或令牌有未保存的草稿，保存后生效</span>
                        <button
                            type="button"
                            onClick={commitDraftConnection}
                            style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "5px 10px", borderRadius: 8, fontSize: 12, border: "none", background: "#8b5cf6", color: "#fff", cursor: "pointer" }}
                        >
                            <Save size={12} /> 保存并应用
                        </button>
                    </div>
                )}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 4 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                        <RefreshCw size={14} /> 开启实时推送与同步
                    </span>
                    <Toggle
                        checked={cfg.syncEnabled}
                        onChange={v => {
                            const next: NotifyCloudConfig = {
                                ...cfg,
                                relayUrl: draftUrl.trim(),
                                relayToken: draftToken,
                                syncEnabled: v,
                            };
                            setDraftUrl(next.relayUrl);
                            save(next, v ? "已开启云端实时推送" : "已关闭云端实时推送");
                        }}
                    />
                </div>

                {/* 一键测活、同步与模拟巡检 */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: 6 }}>
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={async () => {
                            setBusy("health");
                            const res = await testCloudHealth(draftUrl);
                            setBusy(null);
                            const msg = res.ok ? `连通成功（safehouse-cloud v${res.version || "未知"}）${res.worldSupported ? "" : "，世界同步需要升级到 0.1.2 或更高版本"}` : `连通失败：${res.error}`;
                            setStatusNote(msg);
                            onNotice?.(msg);
                        }}
                        style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "6px 10px", borderRadius: 10, fontSize: 12, border: "1px solid rgba(0,0,0,0.14)", background: "#fff", cursor: "pointer" }}
                    >
                        <CheckCircle2 size={13} /> {busy === "health" ? "检测中..." : "测试连通"}
                    </button>
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={async () => {
                            if (hasUnsavedDraft) commitDraftConnection();
                            setBusy("sync_rules");
                            const res = await syncStateToCloud({ includeApiKey: false, manual: true });
                            setBusy(null);
                            const msg = res.ok ? `已同步 ${res.charCount} 个角色与后台规则（不含 API Key）${res.warning || ""}` : `同步失败：${res.error}`;
                            setStatusNote(msg);
                            onNotice?.(msg);
                        }}
                        style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "6px 10px", borderRadius: 10, fontSize: 12, border: "1px solid rgba(0,0,0,0.14)", background: "#fff", cursor: "pointer" }}
                    >
                        <UploadCloud size={13} /> {busy === "sync_rules" ? "同步中..." : "同步角色与后台规则"}
                    </button>
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={async () => {
                            if (hasUnsavedDraft) commitDraftConnection();
                            setBusy("sync_key");
                            const res = await syncStateToCloud({ includeApiKey: true, manual: true });
                            setBusy(null);
                            const msg = res.ok ? `已同步模型配置（含 API Key）与 ${res.charCount} 个角色规则到盒子。${res.warning || ""}` : `同步失败：${res.error}`;
                            setStatusNote(msg);
                            onNotice?.(msg);
                        }}
                        style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "6px 10px", borderRadius: 10, fontSize: 12, border: "1px solid rgba(139,92,246,0.35)", background: "rgba(139,92,246,0.06)", cursor: "pointer" }}
                    >
                        <KeyRound size={13} /> {busy === "sync_key" ? "同步中..." : "同步模型配置（含 API Key）"}
                    </button>
                    <button
                        type="button"
                        className="btn-primary"
                        disabled={busy !== null}
                        onClick={async () => {
                            setBusy("tick");
                            const res = await triggerCloudTickOnce();
                            setBusy(null);
                            if (!res.ok) {
                                const msg = `巡检失败：${res.error}`;
                                setStatusNote(msg);
                                onNotice?.(msg);
                                return;
                            }
                            const summary = (res.results ?? [])
                                .map(r => r.status === "sent" ? `${r.characterName} 发来 ${r.messages?.length ?? 0} 条消息` : r.status === "skipped" ? `${r.characterName} 决定暂不打扰` : `${r.characterName} 出错: ${r.error}`)
                                .join("；");
                            const msg = summary || "巡检完成（请先在「角色/群聊后台活动」里添加角色）";
                            setStatusNote(msg);
                            onNotice?.(msg);
                        }}
                        style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "6px 12px", borderRadius: 10, fontSize: 12 }}
                    >
                        <Play size={13} /> {busy === "tick" ? "巡检中..." : "立即模拟巡检一次"}
                    </button>
                </div>

                {statusNote && (
                    <div style={{ fontSize: 12, color: "var(--text-secondary)", padding: "6px 8px", borderRadius: 8, background: "rgba(0,0,0,0.04)" }}>
                        {statusNote}
                    </div>
                )}
            </div>
        </div>
    );
}
