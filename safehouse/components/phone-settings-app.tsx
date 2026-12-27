"use client";

import { SettingsPromptViewer } from "./debug-prompt-gate";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  createContext,
  type ReactNode,
} from "react";
import {
  Activity,
  Bell,
  CloudUpload,
  Cpu,
  Eye,
  HardDrive,
  Image,
  Info,
  Layers,
  LayoutGrid,
  Link2,
  Mic,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  UserCircle,
} from "lucide-react";
import { ApiSettings } from "./settings/api-settings";
import { VoiceSettings } from "./settings/voice-settings";
import { ImageGenerationSettings } from "./settings/image-generation-settings";
import { ImageHostingSettings } from "./settings/image-hosting-settings";
import { DataManagement } from "./settings/data-management";
import { UserIdentitySettings } from "./settings/user-identity";
import { AboutDeclaration } from "./settings/about-declaration";
import { BindingManager } from "./settings/binding-manager";
import { VisionApiSettings } from "./settings/vision-api-settings";
import { AutoRetrySettings } from "./settings/auto-retry-settings";
import { BackgroundActivitySettings } from "./settings/background-activity-settings";
import { NotificationCloudSettings } from "./settings/notification-cloud-settings";
import { ApiLogViewer } from "./settings/api-log-viewer";
import { PageShell } from "./ui/page-shell";
import {
  SoftIosCard,
  SoftIosFloatingBack,
  SoftIosLargeHeader,
  SoftIosRow,
  SoftIosSearchBar,
  SoftIosSwitch,
  type PastelTone,
} from "./ui/soft-ios-settings";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { DOCK_DEFAULT } from "@/lib/desktop-config";
import {
  createDefaultDesktopIconLayout,
  writeDesktopFolders,
  writeDesktopIconLayout,
  writeDockLayout,
} from "@/lib/desktop-layout-storage";

export const SettingsContext = createContext<{
  setSubpageTitle: (title: string | null) => void;
  setOverrideBack: (action: (() => void) | null) => void;
  setSubpageRightAction: (page: string, action: ReactNode | null) => void;
}>({
  setSubpageTitle: () => {},
  setOverrideBack: () => {},
  setSubpageRightAction: () => {},
});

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

const SETTINGS_MENU: ReadonlyArray<{
  id: Exclude<SubPage, "main">;
  icon: typeof HardDrive;
  label: string;
  keywords: string;
  tone: PastelTone;
}> = [
  { id: "api", icon: HardDrive, label: "API 预设", keywords: "主 API 多站点 预设 密钥", tone: "sky" },
  { id: "binding", icon: Link2, label: "API 绑定", keywords: "主 API 向量记忆 翻译 MCP 分配", tone: "indigo" },
  { id: "vision", icon: Eye, label: "识图 API", keywords: "表情包 发图 视觉 识别", tone: "lavender" },
  { id: "voice", icon: Mic, label: "语音 API", keywords: "ElevenLabs v3 v4 Minimax OpenAI 语音", tone: "pink" },
  { id: "imageGeneration", icon: Image, label: "图像生成 API", keywords: "生图 模型 参考图 提示词", tone: "coral" },
  { id: "autoRetry", icon: RefreshCw, label: "自动重试", keywords: "失败 重试 副 API", tone: "lime" },
  { id: "bgActivity", icon: Activity, label: "角色 / 群聊后台活动", keywords: "定时 主动发消息 真人模式 勿扰", tone: "purple" },
  { id: "notifyCloud", icon: Bell, label: "通知、云端中继与同步", keywords: "弹窗 通知 H618 抱脸 跨设备 云端", tone: "blue" },
  { id: "data", icon: Layers, label: "备份导入与导出", keywords: "本地 存档 备份 恢复 清理", tone: "mint" },
  { id: "imageHosting", icon: CloudUpload, label: "图床（图片搬到云端）", keywords: "Supabase ImgBB 图床 搬运", tone: "sky" },
  { id: "identity", icon: UserCircle, label: "用户身份", keywords: "个人信息 称呼 头像", tone: "rose" },
  { id: "apiLogs", icon: Terminal, label: "API 调用日志", keywords: "日志 明细 统计 报错", tone: "teal" },
  { id: "diagnostics", icon: Cpu, label: "内存诊断", keywords: "运行内存 存储占用 诊断", tone: "indigo" },
  { id: "about", icon: Info, label: "关于与更新日志", keywords: "版本号 更新记录 开源协议", tone: "slate" },
];

