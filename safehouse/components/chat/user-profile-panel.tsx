"use client";

import { useState, useEffect, useRef, type CSSProperties } from "react";
import {
    loadFollowUpConfig,
    saveFollowUpConfig,
    getDefaultFollowUpConfig,
    loadUserIdentities,
    resolveUserIdentity,
    saveUserIdentities,
    USER_IDENTITIES_UPDATED_EVENT,
    type FollowUpConfig,
} from "@/lib/settings-storage";
import { fileToUserAvatarDataUrl } from "@/lib/user-avatar-image";
import { loadChatAppSettings, loadChatContacts, saveChatAppSettings } from "@/lib/chat-storage";
import type { UserIdentity } from "@/components/settings/user-identity";
import { getApiLogs, clearApiLogs, type DebugInfo } from "@/lib/chat-engine";
import { PageShell } from "@/components/ui/page-shell";
import { Toggle } from "@/components/ui/form";
import { GlobalChatInfoSettings } from "./global-chat-info-settings";
import {
    Camera,
    ChevronRight,
    Clock,
    FileCode2,
    Heart,
    Keyboard,
    RotateCcw,
    Send,
    SlidersHorizontal,
    Trash2,
    User,
    type LucideIcon,
} from "lucide-react";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";

type UserProfilePanelProps = {
    onClose: () => void;
    className?: string;
};

const profileSettingsIconStyle = (color: string): CSSProperties => ({
    "--icon-color": color,
} as CSSProperties);

