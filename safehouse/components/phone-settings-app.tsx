"use client";

import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, createContext, type CSSProperties, type ReactNode } from "react";
import { Activity, Bell, ChevronRight, CloudUpload, Cpu, Eye, HardDrive, Image, Info, Layers, LayoutGrid, Link2, Mic, RefreshCw, Search, Terminal, UserCircle, X } from "lucide-react";
import { ApiSettings } from "./settings/api-settings";
import { VoiceSettings } from "./settings/voice-settings";
import { ImageGenerationSettings } from "./settings/image-generation-settings";
import { ImageHostingSettings } from "./settings/image-hosting-settings";
import { DataManagement } from "./settings/data-management";
import { UserIdentitySettings } from "./settings/user-identity";
import { AboutDeclaration } from "./settings/about-declaration";
import { BindingManager } from "./settings/binding-manager";
import { MemoryDiagnostics } from "./settings/memory-diagnostics";
import { VisionApiSettings } from "./settings/vision-api-settings";
import { AutoRetrySettings } from "./settings/auto-retry-settings";
import { BackgroundActivitySettings } from "./settings/background-activity-settings";
import { NotificationCloudSettings } from "./settings/notification-cloud-settings";
import { ApiLogViewer } from "./settings/api-log-viewer";
import { PageShell } from "./ui/page-shell";
import { GlassIcon } from "./ui/glass-icon";
import { Toggle } from "./ui/form";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";
import { DOCK_DEFAULT } from "@/lib/desktop-config";
import { createDefaultDesktopIconLayout, writeDesktopFolders, writeDesktopIconLayout, writeDockLayout } from "@/lib/desktop-layout-storage";

export const SettingsContext = createContext<{
    setSubpageTitle: (title: string | null) => void;
    setOverrideBack: (action: (() => void) | null) => void;
    setSubpageRightAction: (page: string, action: ReactNode | null) => void;
}>({ setSubpageTitle: () => { }, setOverrideBack: () => { }, setSubpageRightAction: () => { } });

type SettingsPageProps = {
    onClose: () => void;
    onNotice: (msg: string) => void;
};

type SubPage =
    | "main"
    | "api"
    | "binding"
    | "vision"
    | "voice"
    | "imageGeneration"
    | "autoRetry"
    | "bgActivity"
    | "notifyCloud"
    | "data"
    | "imageHosting"
    | "identity"
    | "apiLogs"
    | "diagnostics"
    | "about";

const SETTINGS_MENU = [
    { id: "api", icon: HardDrive, label: "API 预设", desc: "主 API 与多站点预设", iconColor: BINDING_ACCENTS.api },
    { id: "binding", icon: Link2, label: "API 绑定", desc: "主 API、向量记忆、翻译与各 App 分配", iconColor: BINDING_ACCENTS.identity },
    { id: "vision", icon: Eye, label: "识图 API", desc: "表情包与发图识别专属接口", iconColor: "#6366f1" },
    { id: "voice", icon: Mic, label: "语音 API", desc: "ElevenLabs (v3/v4) / Minimax / OpenAI", iconColor: BINDING_ACCENTS.voice },
    { id: "imageGeneration", icon: Image, label: "图像生成 API", desc: "生图模型、参考图与提示词", iconColor: CONTENT_APP_ACCENTS.moments },
    { id: "autoRetry", icon: RefreshCw, label: "自动重试", desc: "失败重试次数与自动切换副 API", iconColor: "#22c55e" },
    { id: "bgActivity", icon: Activity, label: "角色 / 群聊后台活动", desc: "定时主动发消息、真人模式与勿扰时间", iconColor: "#ec4899" },
    { id: "notifyCloud", icon: Bell, label: "通知、云端中继与跨设备同步", desc: "弹窗通知与 H618 / 抱脸同步接口", iconColor: "#8b5cf6" },
    { id: "data", icon: Layers, label: "备份导入与导出", desc: "本地存档备份、恢复与存储清理", iconColor: BINDING_ACCENTS.api },
    { id: "imageHosting", icon: CloudUpload, label: "图床（图片搬到云端）", desc: "Supabase Storage / ImgBB、一键搬运与搬回", iconColor: "#6366f1" },
    { id: "identity", icon: UserCircle, label: "用户身份", desc: "个人信息与称呼", iconColor: BINDING_ACCENTS.identity },
    { id: "apiLogs", icon: Terminal, label: "API 调用日志", desc: "查看最近 300 条调用明细与 24h 统计", iconColor: "#14b8a6" },
    { id: "diagnostics", icon: Cpu, label: "内存诊断", desc: "实时查看运行内存与本地存储占用", iconColor: "#0ea5e9" },
    { id: "about", icon: Info, label: "关于与更新日志", desc: "版本号、更新记录与开源协议", iconColor: BINDING_ACCENTS.memory },
] as const;