const SETTINGS_GROUPS: Array<{ title: string; ids: readonly Exclude<SubPage, "main">[] }> = [
  { title: "API", ids: ["api", "binding", "vision", "voice", "imageGeneration", "autoRetry"] },
  { title: "后台与通知", ids: ["bgActivity", "notifyCloud"] },
  { title: "备份与存储", ids: ["data", "imageHosting", "identity"] },
  { title: "其他", ids: ["apiLogs", "diagnostics", "about"] },
];

export function PhoneSettingsApp({ onClose, onNotice }: SettingsPageProps) {
  const [currentPage, setCurrentPage] = useState<SubPage>("main");
  const [searchQuery, setSearchQuery] = useState("");
  const [subpageTitle, setSubpageTitle] = useState<string | null>(null);
  const [subpageRightActions, setSubpageRightActions] = useState<Record<string, ReactNode>>({});
  const [overrideBack, setOverrideBack] = useState<(() => void) | null>(null);
  const [viewPrompts, setViewPrompts] = useState(false);
  const [promptViewerEnabled, setPromptViewerEnabled] = useState(false);
  const [quickActionEnabled, setQuickActionEnabled] = useState(false);
  const pageBodyRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const edgeSwipeRef = useRef<{ x: number; y: number; edge: "left" | "right" } | null>(null);

  const defaultTitle =
    currentPage === "main"
      ? "设置"
      : currentPage === "api" || currentPage === "voice" || currentPage === "imageGeneration" || currentPage === "identity"
        ? ""
        : SETTINGS_MENU.find((m) => m.id === currentPage)?.label || "设置";
  const title = subpageTitle || defaultTitle;

  const setSubpageRightAction = useCallback((page: string, action: ReactNode | null) => {
    setSubpageRightActions((prev) => {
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

  const handlePromptViewerChange = useCallback(
    (next: boolean) => {
      setPromptViewerEnabled(next);
      saveChatAppSettings({ ...loadChatAppSettings(), promptViewerEnabled: next });
      onNotice(next ? "已开启提示词查看器" : "已关闭提示词查看器");
    },
    [onNotice],
  );

  const handleQuickActionChange = useCallback(
    (next: boolean) => {
      setQuickActionEnabled(next);
      saveChatAppSettings({ ...loadChatAppSettings(), quickActionEnabled: next });
      onNotice(next ? "已开启悬浮控制台" : "已关闭悬浮控制台");
    },
    [onNotice],
  );

  const handleResetDesktopLayout = useCallback(() => {
    writeDesktopFolders({});
    writeDesktopIconLayout(createDefaultDesktopIconLayout());
    writeDockLayout([...DOCK_DEFAULT]);
    onNotice("已恢复 Safehouse 默认桌面排版，正在刷新桌面...");
    setTimeout(() => window.location.reload(), 400);
  }, [onNotice]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    return SETTINGS_GROUPS.map((group) => {
      const items = group.ids
        .map((id) => SETTINGS_MENU.find((m) => m.id === id)!)
        .filter((item) => {
          if (!normalizedQuery) return true;
          return (
            item.label.toLowerCase().includes(normalizedQuery) ||
            item.keywords.toLowerCase().includes(normalizedQuery) ||
            group.title.toLowerCase().includes(normalizedQuery)
          );
        });
      return { ...group, items };
    }).filter((g) => g.items.length > 0);
  }, [normalizedQuery]);

  const showInterfaceGroup =
    !normalizedQuery ||
    ["界面", "悬浮控制台", "提示词", "提示词查看器", "预览", "桌面排版", "重置桌面"].some((k) =>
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
        return <div style={{ padding: 20, opacity: 0.7 }}>旧版记忆诊断已移除，请前往「黑匣子」记忆宫殿。</div>;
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
      if (SETTINGS_MENU.some((m) => m.id === pending)) {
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
      if (mode && SETTINGS_MENU.some((m) => m.id === mode)) {
        setCurrentPage(mode as SubPage);
      }
    };
    window.addEventListener("mascot-navigate-mode", onMode);
    return () => window.removeEventListener("mascot-navigate-mode", onMode);
  }, []);

  useEffect(() => {
    const onNav = (e: Event) => {
      const { page } = (e as CustomEvent).detail ?? {};
      if (page && SETTINGS_MENU.some((m) => m.id === page)) setCurrentPage(page as SubPage);
    };
    window.addEventListener("settings-navigate", onNav);
    return () => window.removeEventListener("settings-navigate", onNav);
  }, []);

  const onEdgeStart = (clientX: number, clientY: number) => {
    const rect = shellRef.current?.getBoundingClientRect();
    if (!rect) return;
    const relX = clientX - rect.left;
    if (relX <= 28) edgeSwipeRef.current = { x: clientX, y: clientY, edge: "left" };
    else if (rect.width - relX <= 28) edgeSwipeRef.current = { x: clientX, y: clientY, edge: "right" };
    else edgeSwipeRef.current = null;
  };

  const onEdgeEnd = (clientX: number, clientY: number) => {
    const start = edgeSwipeRef.current;
    edgeSwipeRef.current = null;
    if (!start) return;
    const dx = clientX - start.x;
    const dy = Math.abs(clientY - start.y);
    if (Math.abs(dx) < 60 || Math.abs(dx) < dy * 1.4) return;
    if ((start.edge === "left" && dx > 60) || (start.edge === "right" && dx < -60)) {
      handleBack();
    }
  };

  return (
    <SettingsContext.Provider value={{ setSubpageTitle, setOverrideBack, setSubpageRightAction }}>
      {currentPage === "main" ? (
        <div
          ref={shellRef}
          onTouchStart={(e) => {
            const t = e.touches[0];
            if (t) onEdgeStart(t.clientX, t.clientY);
          }}
          onTouchEnd={(e) => {
            const t = e.changedTouches[0];
            if (t) onEdgeEnd(t.clientX, t.clientY);
          }}
          onPointerDown={(e) => {
            if (e.pointerType === "mouse") onEdgeStart(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            if (e.pointerType === "mouse") onEdgeEnd(e.clientX, e.clientY);
          }}
          className="soft-ios-page"
          style={{
            position: "relative",
            display: "flex",
            flexDirection: "column",
            height: "100%",
            width: "100%",
            color: "#1d1d1f",
          }}
        >
          <SoftIosFloatingBack onBack={onClose} />
          <div
            ref={pageBodyRef}
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "0 14px calc(36px + env(safe-area-inset-bottom, 0px))",
            }}
          >
            <div className="page-header-safe-area" />
            <SoftIosLargeHeader title="设置" />
            <SoftIosSearchBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="搜索设置项"
            />

            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {filteredGroups.map((group, groupIdx) => (
                <div key={group.title} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <SoftIosCard title={group.title}>
                    {group.items.map((item, idx) => {
                      const Icon = item.icon;
                      return (
                        <SoftIosRow
                          key={item.id}
                          first={idx === 0}
                          tone={item.tone}
                          icon={<Icon size={15} strokeWidth={1.9} />}
                          label={item.label}
                          showChevron
                          onClick={() => setCurrentPage(item.id)}
                        />
                      );
                    })}
                  </SoftIosCard>

                  {groupIdx === 1 && showInterfaceGroup ? (
                    <SoftIosCard title="界面">
                      <SoftIosRow
                        first
                        tone="sky"
                        icon={<SlidersHorizontal size={15} strokeWidth={1.9} />}
                        label="悬浮控制台"
                        trailing={
                          <SoftIosSwitch
                            checked={quickActionEnabled}
                            onChange={handleQuickActionChange}
                          />
                        }
                      />
                      <SoftIosRow
                        tone="lavender"
                        icon={<Sparkles size={15} strokeWidth={1.9} />}
                        label="提示词预览与编辑"
                        showChevron
                        onClick={() => setViewPrompts(true)}
                      />
                      {viewPrompts && <SettingsPromptViewer close={() => setViewPrompts(false)} />}
                      <SoftIosRow
                        tone="lavender"
                        icon={<Sparkles size={15} strokeWidth={1.9} />}
                        label="悬浮提示词查看器"
                        trailing={
                          <SoftIosSwitch
                            checked={promptViewerEnabled}
                            onChange={handlePromptViewerChange}
                          />
                        }
                      />
                      <SoftIosRow
                        tone="blue"
                        icon={<LayoutGrid size={15} strokeWidth={1.9} />}
                        label="恢复默认桌面排版"
                        showChevron
                        onClick={handleResetDesktopLayout}
                      />
                    </SoftIosCard>
                  ) : null}
                </div>
              ))}

              {filteredGroups.length === 0 && !showInterfaceGroup ? (
                <p style={{ textAlign: "center", fontSize: 13, color: "#8e8e93", marginTop: 28 }}>
                  没有找到包含「{searchQuery}」的设置项
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <PageShell
          title={title}
          onBack={handleBack}
          rightAction={subpageRightActions[currentPage]}
          bodyRef={pageBodyRef}
        >
          <div
            className="block min-h-full shrink-0 p-4 box-border"
            style={{
              paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))",
              background: "#f7f7f9",
            }}
          >
            {renderSubPage()}
          </div>
        </PageShell>
      )}
    </SettingsContext.Provider>
  );
}