function ProfileSettingsIcon({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
    return (
        <span className="chat-info-icon" style={profileSettingsIconStyle(color)}>
            <Icon size={22} strokeWidth={1.75} />
        </span>
    );
}

function ProfileSettingsSliderItem({
    icon,
    color,
    label,
    desc,
    value,
    valueLabel,
    min,
    max,
    step,
    onChange,
}: {
    icon: LucideIcon;
    color: string;
    label: string;
    desc?: string;
    value: number;
    valueLabel: string;
    min: number;
    max: number;
    step: number;
    onChange: (value: number) => void;
}) {
    return (
        <div className="menu-item profile-slider-item">
            <div className="profile-slider-header">
                <ProfileSettingsIcon icon={icon} color={color} />
                <div className="menu-label-group">
                    <span className="menu-label">{label}</span>
                    {desc && <span className="menu-desc">{desc}</span>}
                </div>
                <span className="profile-slider-current">{valueLabel}</span>
            </div>
            <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={event => onChange(Number(event.target.value))}
                className="ui-slider profile-settings-slider"
            />
        </div>
    );
}

/* ══════════════════════════════════════════
   Main export
   ══════════════════════════════════════════ */
export function UserProfilePanel({ onClose, className }: UserProfilePanelProps) {
    const [showFollowUpEditor, setShowFollowUpEditor] = useState(false);
    const [showGlobalChatInfo, setShowGlobalChatInfo] = useState(false);
    const [showApiLog, setShowApiLog] = useState(false);
    const [identity, setIdentity] = useState<UserIdentity | null>(null);
    const profileAvatarInputRef = useRef<HTMLInputElement>(null);
    const [enterToSendEnabled, setEnterToSendEnabled] = useState(false);
    const [contactsCount, setContactsCount] = useState(0);

    useEffect(() => {
        setIdentity(resolveUserIdentity());
        const settings = loadChatAppSettings();
        setEnterToSendEnabled(settings.enterToSendEnabled === true);
        try {
            setContactsCount(loadChatContacts().length);
        } catch { /* ignore */ }
    }, []);

    useEffect(() => {
        const syncIdentity = () => setIdentity(resolveUserIdentity());
        window.addEventListener(USER_IDENTITIES_UPDATED_EVENT, syncIdentity);
        return () => window.removeEventListener(USER_IDENTITIES_UPDATED_EVENT, syncIdentity);
    }, []);

    const handleProfileAvatarChange = async (file?: File) => {
        if (!file) return;
        const currentIdentity = resolveUserIdentity();
        if (!currentIdentity) {
            window.alert("请先在设置的“用户信息”中创建用户身份");
            return;
        }
        try {
            const avatarUrl = await fileToUserAvatarDataUrl(file);
            const identities = loadUserIdentities();
            saveUserIdentities(identities.map(item => (
                item.id === currentIdentity.id ? { ...item, avatarUrl } : item
            )));
        } catch (error) {
            console.error("更新用户资料头像失败", error);
            window.alert("头像读取失败，请换一张图片后重试");
        }
    };

    const handleEnterToSendToggle = (enabled: boolean) => {
        setEnterToSendEnabled(enabled);
        saveChatAppSettings({ ...loadChatAppSettings(), enterToSendEnabled: enabled });
    };

    if (showFollowUpEditor) {
        return <FollowUpSettingsEditor onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowFollowUpEditor(false); }} />;
    }
    if (showGlobalChatInfo) {
        return <GlobalChatInfoSettings onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowGlobalChatInfo(false); }} />;
    }
    if (showApiLog) {
        return <ApiLogViewer onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowApiLog(false); }} />;
    }

    return (
        <>
            <style>{`
                .user-profile-page-root {
                    background: var(--c-page-body-bg) !important;
                }
                .user-profile-page-root::before {
                    content: "";
                    position: absolute;
                    top: 0;
                    left: 0;
                    right: 0;
                    height: 300px;
                    pointer-events: none;
                    background: linear-gradient(135deg, color-mix(in srgb, #246bfd 12%, transparent) 0%, color-mix(in srgb, var(--c-success) 8%, transparent) 100%);
                    mask-image: linear-gradient(to bottom, black 50%, transparent 100%);
                    -webkit-mask-image: linear-gradient(to bottom, black 50%, transparent 100%);
                    z-index: 0;
                }
                .user-profile-page-root .page-header {
                    background: transparent !important;
                    backdrop-filter: none !important;
                    -webkit-backdrop-filter: none !important;
                    border-bottom: none !important;
                    z-index: 30;
                }
                .user-profile-page-root > .page-body {
                    position: absolute;
                    top: calc(var(--page-header-safe-top, 48px) + var(--page-header-content-height, 54px));
                    left: 0;
                    right: 0;
                    bottom: 0;
                    padding-top: 0 !important;
                    background: transparent !important;
                }
                .user-profile-page-root .page-title {
                    display: none;
                }
            `}</style>
            <PageShell title="" onBack={onClose} className={`user-profile-page-root ${className || ""}`}>
                <div className="relative z-[1] w-full max-w-2xl mx-auto flex flex-col pb-8">
                    {/* User Info & Stats Block */}
                    <div className="flex items-center gap-5 px-6 pt-2 pb-4">
                        <div className="relative shrink-0">
                            <button
                                type="button"
                                className="w-[84px] h-[84px] rounded-full overflow-hidden bg-[var(--c-card)] border-2 border-white/50 shadow-sm flex items-center justify-center relative active:scale-[0.97] transition-transform"
                                style={{ boxShadow: "0 4px 20px rgba(0,0,0,0.06)" }}
                                onClick={() => profileAvatarInputRef.current?.click()}
                                aria-label="更换用户资料头像"
                                title="点击更换用户资料头像"
                            >
                                {identity?.avatarUrl ? (
                                    <img src={identity.avatarUrl} alt="User Avatar" className="w-full h-full object-cover" />
                                ) : (
                                    <User size={38} color="var(--c-icon)" />
                                )}
                                <span className="absolute right-0 bottom-0 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center border-2 border-white/80">
                                    <Camera size={12} />
                                </span>
                            </button>
                            <input
                                ref={profileAvatarInputRef}
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={event => {
                                    const file = event.target.files?.[0];
                                    event.target.value = "";
                                    void handleProfileAvatarChange(file);
                                }}
                            />
                        </div>

                        <div className="flex flex-col flex-1 justify-center gap-2">
                            <div className="flex items-center justify-between w-full mb-0.5">
                                <div className="ts-22 font-bold text-[var(--c-text-title)] leading-none truncate">{identity?.name || "未设置身份"}</div>
                                <div className="flex items-center gap-1.5 ts-11 font-medium bg-black/5 dark:bg-white/10 px-2 py-0.5 rounded-full shrink-0 text-[var(--c-text)] opacity-80">
                                    <span className="w-1.5 h-1.5 rounded-full bg-blue-400 inline-block" />
                                    手机在线
                                </div>
                            </div>
                            <div className="flex items-center justify-between w-full ts-12 text-[var(--c-text-title)] font-medium mt-0.5">
                                <span className="opacity-80">Chatting <span className="font-bold opacity-100">{contactsCount}</span></span>
                            </div>
                        </div>
                    </div>

                    {/* 聊天专属规则 */}
                    <div className="mx-4 mb-4 bg-[var(--c-card)] rounded-2xl px-4 py-1 flex flex-col"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <button className="flex items-center gap-3 py-3.5 w-full" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowFollowUpEditor(true); }}>
                            <Send size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">追发规则与延迟控制</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">设定角色的主动回复频率与时间间隔</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                        <button className="flex items-center gap-3 py-3.5 w-full border-t border-[color-mix(in_srgb,var(--c-card-border)_20%,transparent)]" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowGlobalChatInfo(true); }}>
                            <SlidersHorizontal size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">全局聊天信息</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">私聊默认头像、状态栏、背景、CSS 与最近图片</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                    </div>

                    {/* 输入交互 */}
                    <div className="mx-4 mb-4 bg-[var(--c-card)] rounded-2xl px-4 py-1 flex flex-col"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <div className="flex items-center gap-3 py-3 w-full">
                            <Keyboard size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">回车发送</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">开启后 Enter 发送，Shift+Enter 换行</span>
                            </div>
                            <Toggle checked={enterToSendEnabled} onChange={handleEnterToSendToggle} />
                        </div>
                    </div>

                    {/* 调试日志 */}
                    <div className="mx-4 bg-[var(--c-card)] rounded-2xl px-4 py-1 flex flex-col"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <button className="flex items-center gap-3 py-3.5 w-full" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowApiLog(true); }}>
                            <FileCode2 size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">底层调用大模型日志</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">查看网络通信中大模型的原始数据流</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                    </div>
                </div>
            </PageShell>
        </>
    );
}