const SETTINGS_GROUPS: Array<{ title: string; ids: readonly (typeof SETTINGS_MENU[number]["id"])[] }> = [
    { title: "API", ids: ["api", "binding", "vision", "voice", "imageGeneration", "autoRetry"] },
    { title: "后台与通知", ids: ["bgActivity", "notifyCloud"] },
    { title: "备份与存储", ids: ["data", "imageHosting", "identity"] },
    { title: "其他", ids: ["apiLogs", "diagnostics", "about"] },
];

const frostedCardStyle: CSSProperties = {
    borderRadius: 18,
    background: "var(--surface-glass, rgba(255, 255, 255, 0.74))",
    backdropFilter: "blur(18px)",
    WebkitBackdropFilter: "blur(18px)",
    border: "1px solid var(--border-subtle, rgba(0, 0, 0, 0.06))",
    overflow: "hidden",
};

const groupTitleStyle: CSSProperties = {
    fontSize: 12,
    fontWeight: 600,
    color: "var(--text-secondary)",
    padding: "0 6px 6px",
    letterSpacing: "0.02em",
};

const rowButtonStyle: CSSProperties = {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "11px 14px",
    border: "none",
    background: "transparent",
    textAlign: "left",
    cursor: "pointer",
};

export function PhoneSettingsApp({ onClose, onNotice }: SettingsPageProps) {
    const [currentPage, setCurrentPage] = useState<SubPage>("main");
    const [searchQuery, setSearchQuery] = useState("");
    const [subpageTitle, setSubpageTitle] = useState<string | null>(null);
    const [subpageRightActions, setSubpageRightActions] = useState<Record<string, ReactNode>>({});
    const [overrideBack, setOverrideBack] = useState<(() => void) | null>(null);
    const [promptViewerEnabled, setPromptViewerEnabled] = useState(false);
    const [quickActionEnabled, setQuickActionEnabled] = useState(false);
    const pageBodyRef = useRef<HTMLDivElement | null>(null);

    const defaultTitle = currentPage === "main"
        ? "设置"
        : currentPage === "api" || currentPage === "voice" || currentPage === "imageGeneration" || currentPage === "identity"
            ? ""
            : SETTINGS_MENU.find(m => m.id === currentPage)?.label || "设置";
    const title = subpageTitle || defaultTitle;

    const setSubpageRightAction = useCallback((page: string, action: ReactNode | null) => {
        setSubpageRightActions(prev => {
            if (action === null) {
                const next = { ...prev };
                delete next[page];
                return next;
            }
            return { ...prev, [page]: action };
        });
    }, []);

    const handleBack = () => {
        if (overrideBack) {
            overrideBack();
        } else if (currentPage !== "main") {
            setCurrentPage("main");
            setSubpageTitle(null);
            setOverrideBack(null);
        } else {
            onClose();
        }
    };

    const handlePromptViewerChange = useCallback((next: boolean) => {
        setPromptViewerEnabled(next);
        saveChatAppSettings({ ...loadChatAppSettings(), promptViewerEnabled: next });
        onNotice(next ? "已开启提示词查看器" : "已关闭提示词查看器");
    }, [onNotice]);

    const handleQuickActionChange = useCallback((next: boolean) => {
        setQuickActionEnabled(next);
        saveChatAppSettings({ ...loadChatAppSettings(), quickActionEnabled: next });
        onNotice(next ? "已开启悬浮控制台" : "已关闭悬浮控制台");
    }, [onNotice]);

    const handleResetDesktopLayout = useCallback(() => {
        writeDesktopFolders({});
        writeDesktopIconLayout(createDefaultDesktopIconLayout());
        writeDockLayout([...DOCK_DEFAULT]);
        onNotice("已恢复 Safehouse 默认桌面排版，正在刷新桌面...");
        setTimeout(() => window.location.reload(), 400);
    }, [onNotice]);

    const normalizedQuery = searchQuery.trim().toLowerCase();

    const filteredGroups = useMemo(() => {
        return SETTINGS_GROUPS.map(group => {
            const items = group.ids
                .map(id => SETTINGS_MENU.find(m => m.id === id)!)
                .filter(item => {
                    if (!normalizedQuery) return true;
                    return (
                        item.label.toLowerCase().includes(normalizedQuery)
                        || item.desc.toLowerCase().includes(normalizedQuery)
                        || group.title.toLowerCase().includes(normalizedQuery)
                    );
                });
            return { ...group, items };
        }).filter(g => g.items.length > 0);
    }, [normalizedQuery]);

    const showInterfaceGroup = !normalizedQuery
        || ["界面", "悬浮控制台", "提示词查看器", "桌面排版", "重置桌面"].some(k =>
            k.toLowerCase().includes(normalizedQuery),
        );

    const renderSubPage = () => {
        switch (currentPage) {
            case "api":
                return <ApiSettings />;
            case "binding":
                return <BindingManager />;
            case "vision":
                return <VisionApiSettings onNotice={onNotice} />;
            case "voice":
                return <VoiceSettings />;
            case "imageGeneration":
                return <ImageGenerationSettings />;
            case "autoRetry":
                return <AutoRetrySettings onNotice={onNotice} />;
            case "bgActivity":
                return <BackgroundActivitySettings onNotice={onNotice} />;
            case "notifyCloud":
                return <NotificationCloudSettings onNotice={onNotice} />;
            case "data":
                return <DataManagement onNotice={onNotice} />;
            case "imageHosting":
                return <ImageHostingSettings onNotice={onNotice} />;
            case "identity":
                return <UserIdentitySettings />;
            case "apiLogs":
                return <ApiLogViewer onNotice={onNotice} />;
            case "diagnostics":
                return <MemoryDiagnostics />;
            case "about":
                return <AboutDeclaration />;
            default:
                return null;
        }
    };

    useLayoutEffect(() => {
        pageBodyRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }, [currentPage]);

    useEffect(() => {
        const pending = sessionStorage.getItem("mascot-settings-mode");
        if (pending) {
            sessionStorage.removeItem("mascot-settings-mode");
            if (SETTINGS_MENU.some(m => m.id === pending)) {
                setCurrentPage(pending as SubPage);
            }
        }
    }, []);

    useEffect(() => {
        const settings = loadChatAppSettings();
        setPromptViewerEnabled(settings.promptViewerEnabled === true);
        setQuickActionEnabled(settings.quickActionEnabled === true);
    }, []);

    useEffect(() => {
        const onMode = (e: Event) => {
            const { mode } = (e as CustomEvent).detail ?? {};
            if (mode && SETTINGS_MENU.some(m => m.id === mode)) {
                setCurrentPage(mode as SubPage);
            }
        };
        window.addEventListener("mascot-navigate-mode", onMode);
        return () => window.removeEventListener("mascot-navigate-mode", onMode);
    }, []);

    useEffect(() => {
        const onNav = (e: Event) => {
            const { page } = (e as CustomEvent).detail ?? {};
            if (page && SETTINGS_MENU.some(m => m.id === page)) setCurrentPage(page as SubPage);
        };
        window.addEventListener("settings-navigate", onNav);
        return () => window.removeEventListener("settings-navigate", onNav);
    }, []);

    return (
        <SettingsContext.Provider value={{ setSubpageTitle, setOverrideBack, setSubpageRightAction }}>
            <PageShell title={title} onBack={handleBack} rightAction={currentPage !== "main" ? subpageRightActions[currentPage] : undefined} bodyRef={pageBodyRef}>
                {currentPage === "main" && (
                    <div className="page-menu settings-main-menu" style={{ display: "flex", flexDirection: "column", gap: 16, paddingBottom: 36 }}>
                        {/* NJJ 风格顶部搜索框 */}
                        <div style={{ position: "relative" }}>
                            <Search
                                size={15}
                                style={{
                                    position: "absolute",
                                    left: 12,
                                    top: "50%",
                                    transform: "translateY(-50%)",
                                    color: "var(--text-secondary)",
                                    pointerEvents: "none",
                                }}
                            />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                placeholder="搜索设置项（如：识图、11labs、后台活动、日志、内存）"
                                style={{
                                    width: "100%",
                                    padding: "9px 32px 9px 34px",
                                    borderRadius: 14,
                                    border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
                                    background: "var(--surface-glass, rgba(255,255,255,0.68))",
                                    backdropFilter: "blur(14px)",
                                    WebkitBackdropFilter: "blur(14px)",
                                    fontSize: 13,
                                    color: "var(--text-primary)",
                                    outline: "none",
                                }}
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    aria-label="清空搜索"
                                    onClick={() => setSearchQuery("")}
                                    style={{
                                        position: "absolute",
                                        right: 8,
                                        top: "50%",
                                        transform: "translateY(-50%)",
                                        border: "none",
                                        background: "transparent",
                                        color: "var(--text-secondary)",
                                        cursor: "pointer",
                                        padding: 4,
                                    }}
                                >
                                    <X size={14} />
                                </button>
                            )}
                        </div>

                        {/* 分组毛玻璃卡片列表（严格对齐 NJJ 顺序） */}
                        {filteredGroups.map((group, groupIdx) => (
                            <div key={group.title} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                                <div>
                                    <div style={groupTitleStyle}>{group.title}</div>
                                    <div style={frostedCardStyle}>
                                        {group.items.map((item, idx) => {
                                            const Icon = item.icon;
                                            return (
                                                <button
                                                    key={item.id}
                                                    type="button"
                                                    onClick={() => setCurrentPage(item.id as SubPage)}
                                                    style={{
                                                        ...rowButtonStyle,
                                                        borderTop: idx > 0 ? "1px solid var(--border-subtle, rgba(0,0,0,0.06))" : "none",
                                                    }}
                                                >
                                                    <span
                                                        style={{
                                                            width: 30,
                                                            height: 30,
                                                            borderRadius: 9,
                                                            display: "inline-flex",
                                                            alignItems: "center",
                                                            justifyContent: "center",
                                                            background: item.iconColor || "#6366f1",
                                                            color: "#ffffff",
                                                            flexShrink: 0,
                                                        }}
                                                    >
                                                        <Icon size={16} />
                                                    </span>
                                                    <span style={{ flex: 1, minWidth: 0 }}>
                                                        <span style={{ display: "block", fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>
                                                            {item.label}
                                                        </span>
                                                        <span style={{ display: "block", fontSize: 11.5, color: "var(--text-secondary)", marginTop: 1 }}>
                                                            {item.desc}
                                                        </span>
                                                    </span>
                                                    <ChevronRight size={16} style={{ color: "var(--text-secondary)", opacity: 0.65, flexShrink: 0 }} />
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* 在「后台与通知」后插入「界面」分组 */}
                                {groupIdx === 1 && showInterfaceGroup && (
                                    <div>
                                        <div style={groupTitleStyle}>界面</div>
                                        <div style={frostedCardStyle}>
                                            <div style={{ ...rowButtonStyle, cursor: "default" }}>
                                                <span className="card-icon card-icon-glass" style={{ width: 30, height: 30 }}>
                                                    <GlassIcon name="quick-action" />
                                                </span>
                                                <span style={{ flex: 1 }}>
                                                    <span style={{ display: "block", fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>悬浮控制台</span>
                                                    <span style={{ display: "block", fontSize: 11.5, color: "var(--text-secondary)" }}>内置悬浮球，一键切 App 与切换 API / 世界书</span>
                                                </span>
                                                <Toggle checked={quickActionEnabled} onChange={handleQuickActionChange} className="settings-toggle-control" />
                                            </div>
                                            <div style={{ ...rowButtonStyle, cursor: "default", borderTop: "1px solid var(--border-subtle, rgba(0,0,0,0.06))" }}>
                                                <span className="card-icon card-icon-glass" style={{ width: 30, height: 30 }}>
                                                    <GlassIcon name="prompt-viewer" />
                                                </span>
                                                <span style={{ flex: 1 }}>
                                                    <span style={{ display: "block", fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>提示词查看器</span>
                                                    <span style={{ display: "block", fontSize: 11.5, color: "var(--text-secondary)" }}>开启悬浮按钮查看当前发送给模型的提示词</span>
                                                </span>
                                                <Toggle checked={promptViewerEnabled} onChange={handlePromptViewerChange} className="settings-toggle-control" />
                                            </div>
                                            <button
                                                type="button"
                                                onClick={handleResetDesktopLayout}
                                                style={{
                                                    ...rowButtonStyle,
                                                    borderTop: "1px solid var(--border-subtle, rgba(0,0,0,0.06))",
                                                }}
                                            >
                                                <span
                                                    style={{
                                                        width: 30,
                                                        height: 30,
                                                        borderRadius: 9,
                                                        display: "inline-flex",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                        background: "#0ea5e9",
                                                        color: "#ffffff",
                                                        flexShrink: 0,
                                                    }}
                                                >
                                                    <LayoutGrid size={16} />
                                                </span>
                                                <span style={{ flex: 1 }}>
                                                    <span style={{ display: "block", fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>恢复 Safehouse 默认桌面排版</span>
                                                    <span style={{ display: "block", fontSize: 11.5, color: "var(--text-secondary)" }}>一键应用 4 图标底部 Dock 与清爽桌面（不删数据）</span>
                                                </span>
                                                <ChevronRight size={16} style={{ color: "var(--text-secondary)", opacity: 0.65, flexShrink: 0 }} />
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        ))}

                        {filteredGroups.length === 0 && !showInterfaceGroup && (
                            <p className="text-center ts-14 mt-6 text-secondary">
                                没有找到包含「{searchQuery}」的设置项
                            </p>
                        )}
                    </div>
                )}

                {currentPage !== "main" && (
                    <div className="block min-h-full shrink-0 p-4 box-border" style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}>
                        {renderSubPage()}
                    </div>
                )}
            </PageShell>
        </SettingsContext.Provider>
    );
}