/* ══════════════════════════════════════════
   Follow-Up Settings Editor (sub-page)
   ══════════════════════════════════════════ */
function FollowUpSettingsEditor({ onBack }: { onBack: () => void }) {
    const defaults = getDefaultFollowUpConfig();
    const [config, setConfig] = useState<FollowUpConfig>(defaults);

    useEffect(() => {
        setConfig(loadFollowUpConfig());
    }, []);

    const updateConfig = (patch: Partial<FollowUpConfig>) => {
        const next = { ...config, ...patch };
        setConfig(next);
        saveFollowUpConfig(next);
    };

    const handleResetDefaults = () => {
        setConfig(defaults);
        saveFollowUpConfig(defaults);
    };

    return (
        <PageShell title="追发设置" onBack={onBack} className="absolute inset-0 z-[100]">
            <div className="page-menu profile-settings-menu">
                <p className="menu-group-desc mx-2">
                    延迟计算：焦虑值={config.anxietyThreshold} → {config.anxietyMaxDelay}秒，焦虑值=100 → {config.anxietyMinDelay}秒，中间线性插值。焦虑值&lt;{config.anxietyThreshold}时不追发。
                </p>
                <div className="menu-group">
                    <div className="menu-item">
                        <ProfileSettingsIcon icon={SlidersHorizontal} color={BINDING_ACCENTS.preset} />
                        <div className="menu-label-group">
                            <span className="menu-label">状态值字段名</span>
                            <span className="menu-desc">用于读取角色状态中的焦虑值</span>
                        </div>
                        <div className="menu-right">
                            <input
                                value={config.anxietyFieldName}
                                onChange={e => updateConfig({ anxietyFieldName: e.target.value })}
                                className="w-[100px] text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                            />
                        </div>
                    </div>
                    <ProfileSettingsSliderItem
                        icon={Heart}
                        color={CONTENT_APP_ACCENTS.moments}
                        label="焦虑阈值"
                        desc={`低于 ${config.anxietyThreshold} 时不触发追发`}
                        value={config.anxietyThreshold}
                        valueLabel={`${config.anxietyThreshold}%`}
                        min={0}
                        max={100}
                        step={5}
                        onChange={v => updateConfig({ anxietyThreshold: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={CONTENT_APP_ACCENTS.calendar}
                        label="最短等待"
                        desc="焦虑=100时使用"
                        value={config.anxietyMinDelay}
                        valueLabel={`${config.anxietyMinDelay}秒`}
                        min={5}
                        max={300}
                        step={5}
                        onChange={v => updateConfig({ anxietyMinDelay: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={BINDING_ACCENTS.voice}
                        label="最长等待"
                        desc="焦虑=阈值时使用"
                        value={config.anxietyMaxDelay}
                        valueLabel={`${config.anxietyMaxDelay}秒`}
                        min={15}
                        max={600}
                        step={15}
                        onChange={v => updateConfig({ anxietyMaxDelay: v })}
                    />
                </div>

                <div className="menu-group">
                    <button className="menu-item" onClick={handleResetDefaults}>
                        <ProfileSettingsIcon icon={RotateCcw} color={BINDING_ACCENTS.regex} />
                        <div className="menu-label-group"><span className="menu-label menu-label-danger">恢复默认</span></div>
                    </button>
                </div>
            </div>
        </PageShell>
    );
}

/* ══════════════════════════════════════════
   API Log Viewer (sub-page)
   ══════════════════════════════════════════ */
function ApiLogViewer({ onBack }: { onBack: () => void }) {
    const [logs, setLogs] = useState<DebugInfo[]>([]);
    const [expandedId, setExpandedId] = useState<string | null>(null);

    useEffect(() => {
        setLogs([...getApiLogs()].reverse());
    }, []);

    const handleClear = () => {
        clearApiLogs();
        setLogs([]);
    };

    const formatTime = (ts: string) => {
        const d = new Date(ts);
        return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
    };

    return (
        <PageShell title="后台记录" onBack={onBack} className="absolute inset-0 z-[100]">
            <div className="page-menu">
                {logs.length === 0 ? (
                    <div className="ui-empty">
                        <span className="menu-desc">还没有 API 调用记录</span>
                    </div>
                ) : (
                    <>
                        <div className="flex flex-col gap-3">
                            {logs.map(log => {
                                const isOpen = expandedId === log.id;
                                return (
                                    <div key={log.id} className="menu-group">
                                        <button
                                            onClick={() => setExpandedId(isOpen ? null : log.id)}
                                            className="menu-item"
                                        >
                                            <div className="menu-label-group">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <span className="menu-label font-semibold">{formatTime(log.timestamp)}</span>
                                                    <span className="menu-desc">{log.messages.length} 条消息</span>
                                                </div>
                                                <div className="menu-desc mt-1 flex gap-3 flex-wrap">
                                                    {log.model && <span>Model: {log.model}</span>}
                                                    {log.usage && (
                                                        <span>Tokens: {log.usage.prompt_tokens ?? "—"} / {log.usage.completion_tokens ?? "—"} / {log.usage.total_tokens ?? "—"}</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="menu-right">
                                                <ChevronRight
                                                    size={16}
                                                    className="ui-chevron-flip"
                                                    {...(isOpen ? { "data-open": "" } : {})}
                                                />
                                            </div>
                                        </button>

                                        {isOpen && (
                                            <div className="api-log-panel">
                                                <div className="font-bold px-1 pt-3 pb-2 text-[var(--c-warning)]">
                                                    Prompt ({log.messages.length} 条消息)
                                                </div>
                                                {log.messages.map((m, i) => (
                                                    <div key={i} className="api-log-entry" data-role={m.role}>
                                                        <div className="flex items-center gap-[6px] mb-1 flex-wrap">
                                                            <span className="font-bold text-[var(--log-role-color)]">
                                                                [{i}] {m.role}
                                                            </span>
                                                            {(m as any).marker && (
                                                                <span className="api-log-marker">
                                                                    {(m as any).marker}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="whitespace-pre-wrap break-all leading-[1.4]">
                                                            {m.content}
                                                        </div>
                                                    </div>
                                                ))}
                                                <div className="font-bold mt-3 mb-[6px] text-[var(--c-danger)]">
                                                    AI 原始回复
                                                </div>
                                                <div className="api-log-response whitespace-pre-wrap break-all leading-[1.4]">
                                                    {log.rawResponse}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        <div className="menu-group mt-4">
                            <button className="menu-item" onClick={handleClear}>
                                <div className="menu-icon"><Trash2 size={18} color="var(--c-icon)" /></div>
                                <div className="menu-label-group"><span className="menu-label menu-label-danger">清空记录</span></div>
                            </button>
                        </div>
                    </>
                )}
            </div>
        </PageShell>
    );
}
