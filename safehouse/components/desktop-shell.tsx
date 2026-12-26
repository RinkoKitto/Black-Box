"use client";

import { Component, lazy, memo, Suspense, useCallback, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ErrorInfo, type ReactNode } from "react";

import { updateStatusBarTone } from "@/lib/bg-tone";
import { bgTimerCleanup } from "@/lib/bg-timer";
import { PhonePlaceholderApp } from "@/components/phone-placeholder-app";
import type { ResourceSubPage } from "@/components/phone-resources-app";
import { useMusicControlsOptional } from "@/lib/music-context";
import { hydrateKvDb, kvGet, kvSet, kvRemove, kvKeysWithPrefix } from "@/lib/kv-db";
import { deleteDatabase } from "@/lib/data-management/idb";
import { hydrateSettingsDb } from "@/lib/settings-db";
import {
  closeApp as closeNavApp,
  ensureBuiltinAppsRegistered,
  getRegisteredApp,
  hydrateRegisteredApps,
  openApp as navigateToApp,
  subscribeNavigation,
  syncNavigationState,
  type AppNavigationParams,
} from "@/lib/core";
import {
    DOCK_DEFAULT,
    ICONS,
    PAGE_1_DEFAULT,
    PAGE_2_DEFAULT,
    createFolderIconId,
    isFolderIconId,
    type DesktopIconId,
    type IconId,
} from "@/lib/desktop-config";
import { IconGlyph } from "@/components/icon-glyph";
import {
  DEFAULT_LAYOUT,
  buildWidgetOccupancy,
  cloneDesktopLayout,
  computeIconPositions,
  displaceIconsForWidgets,
  ensureDesktopPage,
  findNearestFreeCell,
  getDesktopPageKeysForState,
  getGridGeometry,
  migratePageV1,
  normalizeLayout,
  placeIconOnAvailablePage,
  pointerToGridCell,
  sameWidgetOrder,
  sanitizeDesktopFolders,
  sanitizeWidgetsForLayout,
  trimEmptyTrailingPages,
  type DesktopLayout,
} from "@/lib/desktop-grid-layout";
import {
  shouldBypassDesktopItemPointerCapture,
  useAndroidCaretKeyboardLift,
} from "@/lib/hooks/use-android-caret-keyboard-lift";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { applyPerfMode } from "@/lib/perf-mode";
import { DesktopCustomizer } from "@/components/desktop-customizer";
import {
  collectThemeAssetIds,
  getThemeAssetMap,
  readThemeProfile,
  writeThemeProfile
} from "@/lib/theme-storage";
import { THEME_PACKAGE_INSTALLED_EVENT } from "@/lib/theme-package";
import {
  DEFAULT_THEME_PROFILE,
  DEFAULT_FONT_FAMILY,
  normalizeThemeProfile,
  resolveActiveIconSkins,
  type ThemeProfile
} from "@/lib/theme-types";
import { GRID_COLS, GRID_ROWS, WIDGET_SIZE_CELLS, WIDGET_CATALOG, type WidgetInstance, type WidgetType } from "@/lib/widget-types";
import { buildOccupancyGrid, canPlaceWidget, placeWidget, loadWidgets, saveWidgets, loadDIYTemplates } from "@/lib/widget-storage";
import {
    createDefaultDesktopIconLayout,
    getDesktopIconLayoutItems,
    getDesktopPageKey,
    getDesktopPageNumber,
    loadDockLayout,
    normalizeDock,
    writeDockLayout,
    loadDesktopFolders,
    writeDesktopFolders,
    DOCK_LAYOUT_STORAGE_KEY,
    DOCK_MAX,
    type DesktopFolderMap,
    type DesktopPageKey,
} from "@/lib/desktop-layout-storage";
import { WidgetRenderer } from "@/components/widgets/widget-renderer";
import { AdvancedWidgetCodeModal, WidgetQuickMenu } from "@/components/widgets/widget-quick-menu";
import type { DIYWidgetTemplate } from "@/lib/widget-types";
import { DebugPromptGate } from "@/components/debug-prompt-gate";
import { QuickActionFloat } from "@/components/quick-action-float";
import { CHAT_REQUEST_REPLY_EVENT, hydrateChatStorage, loadChatSessions, type ChatSession } from "@/lib/chat-storage";
import { ensureGlobalBindingDefaults } from "@/lib/settings-storage";
import { loadCharacters } from "@/lib/character-storage";
import { stopCloudRealtimeListener, syncCloudLifecycle } from "@/lib/cloud-sync";
import { CHAT_MESSAGE_NOTICE_EVENT, CHAT_OPEN_SESSION_EVENT, type ChatMessageNoticeDetail } from "@/lib/chat-notification-events";
import { installChatSoundListener, setMiniChatSoundSessionId } from "@/lib/chat-sound";
const DESKTOP_WIDGETS_CHANGED_EVENT = "desktop-widgets-changed";
import type { ChatSharePayload } from "@/lib/chat-share";
import { LayoutGrid } from "lucide-react";

// ── App 组件按需加载 ──
// 原来 20+ 个 App 全部静态打进主 bundle（6MB+），开机全量解析。
// lazy 后每个 App 独立 chunk，首次点开才下载解析；Suspense 边界在各挂载点局部包住。
const PhoneThemeApp = lazy(() => import("@/components/phone-theme-app").then(m => ({ default: m.PhoneThemeApp })));
const PhoneSettingsApp = lazy(() => import("@/components/phone-settings-app").then(m => ({ default: m.PhoneSettingsApp })));
const PhoneChatApp = lazy(() => import("@/components/chat/phone-chat-app").then(m => ({ default: m.PhoneChatApp })));
const MusicPlayer = lazy(() => import("@/components/music/music-player"));
const MusicFloat = lazy(() => import("@/components/music/music-float"));
const MiniAppWindow = lazy(() => import("@/components/ui/mini-app-window"));
const PhoneResourcesApp = lazy(() => import("@/components/phone-resources-app").then(m => ({ default: m.PhoneResourcesApp })));
const PhoneRulesApp = lazy(() => import("@/components/phone-rules-app").then(m => ({ default: m.PhoneRulesApp })));

ensureBuiltinAppsRegistered();

const EMOJI_FONTS = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla"';

const ICON_LAYOUT_STORAGE_KEY = "ai_phone_icon_layout_v2";
const ICON_LAYOUT_STORAGE_KEY_V1 = "ai_phone_icon_layout_v1";
// Sentinel "page" used by the drag engine to mean "the dock". getDesktopPageNumber
// returns 0 for it and getDesktopPageKeys filters it out, so page iteration never
// treats the dock as a real page.
const DOCK_PAGE_KEY = "dock" as const;
type DragPageKey = DesktopPageKey | typeof DOCK_PAGE_KEY;
const SWIPE_THRESHOLD_RATIO = 0.2;
const SWIPE_MIN_THRESHOLD = 60;

function parseColorAlpha(value: string): { hex: string; alpha: number } {
  const rgbaMatch = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)/);
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const alpha = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
    const hex = `#${[r, g, b].map(channel => channel.toString(16).padStart(2, "0")).join("")}`;
    return { hex, alpha: Math.max(0, Math.min(1, alpha)) };
  }

  if (value.startsWith("#")) {
    if (value.length === 9) {
      const alpha = parseInt(value.slice(7, 9), 16) / 255;
      return { hex: value.slice(0, 7), alpha: Math.max(0, Math.min(1, alpha)) };
    }
    if (value.length === 4) {
      return {
        hex: `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`,
        alpha: 1
      };
    }
    return { hex: value, alpha: 1 };
  }

  return { hex: "#000000", alpha: 1 };
}

function buildRgbaColor(hex: string, alpha: number): string {
  const safeAlpha = Math.max(0, Math.min(1, alpha));
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (safeAlpha >= 1) return hex;
  return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
}

function toCssPx(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  return /[a-z%]/i.test(value) ? value : `${value}px`;
}

const TEXT = {
  ariaDesktopIcons: "\u684C\u9762\u56FE\u6807",
  backDesktop: "\u8FD4\u56DE\u684C\u9762",
  placeholderTitle: "\u529F\u80FD\u5360\u4F4D",
  placeholderBody:
    "\u8BE5\u5165\u53E3\u5DF2\u5728\u4EFF\u771F\u624B\u673A\u5185\u9884\u7559\uff0C\u540E\u7EED\u5F00\u53D1\u65F6\u4F1A\u5728\u624B\u673A\u754C\u9762\u5185\u5B8C\u6210\u529F\u80FD\u3002"
};

type DesktopShellProps = {
  initialThemeProfile?: ThemeProfile | null;
  initialThemeAssets?: Record<string, string>;
};

// ── App 页加载兜底 ──
// App 组件全部走 React.lazy 分包；chunk 加载失败或渲染期崩溃若没有边界会整树白屏，
// 用户只能重启。这里收口为可重试/可退出的错误卡片。
class AppChunkBoundary extends Component<{ onClose?: () => void; children: ReactNode }, { error: string }> {
  state = { error: "" };

  static getDerivedStateFromError(error: unknown): { error: string } {
    return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.warn("[Desktop] app render failed:", error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 24, display: "flex", flexDirection: "column", gap: 12, alignItems: "center", justifyContent: "center", minHeight: "50%" }}>
        <span className="menu-label" style={{ fontWeight: 600 }}>页面加载失败</span>
        <span className="menu-desc" style={{ wordBreak: "break-all", opacity: 0.7, textAlign: "center" }}>{this.state.error}</span>
        <button className="ui-btn ui-btn-primary" onClick={() => this.setState({ error: "" })}>重试</button>
        {this.props.onClose && (
          <button className="ui-btn ui-btn-ghost" onClick={this.props.onClose}>返回桌面</button>
        )}
      </div>
    );
  }
}

function StatusClock() {
  const [label, setLabel] = useState("--:--");

  useEffect(() => {
    const update = () => {
      setLabel(
        new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })
      );
    };
    update();
    const timer = window.setInterval(update, 10000);
    return () => window.clearInterval(timer);
  }, []);

  return <span className="status-time">{label}</span>;
}

function collectCssOverrides(profile: ThemeProfile): Record<string, string> {
  const overrides: Record<string, string> = {};
  for (const [key, value] of Object.entries(profile.cssOverrides)) {
    if (!key.startsWith("--")) continue;
    const normalized = String(value ?? "").trim();
    if (!normalized) continue;
    overrides[key] = normalized;
  }
  return overrides;
}

function readInitialThemeProfile(): ThemeProfile {
  if (typeof window === "undefined") {
    return normalizeThemeProfile(DEFAULT_THEME_PROFILE);
  }
  return readThemeProfile();
}

type MusicOverlayController = {
  closeFullPlayer: () => void;
};

const MusicShellOverlays = memo(function MusicShellOverlays({
  activeApp,
  onControllerChange,
}: {
  activeApp: DesktopIconId | null;
  onControllerChange: (controller: MusicOverlayController | null) => void;
}) {
  const musicPlayer = useMusicControlsOptional();

  useEffect(() => {
    onControllerChange(musicPlayer ? { closeFullPlayer: musicPlayer.closeFullPlayer } : null);
  }, [musicPlayer?.closeFullPlayer, onControllerChange]);

  return (
    <>
      {musicPlayer?.showFullPlayer && musicPlayer.currentTrack && <Suspense fallback={null}><MusicPlayer /></Suspense>}
      {/* 没在放歌时 MusicFloat 只 return null，挂上去等于白下载一个 chunk */}
      {musicPlayer?.currentTrack ? (
        <Suspense fallback={null}><MusicFloat hidden={activeApp === "music" || musicPlayer?.showFullPlayer} /></Suspense>
      ) : null}
    </>
  );
});

export function DesktopShell({ initialThemeProfile, initialThemeAssets }: DesktopShellProps) {
  const musicOverlayControllerRef = useRef<MusicOverlayController | null>(null);
  const handleMusicOverlayControllerChange = useCallback((controller: MusicOverlayController | null) => {
    musicOverlayControllerRef.current = controller;
  }, []);
  useAndroidCaretKeyboardLift();
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [layout, setLayout] = useState<DesktopLayout>(DEFAULT_LAYOUT);
  // Dock is an ordered icon-id list (max DOCK_MAX), kept disjoint from `layout`.
  const [dock, setDock] = useState<DesktopIconId[]>(DOCK_DEFAULT);
  // 桌面文件夹：tile 在 layout 里占格子，这张表管名字和成员
  const [folders, setFolders] = useState<DesktopFolderMap>({});
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const openFolderIdRef = useRef<string | null>(null);
  const [folderPageIndex, setFolderPageIndex] = useState(0);
  // 拖拽悬停到某图标中心足够久 → 该图标高亮为“松手成组”目标
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null);
  const [desktopReady, setDesktopReady] = useState(false);
  const [glassPaintPass, setGlassPaintPass] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeApp, setActiveApp] = useState<DesktopIconId | null>(null);
  const [activeAppParams, setActiveAppParams] = useState<AppNavigationParams | undefined>(undefined);
  const activeAppRef = useRef<DesktopIconId | null>(null);
  const handleCloseActiveApp = useCallback(() => {
    void closeNavApp();
  }, []);
  useEffect(() => {
    syncCloudLifecycle();
    return () => {
      stopCloudRealtimeListener();
    };
  }, []);

  const [resourcesInitialPage, setResourcesInitialPage] = useState<ResourceSubPage>("main");
  const [widgets, setWidgets] = useState<WidgetInstance[]>([]);
  // 全局聊天提示音（新消息/发送消息）：监听消息落库事件，按各会话配置播放（角色专属优先于全局）
  useEffect(() => installChatSoundListener(), []);
  const [chatMessageNotice, setChatMessageNotice] = useState<{
    sessionId: string;
    title: string;
    body: string;
    avatar: string | null;
    isGroup?: boolean;
  } | null>(null);
  const chatMessageNoticeTimerRef = useRef<number | null>(null);
  // Swipe-up-to-dismiss state for the chat message notice banner.
  const [noticeDragY, setNoticeDragY] = useState(0);
  const noticeDragRef = useRef({ startY: 0, dy: 0, dragging: false, far: false });
  const [musicCustomCss, setMusicCustomCss] = useState(() =>
    typeof window !== "undefined" ? kvGet("music-custom-css") || "" : ""
  );
  const [savedTheme, setSavedTheme] = useState<ThemeProfile>(() => initialThemeProfile ?? readInitialThemeProfile());
  const [draftTheme, setDraftTheme] = useState<ThemeProfile>(() => initialThemeProfile ?? readInitialThemeProfile());
  useEffect(() => {
    activeAppRef.current = activeApp;
  }, [activeApp]);
  useEffect(() => {
    openFolderIdRef.current = openFolderId;
  }, [openFolderId]);
  // 流畅模式：原生壳内默认关全站 backdrop-filter，设置里可覆盖
  useEffect(() => {
    applyPerfMode();
  }, []);

  // Android 返回键：先关当前 App（自定义 App 走 closeCustomAppRunner 保留 returnTo 语义），
  // 再关文件夹，都关了才最小化到后台（不退出，保住聊天生成等本地状态）。
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let handle: { remove: () => Promise<void> } | null = null;
    void CapacitorApp.addListener("backButton", () => {
      const current = activeAppRef.current;
      if (current) {
        void closeNavApp();
        return;
      }
      if (openFolderIdRef.current) {
        setOpenFolderId(null);
        return;
      }
      void CapacitorApp.minimizeApp();
    }).then(h => { if (disposed) void h.remove(); else handle = h; });
    return () => { disposed = true; if (handle) void handle.remove(); };
  }, []);
  // Listen for theme CSS updates from 小卷
  useEffect(() => {
    const onThemeUpdate = () => {
      const fresh = readThemeProfile();
      setDraftTheme(prev => ({ ...prev, globalCustomCSS: fresh.globalCustomCSS }));
    };
    window.addEventListener("theme-css-updated", onThemeUpdate);

    // Listen for iframe communication (DIY Widgets)
    const onIframeMessage = (e: MessageEvent) => {
      if (e.data?.type === "OS_CMD") {
        if (e.data.action === "open_app" && typeof e.data.appId === "string") {
          void navigateToApp(e.data.appId as IconId, e.data.params && typeof e.data.params === "object" ? e.data.params : undefined);
        } else if (e.data.action === "show_notice" && typeof e.data.message === "string") {
          setNotice(e.data.message);
        }
      }
    };
    window.addEventListener("message", onIframeMessage);

    return () => {
      window.removeEventListener("theme-css-updated", onThemeUpdate);
      window.removeEventListener("message", onIframeMessage);
    };
  }, []);

  const [themeAssets, setThemeAssets] = useState<Record<string, string>>(() => initialThemeAssets ?? {});
  const [slotIconWidth, setSlotIconWidth] = useState<number | null>(null);
  const [slotIconHeight, setSlotIconHeight] = useState<number | null>(null);
  const [slotRowStep, setSlotRowStep] = useState<number | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const glassBusyTimerRef = useRef<number>(0);
  const iconGridRef = useRef<HTMLElement | null>(null);
  const swipeRef = useRef<{
    startX: number;
    startY: number;
    deltaX: number;
    locked: "x" | "y" | null;
    pointerId: number | null;
  }>({ startX: 0, startY: 0, deltaX: 0, locked: null, pointerId: null });
  const swipeLayerRef = useRef<HTMLDivElement | null>(null);

  // ── Edit mode (long-press drag) ──
  const [editMode, setEditMode] = useState(false);
  const [showWidgetPicker, setShowWidgetPicker] = useState(false);
  const [widgetContextTarget, setWidgetContextTarget] = useState<{
    widget: WidgetInstance;
    anchor: { x: number; y: number };
  } | null>(null);
  const [editingCodeWidget, setEditingCodeWidget] = useState<WidgetInstance | null>(null);
  const [diyRenderVersion, setDiyRenderVersion] = useState(0);
  const [achievementToast, setAchievementToast] = useState<{ title: string; desc: string; characterName: string } | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onAch = (e: Event) => {
      const detail = (e as CustomEvent<{ title?: string; desc?: string; characterName?: string }>).detail;
      if (!detail?.title) return;
      setAchievementToast({
        title: detail.title,
        desc: detail.desc || "",
        characterName: detail.characterName || "TA",
      });
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setAchievementToast(null), 4600);
    };
    window.addEventListener("safehouse-achievement-unlocked", onAch);
    return () => {
      window.removeEventListener("safehouse-achievement-unlocked", onAch);
      if (timer) clearTimeout(timer);
    };
  }, []);
  const [diyTemplates, setDiyTemplates] = useState<DIYWidgetTemplate[]>([]);

  useEffect(() => {
    if (showWidgetPicker) {
      setDiyTemplates(loadDIYTemplates());
    }
  }, [showWidgetPicker]);

  const mergedCatalog = useMemo(() => {
    const diyEntries = diyTemplates.map(t => ({
      type: t.id as WidgetType,
      name: t.name || "DIY组件",
      desc: t.mode === "image" ? "图片贴纸" : "自定义代码",
      size: t.size,
      track: "freestyle" as const
    }));
    return [...WIDGET_CATALOG, ...diyEntries];
  }, [diyTemplates]);

  const [widgetPickerTab, setWidgetPickerTab] = useState<"standard" | "freestyle">("standard");
  const [showDesktopCustomizer, setShowDesktopCustomizer] = useState(false);
  const pageKeys = useMemo(() => getDesktopPageKeysForState(layout, widgets), [layout, widgets]);
  const pageCount = pageKeys.length;
  const [dragItem, setDragItem] = useState<{
    type: "icon" | "widget";
    id: string;
    sourcePage: DragPageKey;
  } | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    page: DesktopPageKey;
    row: number; // 1-based
    col: number; // 1-based
  } | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const dockElRef = useRef<HTMLElement | null>(null);
  const gridRefs = useRef<Record<string, HTMLElement | null>>({ page1: null, page2: null });

  // ── FLIP：编辑/拖拽中，图标与组件"让位"时平滑滑动到新格（grid 行列本身不可过渡）──
  // 坐标取相对所在 icon-grid 的局部值，整页横滑平移不会误触发动画。
  const flipRectsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  useLayoutEffect(() => {
    const editing = editMode || dragItem !== null;
    if (!editing) {
      if (flipRectsRef.current.size) flipRectsRef.current = new Map();
      return;
    }
    const prev = flipRectsRef.current;
    const next = new Map<string, { x: number; y: number }>();
    const entries: Array<{ el: HTMLElement; key: string; x: number; y: number }> = [];
    for (const pageKey of pageKeys) {
      const grid = gridRefs.current[pageKey];
      if (!grid) continue;
      // 测量前清掉上一轮 FLIP 残留的 transform，避免量到动画中间值（同步无重绘，安全）
      const els = grid.querySelectorAll<HTMLElement>("[data-flip-id]");
      els.forEach((el) => {
        if (el.dataset.flipActive) {
          el.style.transition = "none";
          el.style.transform = "";
          delete el.dataset.flipActive;
          el.removeAttribute("data-flip-active");
        }
      });
      const gridRect = grid.getBoundingClientRect();
      els.forEach((el) => {
        const key = `${pageKey}|${el.dataset.flipId}`;
        const r = el.getBoundingClientRect();
        const x = r.left - gridRect.left;
        const y = r.top - gridRect.top;
        next.set(key, { x, y });
        entries.push({ el, key, x, y });
      });
    }
    const moved: HTMLElement[] = [];
    for (const item of entries) {
      const before = prev.get(item.key);
      if (!before) continue;
      const dx = before.x - item.x;
      const dy = before.y - item.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      if (item.el.classList.contains("dragging") || item.el.closest(".dragging")) continue;
      item.el.style.transition = "none";
      item.el.style.transform = `translate(${dx}px, ${dy}px)`;
      item.el.dataset.flipActive = "1";
      item.el.setAttribute("data-flip-active", "1");
      moved.push(item.el);
    }
    if (moved.length) {
      // 强制一次 reflow，让起始 transform 先生效
      void moved[0].offsetWidth;
      for (const el of moved) {
        el.style.transition = "transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)";
        el.style.transform = "";
      }
      window.setTimeout(() => {
        for (const el of moved) {
          el.style.transition = "";
          delete el.dataset.flipActive;
          el.removeAttribute("data-flip-active");
        }
      }, 240);
    }
    flipRectsRef.current = next;
  });
  const longPressRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    pointerId: number;
    startX: number;
    startY: number;
    itemType: "icon" | "widget";
    itemId: string;
    page: DragPageKey;
    element: HTMLElement;
  } | null>(null);
  const editDragRef = useRef<{
    active: boolean;
    pending: boolean;
    itemType: "icon" | "widget";
    itemId: string;
    sourcePage: DragPageKey;
    pointerId: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    edgeTimer: ReturnType<typeof setTimeout> | null;
    lastTargetKey: string;
    // Drop target (stored in ref so commitDrop always reads the latest value)
    targetPage: DragPageKey | null;
    targetRow: number; // 1-based
    targetCol: number; // 1-based
    // Insertion index within the dock when targetPage === DOCK_PAGE_KEY
    targetDockIndex: number;
    // For widgets: grab offset in grid cells (so pointer cell → widget top-left)
    grabCellRow: number;
    grabCellCol: number;
    element: HTMLElement;
    ghostW: number;
    ghostH: number;
    // Ghost lives INSIDE .phone-shell (so theme/glass CSS applies to the clone);
    // it is absolutely positioned, so viewport coords must subtract the shell origin.
    shellLeft: number;
    shellTop: number;
    initialLayout: DesktopLayout;
    initialWidgets: WidgetInstance[];
    initialDock: DesktopIconId[];
    // ── 文件夹 ──
    // 从打开的文件夹里拖出来时：记来源文件夹（取消时把成员放回去）
    sourceFolderId: string | null;
    initialFolders: DesktopFolderMap;
    // ── 碰撞裁决（iOS 手感）──
    // 悬浮图标矩形和目标图标矩形从分开变为相交的那一刻裁决一次：
    // 任一边重叠过半 = 合并，否则 = 换位；相交期间不改判，分开后重置。
    contactId: DesktopIconId | null;
    contactIntent: "merge" | "swap" | null;
    // 合并目标接触约 0.2s 后亮圈并"武装"；未武装时松手只弹回，防路过误进组
    mergeTimer: ReturnType<typeof setTimeout> | null;
    mergeArmed: boolean;
    mergeTargetIconId: DesktopIconId | null;
    mergeTargetPage: DesktopPageKey | null;
  } | null>(null);
  const editTapRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  // Refs to latest state for use in stable callbacks
  const currentPageIndexRef = useRef(currentPageIndex);
  currentPageIndexRef.current = currentPageIndex;
  const widgetsRef = useRef(widgets);
  widgetsRef.current = widgets;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const dockRef = useRef(dock);
  dockRef.current = dock;
  const foldersRef = useRef(folders);
  foldersRef.current = folders;

  const activeIconSkins = useMemo(() => resolveActiveIconSkins(draftTheme), [draftTheme]);
  const themeAssetKey = useMemo(() => collectThemeAssetIds(draftTheme).sort().join("|"), [draftTheme]);
  const wallpaperDataUrl = draftTheme.wallpaperAssetId ? themeAssets[draftTheme.wallpaperAssetId] ?? null : null;
  const fontDataUrl = draftTheme.fontAssetId ? themeAssets[draftTheme.fontAssetId] ?? null : null;
  const dockSkinUrl = draftTheme.dockSkinAssetId ? themeAssets[draftTheme.dockSkinAssetId] ?? null : null;
  const resolvedOutlineWidth = toCssPx(draftTheme.cssOverrides["--desktop-outline-width"], "1.5px");
  const outlineOpacity = Number(draftTheme.cssOverrides["--desktop-outline-opacity"] || "1");
  const { hex: outlineHex, alpha: borderBaseAlpha } = parseColorAlpha(draftTheme.globalBorderColor || "#000000");
  const resolvedOutlineColor = buildRgbaColor(
    outlineHex,
    borderBaseAlpha * Math.max(0, Math.min(1, Number.isFinite(outlineOpacity) ? outlineOpacity : 1))
  );
  const themeFontFamily = useMemo(() => {
    const fallback = draftTheme.fontFamily || DEFAULT_FONT_FAMILY;
    if (!fontDataUrl) {
      return fallback;
    }
    return `"AIVirtualPhoneUserFont", ${fallback}`;
  }, [draftTheme.fontFamily, fontDataUrl]);
  const cssOverrides = useMemo(
    () => collectCssOverrides(draftTheme),
    [draftTheme]
  );
  const iconEffect = cssOverrides["--desktop-icon-effect"] || "glass";
  const widgetEffect = cssOverrides["--desktop-widget-effect"] || "glass";
  // Without an uploaded font, legacy theme/custom CSS can provide the normal app font.
  // Once a font file is uploaded, that file becomes the authoritative global font.
  const resolvedFontFamily = useMemo(() => {
    if (fontDataUrl) return themeFontFamily;
    // Check if globalCustomCSS contains --app-font-family
    const cssText = draftTheme.globalCustomCSS || "";
    const match = cssText.match(/--app-font-family\s*:\s*([^;}]+)/);
    if (match) return match[1].trim();
    // Check cssOverrides
    if (cssOverrides["--app-font-family"]) return cssOverrides["--app-font-family"];
    // Fallback to theme setting
    return themeFontFamily;
  }, [draftTheme.globalCustomCSS, cssOverrides, fontDataUrl, themeFontFamily]);

  // Auto-load Google Font for custom font names
  useEffect(() => {
    const match = resolvedFontFamily.match(/^["']?([^"',]+)/);
    if (!match) return;
    const fontName = match[1].trim();
    const systemFonts = [
      "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Noto Serif SC", "Source Han Serif SC", "SF Pro Text", "Inter", "Segoe UI",
      "Microsoft YaHei", "STKaiti", "KaiTi", "Arial", "Helvetica", "AIVirtualPhoneUserFont",
      "Huiwen", "Bodoni Moda", "EB Garamond", "Long Cang", "Special Elite", "Cinzel", "Press Start 2P",
      "Game Hall Fredoka", "Game Hall Caveat", "Game Hall Zen Maru Gothic",
      "NoteWall Ximai", "NoteWall Xiaozhitiao", "NoteWall Huiwen"
    ];
    if (systemFonts.some(f => f.toLowerCase() === fontName.toLowerCase())) return;
    const linkId = "user-google-font";
    let link = document.getElementById(linkId) as HTMLLinkElement | null;
    const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName)}&display=swap`;
    if (link) {
      if (link.href === url) return;
      link.href = url;
    } else {
      link = document.createElement("link");
      link.id = linkId;
      link.rel = "stylesheet";
      link.href = url;
      document.head.appendChild(link);
    }
    return () => { document.getElementById(linkId)?.remove(); };
  }, [resolvedFontFamily]);

  // Build theme overrides as a CSS string (injected as <style> tag, NOT inline style)
  // This allows globalCustomCSS to override theme colors without !important
  const themeOverridesCSS = useMemo(() => {
    const { "--app-font-family": _removed, ...restOverrides } = cssOverrides;
    const vars: string[] = [`  --app-font-family: ${resolvedFontFamily}, ${EMOJI_FONTS};`];
    for (const [key, value] of Object.entries(restOverrides)) {
      if (key.startsWith("--") && value) vars.push(`  ${key}: ${value};`);
    }
    return `:root {\n${vars.join("\n")}\n}`;
  }, [cssOverrides, resolvedFontFamily]);
  const uploadedFontOverrideCSS = useMemo(() => {
    if (!fontDataUrl) return "";
    const family = `${themeFontFamily}, ${EMOJI_FONTS}`;
    return [
      `:root {`,
      `  --app-font-family: ${family};`,
      `}`,
      `html body,`,
      `html body *,`,
      `html body *::before,`,
      `html body *::after {`,
      `  font-family: ${family} !important;`,
      `}`
    ].join("\n");
  }, [fontDataUrl, themeFontFamily]);

  // Keep phoneThemeStyle for non-CSS-variable inline styles only (wallpaper, etc.)
  const phoneThemeStyle = useMemo<CSSProperties>(() => {
    return {} as CSSProperties;
  }, []);
  const wallpaperStyle = useMemo<CSSProperties>(() => {
    if (!wallpaperDataUrl) {
      return { backgroundColor: "#ffffff" };
    }
    const whiteMaskAlpha = Number((1 - draftTheme.wallpaperOpacity).toFixed(3));
    return {
      backgroundColor: "#ffffff",
      backgroundImage: `linear-gradient(rgba(255, 255, 255, ${whiteMaskAlpha}), rgba(255, 255, 255, ${whiteMaskAlpha})), url("${wallpaperDataUrl}")`,
      opacity: 1,
      filter: draftTheme.wallpaperBlur ? `blur(${draftTheme.wallpaperBlur}px)` : undefined,
      // blur 会向元素边界外采样、边界外无像素 → 边缘晕开变透。把壁纸层向四周外扩
      // 2×模糊半径，让晕开的边缘落到 .phone-shell 的 overflow:hidden 之外被裁掉，
      // 可视区内始终是实色（边缘不再模糊）。
      inset: draftTheme.wallpaperBlur ? `${-2 * draftTheme.wallpaperBlur}px` : undefined,
      backgroundSize: draftTheme.wallpaperScale !== 100 ? `${draftTheme.wallpaperScale}%` : "cover",
      backgroundPosition: `${draftTheme.wallpaperX}% ${draftTheme.wallpaperY}%`
    };
  }, [
    draftTheme.wallpaperBlur,
    draftTheme.wallpaperOpacity,
    draftTheme.wallpaperScale,
    draftTheme.wallpaperX,
    draftTheme.wallpaperY,
    wallpaperDataUrl
  ]);
  useEffect(() => {
    hydrateKvDb().then(() => {
      const stored = readThemeProfile();
      setSavedTheme(stored);
      setDraftTheme(stored);

      // Reload widgets + layout after hydration
      const hydratedWidgets = loadWidgets();
      setWidgets(hydratedWidgets);
      // Dock loads first so page normalization can keep the two disjoint.
      const hydratedDock = loadDockLayout();
      setDock(hydratedDock);
      const dockIds = new Set<DesktopIconId>(hydratedDock);
      const hydratedFolders = loadDesktopFolders();
      const rawV2 = kvGet(ICON_LAYOUT_STORAGE_KEY);
      if (rawV2) {
        try {
          const normalized = normalizeLayout(JSON.parse(rawV2), hydratedWidgets, dockIds, hydratedFolders);
          const sane = sanitizeDesktopFolders(hydratedFolders, normalized, hydratedDock, hydratedWidgets);
          setFolders(sane.folders);
          setLayout(sane.layout);
          if (sane.changed) {
            writeDesktopFolders(sane.folders);
            kvSet(ICON_LAYOUT_STORAGE_KEY, JSON.stringify(sane.layout));
          }
          setDesktopReady(true);
          return;
        } catch {}
      }
      const rawV1 = kvGet(ICON_LAYOUT_STORAGE_KEY_V1);
      if (rawV1) {
        try {
          const parsed = JSON.parse(rawV1) as Record<string, unknown>;
          const w1 = hydratedWidgets.filter(w => w.page === 1);
          const w2 = hydratedWidgets.filter(w => w.page === 2);
          setLayout({
            page1: migratePageV1(parsed.page1, PAGE_1_DEFAULT, w1).filter(ic => !dockIds.has(ic.id)),
            page2: migratePageV1(parsed.page2, PAGE_2_DEFAULT, w2).filter(ic => !dockIds.has(ic.id)),
          } as DesktopLayout);
          kvRemove(ICON_LAYOUT_STORAGE_KEY_V1);
          setDesktopReady(true);
          return;
        } catch {}
      }
      setLayout(createDefaultDesktopIconLayout(hydratedWidgets));
      setDesktopReady(true);
    });
  }, []);

  const handleThemeDesktopChangeRef = useRef<((next: { widgets: WidgetInstance[]; iconLayout: DesktopLayout; dock?: DesktopIconId[]; folders?: DesktopFolderMap }) => void) | null>(null);
  const applyThemeRef = useRef<((next: ThemeProfile) => Promise<void>) | null>(null);

  // 资源集市在 lib 里装完主题包后请桌面刷新。走的落地路径与外观页导入完全一致
  // （handleThemeDesktopChange + applyTheme），只是入口从 React 回调换成了事件。
  useEffect(() => {
    const onThemePackage = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | { themeProfile?: ThemeProfile; iconLayout?: DesktopLayout; widgets?: WidgetInstance[]; dock?: DesktopIconId[]; folders?: DesktopFolderMap }
        | undefined;
      if (!detail?.themeProfile || !detail.iconLayout || !detail.widgets) return;
      handleThemeDesktopChangeRef.current?.({ widgets: detail.widgets, iconLayout: detail.iconLayout, dock: detail.dock, folders: detail.folders });
      void applyThemeRef.current?.(detail.themeProfile);
    };
    window.addEventListener(THEME_PACKAGE_INSTALLED_EVENT, onThemePackage);
    return () => window.removeEventListener(THEME_PACKAGE_INSTALLED_EVENT, onThemePackage);
  }, []);

  // Listen for music custom CSS changes from music app
  useEffect(() => {
    const handler = (e: Event) => {
      setMusicCustomCss((e as CustomEvent).detail ?? "");
    };
    window.addEventListener("music-css-change", handler);
    return () => window.removeEventListener("music-css-change", handler);
  }, []);

  // Start background services after storage hydration so they don't read half-initialized state.
  useEffect(() => {
    let cancelled = false;
    let servicesStarted = false;
    let stops: Array<() => void> = [];

    void (async () => {
      try {
        await Promise.all([
          hydrateKvDb(),
          hydrateChatStorage(),
          hydrateSettingsDb(),
          hydrateRegisteredApps(),
        ]);
      } catch (err) {
        console.warn("[Desktop] storage hydration error:", err);
      }

      // Clear stale generating flags from previous browser session
      // (if the user closed the browser while AI was generating, the flag would be stuck forever)
      kvKeysWithPrefix("chat-generating:").forEach(k => kvRemove(k));

      // 全局绑定「所见即所得」归一化：API/预设/身份未设置或悬空时落位为实际兜底值，
      // 绑定界面显示的即实际生效的，消灭静默兜底
      ensureGlobalBindingDefaults();

      // One-time cleanup of the orphaned folder-backup handle DB. The removed
      // auto-backup feature opened (and thus created) AiPhoneBackupHandleDB on
      // every launch even though it never had a UI to select a folder.
      if (!kvGet("ai_phone_orphan_db_cleaned_v1")) {
        void deleteDatabase("AiPhoneBackupHandleDB");
        kvSet("ai_phone_orphan_db_cleaned_v1", "1");
      }

      if (cancelled) return;
      // 等一个空闲窗口再拉起后台引擎：它们连同依赖约 20 个 chunk，
      // 桌面刚出现就加载会和用户的第一次滑动/点按抢主线程。
      await new Promise<void>((resolve) => {
        type IdleWin = Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
        const idleWin = window as IdleWin;
        if (typeof idleWin.requestIdleCallback === "function") idleWin.requestIdleCallback(() => resolve(), { timeout: 2500 });
        else window.setTimeout(resolve, 1200);
      });
      if (cancelled) return;
      // 这三个引擎经 chat-engine / tool-executor 串起约 600KB 代码，
      // 首帧并不需要，等存储水合完成后再按需加载。
      try {
        const [followUp] = await Promise.all([
          import("@/lib/follow-up-service"),
        ]);
        if (cancelled) return;
        followUp.startFollowUpService();
        
        stops = [followUp.stopFollowUpService];
        servicesStarted = true;
      } catch (error) {
        console.warn("[Desktop] background services failed to start:", error);
      }
    })();

    return () => {
      cancelled = true;
      if (servicesStarted) {
        for (const stop of stops) stop();
      }
      bgTimerCleanup();
    };
  }, []);

  useEffect(() => {
    const ids = collectThemeAssetIds(draftTheme);
    if (ids.length === 0) {
      return;
    }

    let disposed = false;
    void getThemeAssetMap(ids).then((map) => {
      if (disposed) {
        return;
      }
      setThemeAssets((previous) => ({ ...previous, ...map }));
    });

    return () => {
      disposed = true;
    };
  }, [draftTheme, themeAssetKey]);

  useEffect(() => {
    const styleId = "ai-phone-theme-font-face";
    let node = document.getElementById(styleId) as HTMLStyleElement | null;

    if (!node) {
      node = document.createElement("style");
      node.id = styleId;
      document.head.append(node);
    }

    if (!fontDataUrl) {
      node.textContent = "";
      return;
    }

    node.textContent = `@font-face{font-family:"AIVirtualPhoneUserFont";src:url("${fontDataUrl}");font-display:swap;}`;
  }, [fontDataUrl]);

  // Inject theme color overrides as <style> tag (BEFORE globalCustomCSS so it can be overridden)
  useInsertionEffect(() => {
    const id = "ai-phone-theme-overrides";
    let node = document.getElementById(id) as HTMLStyleElement | null;
    if (!node) {
      node = document.createElement("style");
      node.id = id;
      node.setAttribute("data-source", "theme-overrides");
    }
    node.textContent = themeOverridesCSS;
    // Ensure it's in <head> but before custom CSS
    const customCSSNode = document.getElementById("ai-phone-global-custom-css");
    if (customCSSNode) {
      document.head.insertBefore(node, customCSSNode);
    } else {
      document.head.appendChild(node);
    }
  }, [themeOverridesCSS]);

  // Inject user's globalCustomCSS as a <style> tag AFTER theme overrides.
  // This way globalCustomCSS can override theme colors without !important.
  useInsertionEffect(() => {
    const id = "ai-phone-global-custom-css";
    let node = document.getElementById(id) as HTMLStyleElement | null;
    if (!node) {
      node = document.createElement("style");
      node.id = id;
      node.setAttribute("data-source", "user-custom");
    }
    const css = draftTheme.globalCustomCSS || "";
    node.textContent = css;
    // Always re-append to ensure it's the LAST stylesheet in <head>
    document.head.appendChild(node);
  }, [draftTheme.globalCustomCSS]);

  // Uploaded fonts are an explicit global override. Keep this after user CSS.
  useInsertionEffect(() => {
    const id = "ai-phone-uploaded-font-override";
    let node = document.getElementById(id) as HTMLStyleElement | null;
    if (!uploadedFontOverrideCSS) {
      node?.remove();
      return;
    }
    if (!node) {
      node = document.createElement("style");
      node.id = id;
      node.setAttribute("data-source", "uploaded-font-override");
    }
    node.textContent = uploadedFontOverrideCSS;
    document.head.appendChild(node);
  }, [uploadedFontOverrideCSS]);

  useEffect(() => {
    if (!desktopReady) return;

    let frameOne = 0;
    let frameTwo = 0;
    let timer = 0;
    const repaintGlass = () => {
      shellRef.current?.getBoundingClientRect();
      setGlassPaintPass(pass => pass + 1);
    };

    frameOne = window.requestAnimationFrame(() => {
      frameTwo = window.requestAnimationFrame(repaintGlass);
    });
    timer = window.setTimeout(repaintGlass, 180);

    return () => {
      window.cancelAnimationFrame(frameOne);
      window.cancelAnimationFrame(frameTwo);
      window.clearTimeout(timer);
    };
  }, [desktopReady, iconEffect, widgetEffect, wallpaperDataUrl, dockSkinUrl]);

  // 空闲预热常用 App 的 lazy chunk：首次点开 App 时的"白一下"本质是 chunk
  // 下载+解析。串行错峰加载避开启动关键路径；重资产/小众应用（栖所·3D、漫卷、
  // 冒险等）不预热，留给首次点开自己付。
  useEffect(() => {
    if (!desktopReady) return;
    // 只预热真正高频的两个。之前一次预热 8 个 App，会在桌面刚出现时
    // 连续拉起 40+ 个 chunk（每个 App 还会拖进自己的依赖），和用户最初几次
    // 交互抢主线程。现在交给空闲回调逐个加载，交互动画优先。
    const warmups = [
      () => import("@/components/chat/phone-chat-app"),
      () => import("@/components/phone-settings-app"),
    ];
    type IdleWindow = Window & {
      requestIdleCallback?: (cb: (deadline: { timeRemaining: () => number }) => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    const idleWindow = window as IdleWindow;
    let cancelled = false;
    let idx = 0;
    let idleHandle = 0;
    let timer = 0;
    const schedule = (fn: () => void) => {
      if (typeof idleWindow.requestIdleCallback === "function") {
        idleHandle = idleWindow.requestIdleCallback(() => fn(), { timeout: 4000 });
      } else {
        timer = window.setTimeout(fn, 1500);
      }
    };
    const step = (deadline?: { timeRemaining: () => number }) => {
      if (cancelled || idx >= warmups.length) return;
      // 空闲时间不够就先让出，等下一个空闲窗口，别在滑动时插队
      if (deadline && deadline.timeRemaining() < 8) { schedule(step); return; }
      const load = warmups[idx++];
      void load().catch(() => { /* 预热失败无碍，首次点开时会重试 */ })
        .finally(() => { if (!cancelled) schedule(step); });
    };
    schedule(step);
    return () => {
      cancelled = true;
      if (idleHandle) idleWindow.cancelIdleCallback?.(idleHandle);
      window.clearTimeout(timer);
    };
  }, [desktopReady]);

  // Enforce layout rules when icon layout changes (keeps old bad data from breaking grid).
  useEffect(() => {
    setWidgets((prev) => {
      const next = sanitizeWidgetsForLayout(layout, prev);
      return sameWidgetOrder(prev, next) ? prev : next;
    });
  }, [layout]);

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timeout = window.setTimeout(() => setNotice(null), 2200);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  // Global notice from mascot (or other non-prop sources)
  useEffect(() => {
    const onGlobalNotice = (e: Event) => {
      const text = (e as CustomEvent).detail;
      if (text) setNotice(text);
    };
    window.addEventListener("global-notice", onGlobalNotice);
    return () => window.removeEventListener("global-notice", onGlobalNotice);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void import("@/lib/tool-executor").then(({ completePendingMcpOAuthCallback }) => completePendingMcpOAuthCallback()).then((result) => {
      if (cancelled || !result.completed) return;
      if (result.success) {
        setNotice(result.serverName ? `${result.serverName} 授权成功` : "MCP 授权成功");
      } else {
        setNotice(`MCP 授权失败：${result.error || "未知错误"}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (currentPageIndex > pageCount - 1) {
      setCurrentPageIndex(Math.max(0, pageCount - 1));
    }
  }, [currentPageIndex, pageCount]);

  const boundedCurrentPageIndex = Math.min(currentPageIndex, Math.max(0, pageCount - 1));
  const currentPageKey = pageKeys[boundedCurrentPageIndex] ?? "page1";
  const currentIcons = layout[currentPageKey] ?? [];
  const currentPage = getDesktopPageNumber(currentPageKey) || 1;
  const currentPageWidgets = useMemo(
    () => widgets.filter((w) => w.page === currentPage),
    [widgets, currentPage]
  );

  // Compute explicit icon positions
  const iconPositions = useMemo(
    () => computeIconPositions(currentIcons, currentPageWidgets),
    [currentIcons, currentPageWidgets]
  );

  const getDesktopIconMeta = useCallback((iconId: DesktopIconId) => {
    return iconId in ICONS ? ICONS[iconId as IconId] : null;
  }, []);

  const activeIcon = activeApp ? getDesktopIconMeta(activeApp) : null;

  // 文件夹 tile 里的迷你图标：皮肤优先，否则画小号 glyph。
  // 底板样式全靠 CSS 变量，跟随图标材质调节。
  const renderFolderMini = (memberId: DesktopIconId) => {
    const meta = getDesktopIconMeta(memberId);
    if (!meta) return null;
    const skinId = activeIconSkins[memberId];
    const skinUrl = skinId ? themeAssets[skinId] ?? null : null;
    return (
      <span key={memberId} className="folder-mini" aria-hidden>
        {skinUrl ? (
          <span className="icon-skin-layer" style={{ backgroundImage: `url("${skinUrl}")` }} />
        ) : (
          <IconGlyph id={meta.id as IconId} className="folder-mini-glyph" />
        )}
      </span>
    );
  };

  function openApp(iconId: DesktopIconId): void {
    if (isFolderIconId(iconId)) return; // 文件夹 tile 由点击处打开面板，不走这里
    const builtinIconId = iconId as IconId;
    if (builtinIconId === "resources") setResourcesInitialPage("main");
    if (builtinIconId === "chat") setChatInitSessionId(null);
    void navigateToApp(builtinIconId);
  }

  // Allow other components to switch apps via unified navigation API or legacy custom event
  const [chatInitSessionId, setChatInitSessionId] = useState<string | null>(null);
  const [activeChatSession, setActiveChatSession] = useState<ChatSession | null>(null);
  useEffect(() => {
    return subscribeNavigation((target) => {
      if (!target) {
        setActiveApp(null);
        setActiveAppParams(undefined);
        setActiveChatSession(null);
        setChatInitSessionId(null);
        return;
      }
      if (target.appId === "resources") {
        const rp = target.params?.resourcePage;
        setResourcesInitialPage(rp === "vn_assets" || rp === "memory" ? rp : "main");
      }
      if (target.appId === "chat") {
        const sid = typeof target.params?.sessionId === "string" ? target.params.sessionId : null;
        setChatInitSessionId(sid);
      } else {
        setChatInitSessionId(null);
      }
      setActiveApp(target.appId);
      setActiveAppParams(target.params);
    });
  }, []);
  useEffect(() => {
    syncNavigationState(
      activeApp && !isFolderIconId(activeApp)
        ? { appId: activeApp as IconId, params: activeAppParams }
        : null,
    );
  }, [activeApp, activeAppParams]);
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.appId) {
        const nextAppId = String(detail.appId) as IconId;
        const params: AppNavigationParams = {};
        if (detail.resourcePage) params.resourcePage = detail.resourcePage;
        if (detail.sessionId) params.sessionId = detail.sessionId;
        if (detail.params && typeof detail.params === "object") {
          Object.assign(params, detail.params);
        }
        void navigateToApp(nextAppId, Object.keys(params).length > 0 ? params : undefined);
      }
    };
    window.addEventListener("open-app", handler);
    return () => window.removeEventListener("open-app", handler);
  }, []);

  // Mini chat window state
  const [showMiniChat, setShowMiniChat] = useState(false);
  const [miniSharePayload, setMiniSharePayload] = useState<ChatSharePayload | null>(null);
  const miniSessionRef = useRef<ChatSession | null>(null);
  const handleMiniChatClose = useCallback(() => {
    setShowMiniChat(false);
    setMiniChatSoundSessionId(null); // 小窗关闭后该会话不再算"实时聊天"
  }, []);
  const handleMiniChatSessionChange = useCallback((session: ChatSession | null) => {
    miniSessionRef.current = session;
    setMiniChatSoundSessionId(session?.id ?? null); // 小窗正打开的会话视为实时聊天
  }, []);
  const handleMiniShareDone = useCallback(() => setMiniSharePayload(null), []);
  const handleMiniChatExpand = useCallback(() => {
    setShowMiniChat(false);
    musicOverlayControllerRef.current?.closeFullPlayer();
    setActiveApp("chat" as IconId);
    const sid = miniSessionRef.current?.id;
    if (sid) setChatInitSessionId(sid);
  }, []);
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.share) setMiniSharePayload(detail.share);
      else setMiniSharePayload(null);
      setShowMiniChat(true);
    };
    window.addEventListener("open-mini-chat", handler);
    return () => window.removeEventListener("open-mini-chat", handler);
  }, []);

  const openChatSessionFromNotice = useCallback((sessionId: string) => {
    if (chatMessageNoticeTimerRef.current !== null) {
      window.clearTimeout(chatMessageNoticeTimerRef.current);
      chatMessageNoticeTimerRef.current = null;
    }
    setChatMessageNotice(null);
    setShowMiniChat(false);
    setActiveApp("chat" as IconId);
    setChatInitSessionId(sessionId);
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent(CHAT_OPEN_SESSION_EVENT, { detail: { sessionId } }));
    }, 0);
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{
        sessionId?: string;
        characterId?: string;
        handled?: boolean;
        replayed?: boolean;
      }>).detail;
      if (!detail || detail.replayed) return;

      const sessions = loadChatSessions();
      const sessionId = detail.sessionId
        || sessions.find(session => !session.isGroup && session.contactId === detail.characterId)?.id
        || "";
      if (!sessionId) return;

      window.setTimeout(() => {
        if (detail.handled) return;
        detail.handled = true;
        void import("@/lib/follow-up-service")
          .then(({ requestBackgroundChatReply }) => requestBackgroundChatReply(sessionId))
          .catch(error => console.warn("[Desktop] background reply failed:", error));
      }, 0);
    };

    window.addEventListener(CHAT_REQUEST_REPLY_EVENT, handler);
    return () => window.removeEventListener(CHAT_REQUEST_REPLY_EVENT, handler);
  }, []);

  // Swipe up to dismiss the message notice; tap still opens the chat. Auto-dismiss
  // pauses while the finger is down and resumes if the swipe doesn't pass threshold.
  const armNoticeAutoDismiss = useCallback(() => {
    if (chatMessageNoticeTimerRef.current !== null) window.clearTimeout(chatMessageNoticeTimerRef.current);
    chatMessageNoticeTimerRef.current = window.setTimeout(() => {
      setChatMessageNotice(null);
      chatMessageNoticeTimerRef.current = null;
    }, 6000);
  }, []);

  const handleNoticePointerDown = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    noticeDragRef.current = { startY: e.clientY, dy: 0, dragging: true, far: false };
    if (chatMessageNoticeTimerRef.current !== null) {
      window.clearTimeout(chatMessageNoticeTimerRef.current);
      chatMessageNoticeTimerRef.current = null;
    }
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }, []);

  const handleNoticePointerMove = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = noticeDragRef.current;
    if (!drag.dragging) return;
    let dy = e.clientY - drag.startY;
    if (dy > 0) dy = Math.min(12, dy * 0.3); // rubber-band a little when pulled down
    drag.dy = dy;
    if (Math.abs(dy) > 6) drag.far = true;
    setNoticeDragY(dy);
  }, []);

  const handleNoticePointerUp = useCallback(() => {
    const drag = noticeDragRef.current;
    if (!drag.dragging) return;
    drag.dragging = false;
    if (drag.dy < -44) {
      setNoticeDragY(-220); // slide away, then unmount
      window.setTimeout(() => setChatMessageNotice(null), 170);
    } else {
      setNoticeDragY(0); // bounce back + resume auto-dismiss
      armNoticeAutoDismiss();
    }
  }, [armNoticeAutoDismiss]);

  const handleNoticeClick = useCallback(() => {
    if (noticeDragRef.current.far) { noticeDragRef.current.far = false; return; }
    if (chatMessageNotice) openChatSessionFromNotice(chatMessageNotice.sessionId);
  }, [chatMessageNotice, openChatSessionFromNotice]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<ChatMessageNoticeDetail>).detail;
      if (!detail?.sessionId || !detail.body?.trim()) return;

      const isCurrentMainChat = activeApp === "chat" && activeChatSession?.id === detail.sessionId;
      const isCurrentMiniChat = showMiniChat && miniSessionRef.current?.id === detail.sessionId;
      // 测试弹窗（提示音设置里触发）不受“正在实时聊天则不弹横幅”限制
      if (!detail.isTest && (isCurrentMainChat || isCurrentMiniChat)) return;

      const sessions = loadChatSessions();
      const session = sessions.find(s => s.id === detail.sessionId);
      if (!session) return;

      const chars = loadCharacters();
      const isGroup = detail.isGroup ?? !!session.isGroup;
      const char = !isGroup ? chars.find(c => c.id === session.contactId) : null;
      const detailSenderName = detail.senderName?.trim();
      const title = detailSenderName && detailSenderName !== "对方"
        ? detailSenderName
        : (isGroup ? session.groupName || "群聊" : session.alias || char?.name || "新消息");

      if (chatMessageNoticeTimerRef.current !== null) {
        window.clearTimeout(chatMessageNoticeTimerRef.current);
      }
      noticeDragRef.current = { startY: 0, dy: 0, dragging: false, far: false };
      setNoticeDragY(0);
      setChatMessageNotice({
        sessionId: detail.sessionId,
        title,
        body: detail.body.trim(),
        avatar: detail.avatar ?? char?.avatar ?? null,
        isGroup,
      });
      chatMessageNoticeTimerRef.current = window.setTimeout(() => {
        setChatMessageNotice(null);
        chatMessageNoticeTimerRef.current = null;
      }, 6000);
    };

    window.addEventListener(CHAT_MESSAGE_NOTICE_EVENT, handler);
    return () => window.removeEventListener(CHAT_MESSAGE_NOTICE_EVENT, handler);
  }, [activeApp, activeChatSession?.id, showMiniChat]);

  useEffect(() => {
    return () => {
      if (chatMessageNoticeTimerRef.current !== null) {
        window.clearTimeout(chatMessageNoticeTimerRef.current);
      }
    };
  }, []);

  // ── Edit mode: drag & drop helpers ──

  function cancelLongPress() {
    const lp = longPressRef.current;
    if (lp?.timer) clearTimeout(lp.timer);
    longPressRef.current = null;
  }

  function exitEditMode() {
    setEditMode(false);
    setShowDesktopCustomizer(false);
    setShowWidgetPicker(false);
    setShowWidgetPicker(false);
    setDragItem(null);
    setDropTarget(null);
    editDragRef.current = null;
    editTapRef.current = null;
    if (ghostRef.current) ghostRef.current.style.display = "none";
    // Save layout, dock, folders and widgets once on exit
    kvSet(ICON_LAYOUT_STORAGE_KEY, JSON.stringify(layoutRef.current));
    kvSet(DOCK_LAYOUT_STORAGE_KEY, JSON.stringify(dockRef.current));
    writeDesktopFolders(foldersRef.current);
    saveWidgets(widgetsRef.current);
  }

  /** 文件夹只剩 ≤1 个成员就地解散：剩下的图标顶回 tile 的格子 */
  function dissolveFolderIfTiny(folderId: string) {
    const folder = foldersRef.current[folderId];
    if (!folder || folder.icons.length > 1) return;
    const remaining = folder.icons[0] ?? null;
    const widgets = widgetsRef.current;
    const next = cloneDesktopLayout(layoutRef.current, widgets);
    let replaced = false;
    for (const pageKey of getDesktopPageKeysForState(next, widgets)) {
      const tile = (next[pageKey] ?? []).find(ic => ic.id === folderId);
      if (!tile) continue;
      next[pageKey] = next[pageKey].filter(ic => ic.id !== folderId);
      if (remaining) next[pageKey] = [...next[pageKey], { id: remaining, row: tile.row, col: tile.col }];
      replaced = true;
      break;
    }
    if (!replaced && remaining) placeIconOnAvailablePage(next, widgets, { id: remaining, row: 1, col: 1 }, 1);
    const nextFolders = { ...foldersRef.current };
    delete nextFolders[folderId];
    const trimmed = trimEmptyTrailingPages(next, widgets);
    setFolders(nextFolders);
    setLayout(trimmed);
    setOpenFolderId(current => (current === folderId ? null : current));
    writeDesktopFolders(nextFolders);
    kvSet(ICON_LAYOUT_STORAGE_KEY, JSON.stringify(trimmed));
  }

  function startDragPending(
    pointerId: number,
    clientX: number,
    clientY: number,
    itemType: "icon" | "widget",
    itemId: string,
    page: DragPageKey,
    element: HTMLElement
  ) {
    const rect = element.getBoundingClientRect();
    // For widgets: compute grab offset in grid cells
    let grabCellRow = 0;
    let grabCellCol = 0;
    if (itemType === "widget" && page !== DOCK_PAGE_KEY) {
      const gridEl = gridRefs.current[page];
      if (gridEl) {
        const cs = getComputedStyle(gridEl);
        const colW = parseFloat(cs.gridTemplateColumns.split(/\s+/)[0] || "66");
        const colGap = parseFloat(cs.columnGap) || 20;
        const rowGap = parseFloat(cs.rowGap) || 0;
        /* rect 高度是 border-box（含 padding），网格行轨道只占内容盒。 */
        const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
        const rowH = (gridEl.getBoundingClientRect().height - padY - (GRID_ROWS - 1) * rowGap) / GRID_ROWS;
        grabCellCol = Math.floor((clientX - rect.left) / (colW + colGap));
        grabCellRow = Math.floor((clientY - rect.top) / (rowH + rowGap));
      }
    }
    editDragRef.current = {
      active: false,
      pending: true,
      itemType,
      itemId,
      sourcePage: page,
      pointerId,
      startX: clientX,
      startY: clientY,
      offsetX: clientX - rect.left,
      offsetY: clientY - rect.top,
      edgeTimer: null,
      lastTargetKey: "",
      targetPage: null,
      targetRow: 0,
      targetCol: 0,
      targetDockIndex: 0,
      grabCellRow,
      grabCellCol,
      element,
      ghostW: rect.width,
      ghostH: rect.height,
      shellLeft: 0,
      shellTop: 0,
      initialLayout: layoutRef.current,
      initialWidgets: widgetsRef.current,
      initialDock: dockRef.current,
      sourceFolderId: null,
      initialFolders: foldersRef.current,
      contactId: null,
      contactIntent: null,
      mergeTimer: null,
      mergeArmed: false,
      mergeTargetIconId: null,
      mergeTargetPage: null,
    };
    // Kill swipe tracking for this pointer
    swipeRef.current.pointerId = null;
  }

  // 安卓：长按激活拖拽后若不松手继续移动，浏览器会把这串触摸判定为滚动手势
  // 并发出 pointercancel（表现为"拖到一半弹回去，必须松手重按"）。touch-action
  // 在触摸开始时已快照，事后改无效——唯一可靠的办法是在拖拽激活期间用
  // non-passive touchmove 阻止默认行为，浏览器就无法启动滚动接管。iOS 不受影响。
  useEffect(() => {
    const blockScrollWhileDragging = (event: TouchEvent) => {
      if (editDragRef.current?.active && event.cancelable) event.preventDefault();
    };
    document.addEventListener("touchmove", blockScrollWhileDragging, { passive: false });
    return () => document.removeEventListener("touchmove", blockScrollWhileDragging);
  }, []);

  function activateDrag(e: React.PointerEvent) {
    activateDragAt(e.pointerId, e.clientX, e.clientY);
  }

  // 文件夹面板里长按拖出时面板会立刻卸载，没有 React 事件可传，
  // 所以激活逻辑用裸坐标实现，两个入口共用。
  function activateDragAt(pointerId: number, clientX: number, clientY: number) {
    const drag = editDragRef.current;
    if (!drag) return;
    drag.active = true;
    drag.pending = false;
    // Clone element for ghost
    const ghost = ghostRef.current;
    if (ghost) {
      ghost.innerHTML = "";
      const clone = drag.element.cloneNode(true) as HTMLElement;
      clone.style.margin = "0";
      clone.style.gridRow = "";
      clone.style.gridColumn = "";
      // Set explicit size — the clone loses .icon-grid CSS variable context
      clone.style.width = `${drag.ghostW}px`;
      clone.style.height = `${drag.ghostH}px`;
      clone.style.minHeight = "";
      clone.style.boxSizing = "border-box";
      // 拿起手感：克隆体轻微放大 + 投影
      clone.style.transition = "transform 0.16s ease, filter 0.16s ease";
      ghost.appendChild(clone);
      requestAnimationFrame(() => {
        clone.style.transform = "scale(1.06)";
        clone.style.filter = "drop-shadow(0 14px 22px rgba(0,0,0,0.32))";
      });
      ghost.style.display = "block";
      ghost.style.width = `${drag.ghostW}px`;
      ghost.style.height = `${drag.ghostH}px`;
    }
    const shellRect = shellRef.current?.getBoundingClientRect();
    drag.shellLeft = shellRect?.left ?? 0;
    drag.shellTop = shellRect?.top ?? 0;
    setDragItem({ type: drag.itemType, id: drag.itemId, sourcePage: drag.sourcePage });
    try { workspaceRef.current?.setPointerCapture(pointerId); } catch { /* pointer 可能已抬起 */ }
    updateGhostPos(clientX, clientY);
  }

  function updateGhostPos(x: number, y: number) {
    const drag = editDragRef.current;
    if (!drag || !ghostRef.current) return;
    ghostRef.current.style.transform = `translate3d(${x - drag.offsetX - drag.shellLeft}px, ${y - drag.offsetY - drag.shellTop}px, 0)`;
  }

  /** True when the pointer is within (a slightly padded) dock footer. */
  function pointerOverDock(x: number, y: number): boolean {
    const el = dockElRef.current;
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 24 && y <= r.bottom + 48;
  }

  /** Insertion index into the dock (excluding the dragged item) from pointer x. */
  function dockDropIndexFromPointer(x: number): number {
    const el = dockElRef.current;
    if (!el) return 0;
    // Skip the faded, currently-dragged item so indices map onto initialDock
    // with the dragged icon removed — exactly what simulateDockReflow expects.
    const items = Array.from(el.querySelectorAll<HTMLElement>(".dock-item:not(.dragging)"));
    for (let i = 0; i < items.length; i++) {
      const r = items[i].getBoundingClientRect();
      if (x < r.left + r.width / 2) return i;
    }
    return items.length;
  }

  function resetDragPreview(drag: NonNullable<typeof editDragRef.current>) {
    setLayout(drag.initialLayout);
    setWidgets(drag.initialWidgets);
    setDock(drag.initialDock);
  }

  /** 取消“成组”意图：停表 + 熄灭高亮 + 解除武装 */
  function clearMergeIntent(drag: NonNullable<typeof editDragRef.current>) {
    if (drag.mergeTimer) { clearTimeout(drag.mergeTimer); drag.mergeTimer = null; }
    if (drag.mergeTargetIconId) setMergeTargetId(null);
    drag.mergeArmed = false;
    drag.mergeTargetIconId = null;
    drag.mergeTargetPage = null;
  }

  /** 接触结束（矩形完全分开/离开网格/进 dock）：重置裁决，下次相交重新算 */
  function clearContact(drag: NonNullable<typeof editDragRef.current>) {
    drag.contactId = null;
    drag.contactIntent = null;
    clearMergeIntent(drag);
  }

  function updateDropTargetFromPointer(x: number, y: number) {
    const drag = editDragRef.current;
    if (!drag) return;

    // ── Dock drop zone (icons only; widgets can't live in the dock) ──
    if (drag.itemType === "icon" && pointerOverDock(x, y)) {
      clearContact(drag);
      const fromDock = drag.sourcePage === DOCK_PAGE_KEY;
      const baseLen = drag.initialDock.filter((id) => id !== drag.itemId).length;
      // Dock full and the icon comes from a page → not allowed. Behave as no-target.
      // 文件夹 tile 不允许进 dock，一律按无目标处理。
      if ((!fromDock && baseLen >= DOCK_MAX) || isFolderIconId(drag.itemId)) {
        if (drag.targetPage !== null) resetDragPreview(drag);
        drag.targetPage = null;
        drag.lastTargetKey = "";
        setDropTarget(null);
        return;
      }
      const index = Math.min(dockDropIndexFromPointer(x), baseLen);
      const key = `dock:${index}`;
      if (key === drag.lastTargetKey) return;
      drag.lastTargetKey = key;
      drag.targetPage = DOCK_PAGE_KEY;
      drag.targetDockIndex = index;
      setDropTarget(null);
      simulateDockReflow(drag, index);
      return;
    }

    const pageIdx = currentPageIndexRef.current;
    const activePageKeys = getDesktopPageKeysForState(layoutRef.current, widgetsRef.current);
    const pageKey = activePageKeys[Math.min(pageIdx, activePageKeys.length - 1)] ?? "page1";
    const gridEl = gridRefs.current[pageKey];
    if (!gridEl) return;

    const pageNum = getDesktopPageNumber(pageKey) || 1;
    const ws = widgetsRef.current;

    if (drag.itemType === "icon") {
      // ── 矩形碰撞裁决（iOS 手感）──
      // 悬浮图标矩形 vs 目标图标矩形（位置取拖起时的原始布局）。两矩形从
      // 分开变为相交的那一刻裁决一次：任一边重叠过半 = 合并（目标原地不动，
      // ~0.2s 后亮圈武装，松手成组）；两边都不过半 = 换位（目标让位，照旧）。
      // 相交期间不改判——边对边推进去永远是合并，切着角进去永远是换位；
      // 想改判把图标拉开重新进即可。文件夹 tile 只换位不合并（不嵌套）。
      const geom = getGridGeometry(gridEl);
      const dragBoxW = Math.min(58, drag.ghostW);
      const dragLeft = x - drag.offsetX + (drag.ghostW - dragBoxW) / 2;
      const dragTop = y - drag.offsetY;
      const targetBoxW = Math.min(58, geom.colWidth);
      let best: { id: DesktopIconId; row: number; col: number; ox: number; oy: number; area: number } | null = null;
      for (const ic of drag.initialLayout[pageKey] ?? []) {
        if (ic.id === drag.itemId) continue;
        const tLeft = geom.originX + (ic.col - 1) * geom.colStep + (geom.colWidth - targetBoxW) / 2;
        const tTop = geom.originY + (ic.row - 1) * geom.rowStep;
        const ox = Math.min(dragLeft + dragBoxW, tLeft + targetBoxW) - Math.max(dragLeft, tLeft);
        const oy = Math.min(dragTop + dragBoxW, tTop + targetBoxW) - Math.max(dragTop, tTop);
        if (ox <= 0 || oy <= 0) continue;
        const area = ox * oy;
        if (!best || area > best.area) best = { id: ic.id, row: ic.row, col: ic.col, ox, oy, area };
      }

      const mergeCenterEdge = Math.min(dragBoxW, targetBoxW) * 0.5;
      const isDeepCenterOverlap = Boolean(
        best
        && !isFolderIconId(drag.itemId)
        && best.ox >= mergeCenterEdge
        && best.oy >= mergeCenterEdge,
      );

      if (best && best.id === drag.contactId) {
        // 即使最开始是斜着擦边进入（被判成了 swap），只要继续往对方中心叠上去（宽/高均重叠 ≥50%），
        // 立刻升级为成组（merge）并亮圈武装；若从成组态滑开远离中心，则解除成组。
        if (drag.contactIntent === "swap" && isDeepCenterOverlap) {
          const targetId = best.id;
          drag.contactIntent = "merge";
          drag.mergeTargetIconId = targetId;
          drag.mergeTargetPage = pageKey;
          resetDragPreview(drag);
          drag.targetPage = null;
          drag.lastTargetKey = `merge:${pageKey}:${targetId}`;
          setDropTarget(null);
          drag.mergeTimer = setTimeout(() => {
            const live = editDragRef.current;
            if (live !== drag || !drag.active || drag.mergeTargetIconId !== targetId) return;
            drag.mergeTimer = null;
            drag.mergeArmed = true;
            setMergeTargetId(targetId);
            try { navigator.vibrate?.(10); } catch { /* 不支持就算了 */ }
          }, 150);
        } else if (drag.contactIntent === "merge" && !isDeepCenterOverlap) {
          const leaveEdge = Math.min(dragBoxW, targetBoxW) * 0.3;
          if (best.ox < leaveEdge || best.oy < leaveEdge) {
            clearMergeIntent(drag);
            drag.contactIntent = "swap";
            const key = `${pageKey}:${best.row - 1}:${best.col - 1}`;
            drag.lastTargetKey = key;
            drag.targetPage = pageKey;
            drag.targetRow = best.row;
            drag.targetCol = best.col;
            setDropTarget({ page: pageKey, row: best.row, col: best.col });
            simulateDragReflow(drag, pageKey, best.row, best.col);
          }
        }
        return;
      }
      if (best) {
        // 新接触：若一开始就深度叠在中心，直接走成组；否则先按换位处理，继续往中心推会自动升级成组
        clearMergeIntent(drag);
        drag.contactId = best.id;
        const merge = isDeepCenterOverlap;
        drag.contactIntent = merge ? "merge" : "swap";
        if (merge) {
          const targetId = best.id;
          drag.mergeTargetIconId = targetId;
          drag.mergeTargetPage = pageKey;
          // 冻结让位预览：合并目标原地不动
          resetDragPreview(drag);
          drag.targetPage = null;
          drag.lastTargetKey = `merge:${pageKey}:${targetId}`;
          setDropTarget(null);
          drag.mergeTimer = setTimeout(() => {
            const live = editDragRef.current;
            if (live !== drag || !drag.active || drag.mergeTargetIconId !== targetId) return;
            drag.mergeTimer = null;
            drag.mergeArmed = true;
            setMergeTargetId(targetId);
            try { navigator.vibrate?.(10); } catch { /* 不支持就算了 */ }
          }, 150);
          return;
        }
        // 换位：目标锁定为对方的格子
        const key = `${pageKey}:${best.row - 1}:${best.col - 1}`;
        if (key === drag.lastTargetKey) return;
        drag.lastTargetKey = key;
        drag.targetPage = pageKey;
        drag.targetRow = best.row;
        drag.targetCol = best.col;
        setDropTarget({ page: pageKey, row: best.row, col: best.col });
        simulateDragReflow(drag, pageKey, best.row, best.col);
        return;
      }

      // ── 无接触：空格/缝隙落点，用悬浮图标盒中心所在格 ──
      if (drag.contactId) clearContact(drag);
      const probeX = x - drag.offsetX + drag.ghostW / 2;
      const probeY = y - drag.offsetY + dragBoxW / 2;
      const cell = pointerToGridCell(probeX, probeY, gridEl);
      if (!cell) {
        if (drag.targetPage !== null) resetDragPreview(drag);
        drag.targetPage = null;
        drag.lastTargetKey = "";
        setDropTarget(null);
        return;
      }
      const key = `${pageKey}:${cell.row}:${cell.col}`;
      if (key === drag.lastTargetKey) return;
      drag.lastTargetKey = key;
      drag.targetPage = pageKey;
      drag.targetRow = cell.row + 1;
      drag.targetCol = cell.col + 1;
      setDropTarget({ page: pageKey, row: cell.row + 1, col: cell.col + 1 });
      simulateDragReflow(drag, pageKey, cell.row + 1, cell.col + 1);
    } else {
      const cell = pointerToGridCell(x, y, gridEl);
      if (!cell) {
        if (drag.targetPage !== null) resetDragPreview(drag);
        drag.targetPage = null;
        drag.lastTargetKey = "";
        setDropTarget(null);
        return;
      }
      const w = ws.find((ww) => ww.id === drag.itemId);
      if (!w) return;
      const [wRows, wCols] = WIDGET_SIZE_CELLS[w.size];
      // Subtract grab offset: pointer cell → widget top-left cell
      const topRow = cell.row - drag.grabCellRow;
      const topCol = cell.col - drag.grabCellCol;
      // Allow drop indicator as long as the widget bounds fit INSIDE the grid visually
      if (topRow < 0 || topCol < 0 || topRow + wRows > GRID_ROWS || topCol + wCols > GRID_COLS) return;
      
      const key = `${pageKey}:${topRow}:${topCol}`;
      if (key === drag.lastTargetKey) return;
      drag.lastTargetKey = key;
      drag.targetPage = pageKey;
      drag.targetRow = topRow + 1;
      drag.targetCol = topCol + 1;
      setDropTarget({ page: pageKey, row: topRow + 1, col: topCol + 1 });
      simulateDragReflow(drag, pageKey, topRow + 1, topCol + 1);
    }
  }

  /** Live preview for dropping an icon into the dock at `index`. */
  function simulateDockReflow(drag: NonNullable<typeof editDragRef.current>, index: number) {
    const iconId = drag.itemId as DesktopIconId;
    const nextDock = drag.initialDock.filter((id) => id !== iconId);
    const clamped = Math.max(0, Math.min(index, nextDock.length));
    nextDock.splice(clamped, 0, iconId);
    setDock(nextDock);
    if (drag.sourcePage === DOCK_PAGE_KEY) {
      // Reordering within the dock — pages untouched.
      setLayout(drag.initialLayout);
      setWidgets(drag.initialWidgets);
    } else {
      // A page icon is entering the dock — drop it from its page.
      const next = cloneDesktopLayout(drag.initialLayout, drag.initialWidgets);
      const src = drag.sourcePage as DesktopPageKey;
      ensureDesktopPage(next, src);
      next[src] = next[src].filter((ic) => ic.id !== iconId);
      setLayout(trimEmptyTrailingPages(next, drag.initialWidgets));
      setWidgets(drag.initialWidgets);
    }
  }

  function simulateDragReflow(drag: NonNullable<typeof editDragRef.current>, tPage: DesktopPageKey, tRow: number, tCol: number) {
    const targetPageNum = getDesktopPageNumber(tPage) || 1;

    if (drag.itemType === "icon") {
      const iconId = drag.itemId as DesktopIconId;
      const fromDock = drag.sourcePage === DOCK_PAGE_KEY;
      // 从文件夹拖出的图标不在任何页面上，和"从 dock 进入页面"走同一条外来路径
      const fromOutside = fromDock || drag.sourceFolderId !== null;
      const targetPageWidgets = drag.initialWidgets.filter((w) => w.page === targetPageNum);
      const occ = buildWidgetOccupancy(targetPageWidgets);
      if (!occ[tRow - 1][tCol - 1]) {
        const next = cloneDesktopLayout(drag.initialLayout, drag.initialWidgets);
        ensureDesktopPage(next, tPage);

        if (fromOutside) {
          // Coming out of the dock (or an open folder) onto a page.
          setDock(fromDock ? drag.initialDock.filter((id) => id !== iconId) : drag.initialDock);
          const tgtArr = (next[tPage] ?? []).filter((ic) => ic.id !== iconId);
          const occupant = tgtArr.find((ic) => ic.row === tRow && ic.col === tCol);
          if (occupant) {
            // Target cell taken: land on the nearest free cell rather than evict.
            const used = new Set(tgtArr.map((ic) => `${ic.row},${ic.col}`));
            const free = findNearestFreeCell(tRow, tCol, occ, used);
            if (!free) return;
            next[tPage] = [...tgtArr, { id: iconId, row: free.row, col: free.col }];
          } else {
            next[tPage] = [...tgtArr, { id: iconId, row: tRow, col: tCol }];
          }
        } else {
          setDock(drag.initialDock); // undo any prior dock preview
          const sourcePage = drag.sourcePage as DesktopPageKey;
          ensureDesktopPage(next, sourcePage);
          const srcArr = next[sourcePage].filter(ic => ic.id !== iconId);
          if (sourcePage === tPage) {
            const occupant = srcArr.find(ic => ic.row === tRow && ic.col === tCol);
            const draggedOld = (drag.initialLayout[sourcePage] ?? []).find(ic => ic.id === iconId);
            if (occupant && draggedOld) {
              next[sourcePage] = srcArr.map(ic =>
                ic.id === occupant.id ? { ...ic, row: draggedOld.row, col: draggedOld.col } : ic
              );
              next[sourcePage].push({ id: iconId, row: tRow, col: tCol });
            } else {
              next[sourcePage] = [...srcArr, { id: iconId, row: tRow, col: tCol }];
            }
          } else {
            next[sourcePage] = srcArr;
            const tgtArr = [...(next[tPage] ?? [])];
            const occupant = tgtArr.find(ic => ic.row === tRow && ic.col === tCol);
            const draggedOld = (drag.initialLayout[sourcePage] ?? []).find(ic => ic.id === iconId);
            if (occupant && draggedOld) {
              next[sourcePage] = [...srcArr, { id: occupant.id, row: draggedOld.row, col: draggedOld.col }];
              next[tPage] = tgtArr.filter(ic => ic.id !== occupant.id);
              next[tPage].push({ id: iconId, row: tRow, col: tCol });
            } else {
              next[tPage] = [...tgtArr, { id: iconId, row: tRow, col: tCol }];
            }
          }
        }
        setLayout(trimEmptyTrailingPages(next, drag.initialWidgets));
        setWidgets(drag.initialWidgets); // reset widgets completely to initial state
      }
    } else {
      const draggedWidget = drag.initialWidgets.find(w => w.id === drag.itemId);
      if (!draggedWidget) return;

      let tentativeWidgets = [...drag.initialWidgets];

      const placeWidgetWithBump = (
        widgetToPlace: WidgetInstance,
        targetPageNum: number,
        tRow: number,
        tCol: number,
        depth: number
      ): boolean => {
        if (depth > 6) return false;
        const [wRows, wCols] = WIDGET_SIZE_CELLS[widgetToPlace.size];

        const overlappingWidgets = tentativeWidgets.filter(w => {
          if (w.id === widgetToPlace.id || w.page !== targetPageNum) return false;
          const [oRows, oCols] = WIDGET_SIZE_CELLS[w.size];
          const oX = Math.max(0, Math.min(tCol + wCols, w.col + oCols) - Math.max(tCol, w.col));
          const oY = Math.max(0, Math.min(tRow + wRows, w.row + oRows) - Math.max(tRow, w.row));
          return oX > 0 && oY > 0;
        });

        tentativeWidgets = tentativeWidgets.map(w =>
          w.id === widgetToPlace.id ? { ...w, page: targetPageNum, row: tRow, col: tCol } : w
        );

        for (const displaced of overlappingWidgets) {
          const [dRows, dCols] = WIDGET_SIZE_CELLS[displaced.size];

          const attemptInsert = (pageNum: number) => {
            const occ = buildWidgetOccupancy(tentativeWidgets.filter(w => w.page === pageNum && w.id !== displaced.id));
            const startRow = pageNum === targetPageNum ? displaced.row : 1;
            for (let r = startRow; r <= GRID_ROWS - dRows + 1; r++) {
              for (let c = 1; c <= GRID_COLS - dCols + 1; c++) {
                let free = true;
                for (let dr = 0; dr < dRows; dr++) {
                  for (let dc = 0; dc < dCols; dc++) {
                    if (occ[r - 1 + dr][c - 1 + dc]) free = false;
                  }
                }
                if (free) {
                  if (placeWidgetWithBump(displaced, pageNum, r, c, depth + 1)) {
                    return true;
                  }
                }
              }
            }
            return false;
          };

          const maxPage = Math.max(
            2,
            targetPageNum,
            ...getDesktopPageKeysForState(drag.initialLayout, tentativeWidgets).map(getDesktopPageNumber)
          );
          const fallbackPages = Array.from({ length: maxPage + 1 }, (_, index) => index + 1)
            .filter((page) => page !== targetPageNum);
          let inserted = attemptInsert(targetPageNum);
          for (const page of fallbackPages) {
            if (inserted) break;
            inserted = attemptInsert(page);
          }
          if (!inserted) return false;
        }
        return true;
      };

      const success = placeWidgetWithBump(draggedWidget, targetPageNum, tRow, tCol, 0);

      if (!success) {
        // Grid overflow, preview ignores this invalid state
      } else {
        const newLayout = cloneDesktopLayout(drag.initialLayout, tentativeWidgets);
        const affectedPages = getDesktopPageKeysForState(newLayout, tentativeWidgets);
        for (const pk of affectedPages) {
          const pn = getDesktopPageNumber(pk) || 1;
          const newPW = tentativeWidgets.filter((w) => w.page === pn);
          const { placed, overflow } = displaceIconsForWidgets(newLayout[pk] ?? [], newPW);
          newLayout[pk] = placed;
          for (const ov of overflow) {
            placeIconOnAvailablePage(newLayout, tentativeWidgets, ov, pn + 1);
          }
        }
        suspendGlass();
        setWidgets(tentativeWidgets);
        setLayout(trimEmptyTrailingPages(newLayout, tentativeWidgets));
      }
    }
  }

  function checkEdgeSwitch(x: number) {
    const drag = editDragRef.current;
    const ws = workspaceRef.current;
    if (!drag || !ws) return;
    const rect = ws.getBoundingClientRect();
    const EDGE = 36;
    const pageIdx = currentPageIndexRef.current;
    const activePageKeys = getDesktopPageKeysForState(layoutRef.current, widgetsRef.current);
    const lastPageIndex = Math.max(0, activePageKeys.length - 1);
    const nearLeft = x - rect.left < EDGE;
    const nearRight = rect.right - x < EDGE;
    const canSwitchLeft = nearLeft && pageIdx > 0;
    const canSwitchRight = nearRight;

    if (canSwitchLeft && !drag.edgeTimer) {
      drag.edgeTimer = setTimeout(() => {
        setCurrentPageIndex(Math.max(0, pageIdx - 1));
        drag.edgeTimer = null;
        drag.lastTargetKey = "";
      }, 350);
    } else if (canSwitchRight && !drag.edgeTimer) {
      drag.edgeTimer = setTimeout(() => {
        if (pageIdx >= lastPageIndex) {
          const nextPageKey = getDesktopPageKey(pageIdx + 2);
          setLayout((prev) => {
            const next = cloneDesktopLayout(prev, widgetsRef.current);
            ensureDesktopPage(next, nextPageKey);
            return next;
          });
        }
        setCurrentPageIndex(pageIdx + 1);
        drag.edgeTimer = null;
        drag.lastTargetKey = "";
      }, 350);
    } else if (!canSwitchLeft && !canSwitchRight && drag.edgeTimer) {
      clearTimeout(drag.edgeTimer);
      drag.edgeTimer = null;
    }
  }

  /**
   * 松手在“合并目标”上：拖着的图标进组。目标是普通图标就俩人组新文件夹
   * （占目标的格子），目标已是文件夹就并入。基于 initial 状态重建，
   * 不依赖中途的让位预览。返回 false 表示目标已失效，按取消处理。
   */
  function commitMergeDrop(drag: NonNullable<typeof editDragRef.current>): boolean {
    const draggedId = drag.itemId as DesktopIconId;
    const targetId = drag.mergeTargetIconId as DesktopIconId;
    const tPage = drag.mergeTargetPage as DesktopPageKey;
    const nextLayout = cloneDesktopLayout(drag.initialLayout, drag.initialWidgets);
    let nextDock = drag.initialDock;

    // 把拖着的图标从来源摘掉（文件夹来源在拖起时已从表里预移除）
    if (drag.sourcePage === DOCK_PAGE_KEY) {
      nextDock = nextDock.filter(id => id !== draggedId);
    } else if (!drag.sourceFolderId) {
      const src = drag.sourcePage as DesktopPageKey;
      ensureDesktopPage(nextLayout, src);
      nextLayout[src] = nextLayout[src].filter(ic => ic.id !== draggedId);
    }

    const nextFolders: DesktopFolderMap = { ...foldersRef.current };
    const targetTile = (nextLayout[tPage] ?? []).find(ic => ic.id === targetId);
    if (!targetTile || draggedId === targetId) return false;

    if (isFolderIconId(targetId)) {
      const folder = nextFolders[targetId];
      if (!folder) return false;
      if (!folder.icons.includes(draggedId)) {
        nextFolders[targetId] = { ...folder, icons: [...folder.icons, draggedId] };
      }
    } else {
      const folderId = createFolderIconId();
      nextFolders[folderId] = { name: "文件夹", icons: [targetId, draggedId] };
      nextLayout[tPage] = (nextLayout[tPage] ?? []).map(ic =>
        ic.id === targetId ? { ...ic, id: folderId } : ic);
    }

    // 来源文件夹被掏得只剩 ≤1 人 → 就地解散
    const srcFolderId = drag.sourceFolderId;
    if (srcFolderId && nextFolders[srcFolderId] && nextFolders[srcFolderId].icons.length <= 1) {
      const remaining = nextFolders[srcFolderId].icons[0] ?? null;
      delete nextFolders[srcFolderId];
      for (const pageKey of getDesktopPageKeysForState(nextLayout, drag.initialWidgets)) {
        const tile = (nextLayout[pageKey] ?? []).find(ic => ic.id === srcFolderId);
        if (!tile) continue;
        nextLayout[pageKey] = nextLayout[pageKey].filter(ic => ic.id !== srcFolderId);
        if (remaining) nextLayout[pageKey] = [...nextLayout[pageKey], { id: remaining, row: tile.row, col: tile.col }];
        break;
      }
    }

    const trimmed = trimEmptyTrailingPages(nextLayout, drag.initialWidgets);
    setLayout(trimmed);
    setDock(nextDock);
    setWidgets(drag.initialWidgets);
    setFolders(nextFolders);
    writeDesktopFolders(nextFolders);
    kvSet(ICON_LAYOUT_STORAGE_KEY, JSON.stringify(trimmed));
    kvSet(DOCK_LAYOUT_STORAGE_KEY, JSON.stringify(nextDock));
    return true;
  }

  function commitDrop() {
    const drag = editDragRef.current;
    if (!drag) return;

    // Read target from ref (NOT React state — avoids stale closure)
    // 成组必须已"武装"（圈亮了才算数）：快速滑过图标时松手只弹回，不误进组
    const isMergeDrop = Boolean(drag.active && drag.itemType === "icon"
      && drag.mergeArmed && drag.mergeTargetIconId && drag.mergeTargetPage);
    const hasTarget = drag.active && (drag.targetPage || isMergeDrop);
    // 入组落库若抛异常，绝不能让拖拽预览态（dock 已被摘掉图标）成为终局——
    // 按取消处理整体还原，图标回到原位而不是凭空消失
    let mergeCommitted = false;
    if (isMergeDrop) {
      try { mergeCommitted = commitMergeDrop(drag); } catch { mergeCommitted = false; }
    }
    if (mergeCommitted) {
      // 已合并入组 — 状态在 commitMergeDrop 里整体写好
    } else if (!hasTarget || isMergeDrop) {
      // 无落点，或合并目标中途失效 → 全部还原（含文件夹成员）
      setLayout(drag.initialLayout);
      setWidgets(drag.initialWidgets);
      setDock(drag.initialDock);
      setFolders(drag.initialFolders);
    } else {
      const srcFolderId = drag.sourceFolderId;
      window.setTimeout(() => {
        const trimmedLayout = trimEmptyTrailingPages(layoutRef.current, widgetsRef.current);
        const trimmedPageCount = getDesktopPageKeysForState(trimmedLayout, widgetsRef.current).length;
        setLayout(trimmedLayout);
        setCurrentPageIndex((index) => Math.min(index, Math.max(0, trimmedPageCount - 1)));
        // 从文件夹拖出成功落位：来源文件夹可能只剩一个人，解散
        if (srcFolderId) dissolveFolderIfTiny(srcFolderId);
      }, 0);
    }
    if (drag.mergeTimer) clearTimeout(drag.mergeTimer);
    if (drag.mergeTargetIconId) setMergeTargetId(null);

    // Cleanup drag
    if (drag.edgeTimer) clearTimeout(drag.edgeTimer);
    const wasActive = drag.active;
    const flipKey = `${drag.itemType}:${drag.itemId}`;
    const shellLeft = drag.shellLeft;
    const shellTop = drag.shellTop;
    editDragRef.current = null;
    setDropTarget(null);

    const ghost = ghostRef.current;
    const finalize = () => {
      if (ghost) {
        ghost.style.transition = "";
        ghost.style.display = "none";
        const inner = ghost.firstElementChild as HTMLElement | null;
        if (inner) { inner.style.transform = ""; inner.style.filter = ""; }
      }
      setDragItem(null);
    };
    if (!wasActive || !ghost || ghost.style.display === "none") {
      finalize();
      return;
    }
    // 落位动画：ghost 平滑飞到最终格位（布局已实时写入/恢复，元素就位）
    requestAnimationFrame(() => {
      let el: HTMLElement | null = null;
      try {
        el = document.querySelector<HTMLElement>(`[data-flip-id="${CSS.escape(flipKey)}"]`);
      } catch { /* ignore */ }
      if (!el) { finalize(); return; }
      const r = el.getBoundingClientRect();
      const inner = ghost.firstElementChild as HTMLElement | null;
      if (inner) { inner.style.transform = "scale(1)"; inner.style.filter = "none"; }
      ghost.style.transition = "transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)";
      ghost.style.transform = `translate3d(${r.left - shellLeft}px, ${r.top - shellTop}px, 0)`;
      window.setTimeout(finalize, 210);
    });
  }

  // ── 文件夹面板：长按成员图标 → 拖出到桌面 ──
  const folderPressRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    pointerId: number;
    startX: number;
    startY: number;
  } | null>(null);

  function cancelFolderIconPress() {
    if (folderPressRef.current) clearTimeout(folderPressRef.current.timer);
    folderPressRef.current = null;
  }

  function handleFolderIconPointerDown(e: React.PointerEvent, iconId: DesktopIconId) {
    const folderId = openFolderId;
    if (!folderId) return;
    e.preventDefault();
    const element = e.currentTarget as HTMLElement;
    const { pointerId, clientX, clientY } = e;
    cancelFolderIconPress();
    folderPressRef.current = {
      timer: setTimeout(() => {
        folderPressRef.current = null;
        beginDragOutOfFolder(pointerId, clientX, clientY, iconId, folderId, element);
      }, 500),
      pointerId,
      startX: clientX,
      startY: clientY,
    };
  }

  function handleFolderIconPointerMove(e: React.PointerEvent) {
    const press = folderPressRef.current;
    if (!press || press.pointerId !== e.pointerId) return;
    const dx = e.clientX - press.startX;
    const dy = e.clientY - press.startY;
    // 移动超过阈值当作翻页/滚动手势，放弃长按
    if (dx * dx + dy * dy > 100) cancelFolderIconPress();
  }

  /**
   * 面板成员被拖起：预先从文件夹里摘出（取消会还原），关面板，
   * 无缝移交给桌面拖拽引擎 —— 之后的移动/落格和普通图标一模一样。
   */
  function beginDragOutOfFolder(
    pointerId: number,
    x: number,
    y: number,
    iconId: DesktopIconId,
    folderId: string,
    element: HTMLElement
  ) {
    const folder = foldersRef.current[folderId];
    if (!folder || !folder.icons.includes(iconId)) return;
    setEditMode(true);
    try { navigator.vibrate?.(30); } catch { /* 不支持就算了 */ }
    const activePageKeys = getDesktopPageKeysForState(layoutRef.current, widgetsRef.current);
    const pageKey = activePageKeys[Math.min(currentPageIndexRef.current, activePageKeys.length - 1)] ?? "page1";
    // sourcePage 挂在当前页上只是占位；fromOutside 逻辑靠 sourceFolderId 分流
    startDragPending(pointerId, x, y, "icon", iconId, pageKey, element);
    const drag = editDragRef.current;
    if (!drag) return;
    drag.sourceFolderId = folderId;
    setFolders(current => ({
      ...current,
      [folderId]: { ...current[folderId], icons: current[folderId].icons.filter(id => id !== iconId) },
    }));
    setOpenFolderId(null);
    activateDragAt(pointerId, x, y);
  }

  function renameFolder(folderId: string, name: string) {
    const folder = foldersRef.current[folderId];
    if (!folder) return;
    const trimmed = name.trim().slice(0, 24) || "文件夹";
    if (trimmed === folder.name) return;
    const next = { ...foldersRef.current, [folderId]: { ...folder, name: trimmed } };
    setFolders(next);
    writeDesktopFolders(next);
  }

  function handleItemPointerDown(
    e: React.PointerEvent,
    itemType: "icon" | "widget",
    itemId: string,
    page: DragPageKey
  ) {
    if (shouldBypassDesktopItemPointerCapture(e.target)) return;

    let el = e.currentTarget as HTMLElement;
    // For widgets wrapped in display:contents div, target the widget-glass element
    if (itemType === "widget") {
      const inner = el.querySelector(".widget-glass") as HTMLElement;
      if (inner) el = inner;
    }
    // The dock lives OUTSIDE .phone-workspace, so its pointermove/up won't reach the
    // workspace handlers until activateDrag transfers capture. Capture to the dock
    // button now so movement is delivered (and can activate the drag) meanwhile.
    if (page === DOCK_PAGE_KEY) {
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    if (editMode) {
      // Start drag immediately in edit mode
      e.stopPropagation();
      e.preventDefault();
      startDragPending(e.pointerId, e.clientX, e.clientY, itemType, itemId, page, el);
      return;
    }
    // Prevent native context menu on long-press (e.g. "save image" on widgets with photos)
    e.preventDefault();
    // Start long-press timer (don't stopPropagation — swipe should still work)
    cancelLongPress();
    longPressRef.current = {
      timer: setTimeout(() => {
        longPressRef.current = null;
        setEditMode(true);
        try { navigator.vibrate?.(30); } catch {}
        startDragPending(e.pointerId, e.clientX, e.clientY, itemType, itemId, page, el);
      }, 500),
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      itemType,
      itemId,
      page,
      element: el,
    };
  }

  async function applyTheme(nextTheme: ThemeProfile): Promise<void> {
    const persisted = writeThemeProfile(nextTheme);
    setSavedTheme(persisted);
    setDraftTheme(persisted);
  }

  /**
   * Suspend real backdrop-filter blur on glass widgets for a short window while
   * the desktop is busy adding/dragging. The live blur is the dominant GPU cost
   * during reflow; we toggle a DOM attribute directly (no React state) so it
   * doesn't itself trigger a re-render, then let the blur snap back when idle.
   */
  function suspendGlass(): void {
    const el = shellRef.current;
    if (!el) return;
    el.setAttribute("data-glass-busy", "1");
    if (glassBusyTimerRef.current) window.clearTimeout(glassBusyTimerRef.current);
    glassBusyTimerRef.current = window.setTimeout(() => {
      shellRef.current?.removeAttribute("data-glass-busy");
      glassBusyTimerRef.current = 0;
    }, 360);
  }

  function handleWidgetsChange(next: WidgetInstance[]): void {
    suspendGlass();
    const currentLayout = layoutRef.current;
    const newLayout = cloneDesktopLayout(currentLayout, next);
    for (const pk of getDesktopPageKeysForState(newLayout, next)) {
      const pn = getDesktopPageNumber(pk) || 1;
      const newPW = next.filter(w => w.page === pn);
      const { placed, overflow } = displaceIconsForWidgets(newLayout[pk] ?? [], newPW);
      newLayout[pk] = placed;
      for (const ov of overflow) {
        placeIconOnAvailablePage(newLayout, next, ov, pn + 1);
      }
    }
    const trimmedLayout = trimEmptyTrailingPages(newLayout, next);
    const trimmedPageCount = getDesktopPageKeysForState(trimmedLayout, next).length;
    setWidgets(next);
    setLayout(trimmedLayout);
    setCurrentPageIndex((index) => Math.min(index, Math.max(0, trimmedPageCount - 1)));
  }

  function handleThemeDesktopChange(next: { widgets: WidgetInstance[]; iconLayout: DesktopLayout; dock?: DesktopIconId[]; folders?: DesktopFolderMap }): void {
    const normalizedWidgets = sanitizeWidgetsForLayout(next.iconLayout, next.widgets);
    // 对账快照：用户此刻拥有的全部图标（页面 ∪ dock ∪ 文件夹成员）。
    // 导入/恢复默认是整桌替换，替换完谁没了着落就补回页面——
    // 图标只许挪位置，不许凭空消失（曾经的坑：包里没带 dock/文件夹，
    // 被拖出 dock 的图标和折进文件夹的成员一导入就没了）。
    const ownedBefore = new Set<DesktopIconId>([
      ...getDesktopIconLayoutItems(layoutRef.current).map(ic => ic.id).filter(id => !isFolderIconId(id)),
      ...dockRef.current,
      ...Object.values(foldersRef.current).flatMap(f => f.icons),
    ]);
    // 新主题带文件夹表就用它（成员已按本机安装过滤）；旧包没有 = 无文件夹
    const nextFolders: DesktopFolderMap = next.folders ?? {};
    const folderMemberIds = new Set<DesktopIconId>(Object.values(nextFolders).flatMap(f => f.icons));
    // dock：恢复默认/新包传入的优先；旧包保留当前。新布局里明确摆放的
    // 和收进文件夹的图标从 dock 去重（一个图标只能存在于一处）。
    const placedIds = new Set<DesktopIconId>(getDesktopIconLayoutItems(next.iconLayout).map(ic => ic.id));
    const nextDock = normalizeDock(next.dock ?? dockRef.current).filter(id => !placedIds.has(id) && !folderMemberIds.has(id));
    const normalizedLayout = normalizeLayout(next.iconLayout, normalizedWidgets, new Set(nextDock), nextFolders);
    // 文件夹一致性收拾（空夹解散、成员与页面/dock 去重、无 tile 的夹补 tile）
    const sane = sanitizeDesktopFolders(nextFolders, normalizedLayout, nextDock, normalizedWidgets);
    // 损失对账：导入前拥有、导入后哪儿都不在的已知图标，就近铺回页面
    const placedAfter = new Set<DesktopIconId>([
      ...getDesktopIconLayoutItems(sane.layout).map(ic => ic.id),
      ...nextDock,
      ...Object.values(sane.folders).flatMap(f => f.icons),
    ]);
    for (const id of ownedBefore) {
      if (placedAfter.has(id)) continue;
      if (!(id in ICONS)) continue;
      placeIconOnAvailablePage(sane.layout, normalizedWidgets, { id, row: 1, col: 1 }, 1);
    }
    dockRef.current = nextDock;
    setDock(nextDock);
    writeDockLayout(nextDock);
    setFolders(sane.folders);
    writeDesktopFolders(sane.folders);
    setOpenFolderId(null);
    setWidgets(normalizedWidgets);
    setLayout(sane.layout);
    saveWidgets(normalizedWidgets);
    kvSet(ICON_LAYOUT_STORAGE_KEY, JSON.stringify(sane.layout));
  }

  handleThemeDesktopChangeRef.current = handleThemeDesktopChange;
  applyThemeRef.current = applyTheme;

  // 引用要保持稳定，否则 memo 过的 WidgetRenderer 每次桌面重渲染都会失效
  const handleWidgetConfigChange = useCallback((widgetId: string, config: Record<string, unknown>): void => {
    setWidgets((prev) => {
      const next = prev.map((w) =>
        w.id === widgetId ? { ...w, config: { ...w.config, ...config } } : w
      );
      saveWidgets(next);
      return next;
    });
  }, []);

  // 小卷（内置助手）写入组件/DIY 模板后通知桌面重新水合，实现实时热更新。
  // 拖拽进行中不能换底层数组（会打断 FLIP 和落点计算），先挂起，退出编辑模式后补一次。
  const mascotWidgetsDirtyRef = useRef(false);
  useEffect(() => {
    const reload = () => {
      if (editDragRef.current?.active || editDragRef.current?.pending) {
        mascotWidgetsDirtyRef.current = true;
        return;
      }
      setWidgets(loadWidgets());
    };
    window.addEventListener(DESKTOP_WIDGETS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(DESKTOP_WIDGETS_CHANGED_EVENT, reload);
  }, []);
  useEffect(() => {
    if (!editMode && mascotWidgetsDirtyRef.current) {
      mascotWidgetsDirtyRef.current = false;
      setWidgets(loadWidgets());
    }
  }, [editMode]);

  // DIY code 组件的长按发生在沙箱 iframe 里，宿主收不到指针事件；
  // 桥接脚本检测到长按后 postMessage，这里代为进入编辑态。
  // 进入编辑态后 iframe 会放弃指针事件（CSS），后续拖拽走宿主正常链路。
  useEffect(() => {
    function handleDiyLongPress(event: MessageEvent) {
      const data = event.data as { source?: unknown; type?: unknown; widgetId?: unknown } | null;
      if (!data || typeof data !== "object") return;
      if (data.source !== "ai-phone-diy-widget" || data.type !== "longPress") return;
      if (typeof data.widgetId !== "string") return;
      const targetWidget = widgetsRef.current.find((w) => w.id === data.widgetId);
      if (!targetWidget) return;
      try { navigator.vibrate?.(30); } catch { /* ignore */ }
      setWidgetContextTarget({ widget: targetWidget, anchor: { x: 0, y: 1 } });
    }
    window.addEventListener("message", handleDiyLongPress);
    return () => window.removeEventListener("message", handleDiyLongPress);
  }, []);

  useEffect(() => {
    if (activeApp) {
      return;
    }

    const grid = iconGridRef.current;
    if (!grid) {
      return;
    }

    let raf = 0;
    const readGridMetrics = () => {
      const gridEl = iconGridRef.current;
      if (!gridEl) {
        return;
      }

      const firstGlyph = gridEl.querySelector<HTMLElement>(".icon-glyph-box");
      if (firstGlyph) {
        const glyphRect = firstGlyph.getBoundingClientRect();
        if (glyphRect.width > 0) {
          const roundedIconWidth = Number(glyphRect.width.toFixed(2));
          setSlotIconWidth((prev) =>
            prev !== null && Math.abs(prev - roundedIconWidth) < 0.1 ? prev : roundedIconWidth
          );
        }
        if (glyphRect.height > 0) {
          const roundedIconHeight = Number(glyphRect.height.toFixed(2));
          setSlotIconHeight((prev) =>
            prev !== null && Math.abs(prev - roundedIconHeight) < 0.1 ? prev : roundedIconHeight
          );
        }
      }

      const computed = window.getComputedStyle(gridEl);
      const rowGap = Number.parseFloat(computed.rowGap || "0");
      /* rect 高度是 border-box（含 padding），网格行轨道只占内容盒；
         padding-bottom（--home-grid-bottom-trim）不减掉会让 --slot-row-step
         虚高 padding/6，跨行组件随之比图标行低。 */
      const padY =
        (Number.parseFloat(computed.paddingTop || "0") || 0) +
        (Number.parseFloat(computed.paddingBottom || "0") || 0);
      const gridHeight = gridEl.getBoundingClientRect().height - padY;
      const rowHeight = (gridHeight - (GRID_ROWS - 1) * rowGap) / GRID_ROWS;
      const nextRowStep = rowHeight + rowGap;
      if (nextRowStep <= 0) {
        return;
      }
      const roundedRowStep = Number(nextRowStep.toFixed(2));
      setSlotRowStep((prev) =>
        prev !== null && Math.abs(prev - roundedRowStep) < 0.1 ? prev : roundedRowStep
      );
    };

    raf = window.requestAnimationFrame(readGridMetrics);

    const onResize = () => {
      window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(readGridMetrics);
    };
    window.addEventListener("resize", onResize);

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
          window.cancelAnimationFrame(raf);
          raf = window.requestAnimationFrame(readGridMetrics);
        })
        : null;
    observer?.observe(grid);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, [activeApp, currentPage, currentPageIndex, currentIcons.length, currentPageWidgets.length]);

  const getSwipePageWidth = useCallback(() => {
    return swipeLayerRef.current?.getBoundingClientRect().width || shellRef.current?.getBoundingClientRect().width || 390;
  }, []);

  // Live finger offset while dragging — a transient CSS var so moving doesn't
  // re-render. Releasing sets it back to 0 and the CSS transition settles the page.
  const setSwipeDrag = useCallback((px: number) => {
    swipeLayerRef.current?.style.setProperty("--swipe-drag", `${px}px`);
  }, []);

  const handleSwipeStart = useCallback((e: React.PointerEvent) => {
    if (activeApp) return;
    if (editMode && editDragRef.current) return;
    // Track tap on empty for "exit edit" detection
    if (editMode) {
      editTapRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
    }
    // Start swipe tracking (works in both normal and edit mode)
    const s = swipeRef.current;
    s.startX = e.clientX;
    s.startY = e.clientY;
    s.deltaX = 0;
    s.locked = null;
    s.pointerId = e.pointerId;
    // Suppress the settle transition for 1:1 finger tracking while dragging.
    swipeLayerRef.current?.classList.add("phone-swipe-dragging");
  }, [activeApp, editMode]);

  // ── 状态栏颜色自适应：检测当前背景亮度 ──
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;

    let debounceTimer: ReturnType<typeof setTimeout>;
    const detect = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => updateStatusBarTone(shell, activeApp), 120);
    };

    // 初始检测（延迟让 app 渲染完毕）
    detect();

    // 监听 workspace 内 DOM 变化（如：进入聊天室、切换子页面）
    // 修复：仅当进入 App 时才监听，防止桌面组件（如时钟秒针更新）疯狂触发画布亮度计算导致严重发烫
    let observer: MutationObserver | null = null;
    if (activeApp !== null) {
      const workspace = shell.querySelector(".phone-workspace");
      if (workspace) {
        observer = new MutationObserver(detect);
        observer.observe(workspace, { childList: true, subtree: true });
      }
    }

    return () => {
      clearTimeout(debounceTimer);
      observer?.disconnect();
    };
  }, [
    activeApp,
    draftTheme.wallpaperBlur,
    draftTheme.wallpaperOpacity,
    draftTheme.wallpaperScale,
    draftTheme.wallpaperX,
    draftTheme.wallpaperY,
    wallpaperDataUrl,
  ]);

  const handleSwipeMove = useCallback((e: React.PointerEvent) => {
    // ── Long-press cancellation ──
    const lp = longPressRef.current;
    if (lp && lp.pointerId === e.pointerId) {
      const dx2 = e.clientX - lp.startX;
      const dy2 = e.clientY - lp.startY;
      if (dx2 * dx2 + dy2 * dy2 > 100) cancelLongPress();
    }

    // ── Edit mode drag ──
    const drag = editDragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      if (drag.pending) {
        const ddx = e.clientX - drag.startX;
        const ddy = e.clientY - drag.startY;
        if (ddx * ddx + ddy * ddy > 9) activateDrag(e);
        return;
      }
      if (drag.active) {
        updateGhostPos(e.clientX, e.clientY);
        updateDropTargetFromPointer(e.clientX, e.clientY);
        checkEdgeSwitch(e.clientX);
        return;
      }
    }

    // Edit mode: cancel empty-tap if moved
    if (editMode) {
      const tap = editTapRef.current;
      if (tap && tap.pointerId === e.pointerId) {
        const tdx = e.clientX - tap.x;
        const tdy = e.clientY - tap.y;
        if (tdx * tdx + tdy * tdy > 100) editTapRef.current = null;
      }
      // Fall through to swipe handling (allow page swipe in edit mode)
    }

    // ── Normal swipe ──
    const s = swipeRef.current;
    if (s.pointerId === null || s.pointerId !== e.pointerId) return;

    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;

    if (s.locked === null) {
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
        s.locked = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
        if (s.locked === "x") {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }
      } else {
        return;
      }
    }

    if (s.locked !== "x") return;

    // Compute the pixel position from the committed page + finger delta, with
    // rubber-banding past the first/last page, then express it as an offset from
    // the current page's base (= the --swipe-drag CSS var).
    const pageWidth = getSwipePageWidth();
    const page = currentPageIndexRef.current;
    let translateX = -page * pageWidth + dx;
    const minTranslateX = -Math.max(0, pageCount - 1) * pageWidth;
    if (translateX > 0) translateX *= 0.25;
    if (translateX < minTranslateX) translateX = minTranslateX + (translateX - minTranslateX) * 0.25;

    s.deltaX = dx;
    setSwipeDrag(translateX + page * pageWidth);
  }, [editMode, getSwipePageWidth, pageCount, setSwipeDrag]);

  const handleSwipeEnd = useCallback((e: React.PointerEvent) => {
    // Clear long-press
    cancelLongPress();
    // Pointer is up → never keep the transition suppressed, whatever branch we take.
    swipeLayerRef.current?.classList.remove("phone-swipe-dragging");

    // ── Edit mode drag end ──
    const drag = editDragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      commitDrop();
      return;
    }

    // Edit mode: tap on empty → exit edit mode (only if no swipe happened)
    if (editMode) {
      const tap = editTapRef.current;
      if (tap && tap.pointerId === e.pointerId) {
        exitEditMode();
        editTapRef.current = null;
        // Also clean up swipe state
        swipeRef.current.pointerId = null;
        return;
      }
      editTapRef.current = null;
      // Fall through to swipe end handling
    }

    // ── Normal swipe end ──
    const s = swipeRef.current;
    if (s.pointerId === null || s.pointerId !== e.pointerId) return;
    s.pointerId = null;

    const dx = s.deltaX;
    s.deltaX = 0;
    const pageWidth = getSwipePageWidth();
    const swipeThreshold = Math.max(SWIPE_MIN_THRESHOLD, pageWidth * SWIPE_THRESHOLD_RATIO);

    const page = currentPageIndexRef.current;
    let targetPageIndex = page;
    if (Math.abs(dx) > swipeThreshold) {
      targetPageIndex = Math.min(Math.max(0, pageCount - 1), Math.max(0, page + (dx < 0 ? 1 : -1)));
    }

    // Re-enable the transition, clear the finger offset, and commit the page.
    // currentPageIndex is the single source of truth → CSS settles to it, no race.
    swipeLayerRef.current?.classList.remove("phone-swipe-dragging");
    setSwipeDrag(0);
    if (targetPageIndex !== page) setCurrentPageIndex(targetPageIndex);
  }, [editMode, getSwipePageWidth, pageCount, setSwipeDrag]);

  function renderAppBody() {
    if (!activeApp || !activeIcon) {
      return null;
    }

    if (activeApp === "chat") {
      return (
        <PhoneChatApp
          onClose={() => {
            setActiveApp(null);
            setActiveChatSession(null);
            setChatInitSessionId(null);
          }}
          initialSessionId={chatInitSessionId}
          onSessionChange={setActiveChatSession}
        />
      );
    }

    if (activeApp === "theme") {
      return (
        <PhoneThemeApp
          draft={draftTheme}
          onDraftChange={setDraftTheme}
          onApply={applyTheme}
          onClose={() => setActiveApp(null)}
          onNotice={setNotice}
          widgets={widgets}
          onDesktopThemeChange={handleThemeDesktopChange}
          pageIcons={layout}
          wallpaperStyle={wallpaperStyle}
        />
      );
    }

    if (activeApp === "settings") {
      return (
        <PhoneSettingsApp
          onClose={() => setActiveApp(null)}
          onNotice={setNotice}
        />
      );
    }

    if (activeApp === "resources") {
      return (
        <PhoneResourcesApp
          onClose={() => setActiveApp(null)}
          onNotice={setNotice}
          initialPage={resourcesInitialPage}
        />
      );
    }

    if (activeApp === "worldbook_app") {
      return <PhoneRulesApp fixedTab="worldbook" onClose={() => setActiveApp(null)} />;
    }

    if (activeApp === "presets_app") {
      return <PhoneRulesApp fixedTab="presets" onClose={() => setActiveApp(null)} />;
    }

    if (activeApp === "regex_app") {
      return <PhoneRulesApp fixedTab="regex" onClose={() => setActiveApp(null)} />;
    }

    const registeredApp = getRegisteredApp(activeApp);
    if (registeredApp) {
      const AppComponent = registeredApp.Component;
      return (
        <AppComponent
          onClose={handleCloseActiveApp}
          onNotice={setNotice}
          navigationParams={activeAppParams}
        />
      );
    }

    return activeApp in ICONS
      ? <PhonePlaceholderApp icon={ICONS[activeApp as IconId]} onClose={() => setActiveApp(null)} />
      : null;
  }

  return (
    <>
      <section
        className="phone-shell-wrap"
        style={{
          ...phoneThemeStyle,
          "--status-bar-drop": `${draftTheme.statusBarDropPx ?? 0}px`
        } as React.CSSProperties}
        data-hide-top-bar={draftTheme.hideTopBar ? "1" : "0"}
        data-borderless={draftTheme.hidePhoneBezel ? "1" : "0"}
      >
        {/* User's global custom CSS is injected via useEffect into document.head */}
        <div className="phone-case">
          <div className="phone-frame">
            <div
              ref={shellRef}
              className={activeApp ? "phone-shell app-open-shell" : "phone-shell"}
              data-ui="phone-screen"
              data-active-app={activeApp || ""}
              data-app={activeApp || ""}
              data-shadows={Number(draftTheme.cssOverrides["--desktop-global-shadow"] ?? (draftTheme.enableGlobalShadows ? "0.5" : "0")) > 0 ? "on" : "off"}
              data-icon-effect={draftTheme.iconTexture || iconEffect}
              data-dock-style={draftTheme.dockStyle || "liquid-glass"}
              data-show-app-names={draftTheme.showAppNames === false ? "0" : "1"}
              data-folder-close-btn={draftTheme.folderCloseButton ? "1" : "0"}
              data-has-icon-tint={draftTheme.desktopIconTint ? "1" : "0"}
              data-widget-effect={widgetEffect}
              data-glass-pass={glassPaintPass % 2}
              data-borders={draftTheme.enableGlobalBorder ? "on" : "off"}
              style={{
                "--user-border-color": draftTheme.globalBorderColor,
                "--desktop-outline-color": resolvedOutlineColor,
                "--custom-global-stroke": draftTheme.cssOverrides["--desktop-icon-stroke"] || "2.0",
                "--desktop-outline-width": resolvedOutlineWidth,
                "--desktop-outline-opacity": draftTheme.cssOverrides["--desktop-outline-opacity"] || "1",
                "--desktop-shadow-strength": draftTheme.cssOverrides["--desktop-global-shadow"] ?? (draftTheme.enableGlobalShadows ? "0.5" : "0"),
                "--safehouse-icon-size": `${draftTheme.iconSize ?? 50}px`,
                "--safehouse-icon-radius": `${draftTheme.iconTextureRadius ?? 16}px`,
                "--safehouse-icon-opacity": String((draftTheme.iconTextureOpacity ?? 100) / 100),
                "--safehouse-icon-shadow": String((draftTheme.iconTextureShadow ?? 50) / 100),
                "--safehouse-label-color": draftTheme.desktopLabelColor || "#ffffff",
                "--safehouse-icon-tint": draftTheme.desktopIconTint || "",
                ...(draftTheme.uiScale && draftTheme.uiScale !== 100 ? { zoom: `${draftTheme.uiScale}%` } : {}),
              } as React.CSSProperties}
            >
              <div className="phone-wallpaper" style={wallpaperStyle} />

              <header className="phone-status-bar">
                <StatusClock />
                <div className="status-island" />
                <div className="status-right" aria-hidden>
                  <svg viewBox="0 0 72 51" className="status-signal" fill="currentColor">
                    <path d="M11.6,41.9c0,1.4,0,2.8,0,4.3c0,2.3-1.4,3.7-3.6,3.8c-1.5,0.1-3,0.1-4.4,0c-1.9-0.1-3.2-1.2-3.4-3c-0.3-3.4-0.2-6.8,0-10.1c0.1-1.8,1.5-3,3.3-3.1c1.5-0.1,3-0.1,4.4,0c2.2,0.1,3.6,1.5,3.7,3.8C11.6,39,11.6,40.5,11.6,41.9z" />
                    <path d="M31.7,36.9c0,2.8,0,5.7,0,8.5c0,3.5-1.1,4.6-4.5,4.6c-1.2,0-2.4,0-3.6,0c-2-0.1-3.4-1.5-3.4-3.4c-0.1-6.5-0.1-13,0-19.6c0-1.9,1.6-3.4,3.6-3.5c1.4-0.1,2.7,0,4.1,0c2.3,0.1,3.8,1.4,3.8,3.8C31.8,30.5,31.7,33.7,31.7,36.9z" />
                    <path d="M40.4,30.3c0-5,0-10.1,0-15.1c0-3,1.2-4.2,4.2-4.2c1,0,2,0,3,0c2.9,0,4.2,1.4,4.2,4.2c0,9,0,17.9,0,26.9c0,1.4,0,2.7,0,4.1c0,2.3-1.4,3.8-3.7,3.8c-1.3,0-2.6,0-3.9,0c-2.5-0.1-3.8-1.3-3.8-3.9C40.4,40.9,40.4,35.6,40.4,30.3z" />
                    <path d="M72,25.7c0,6.6,0,13.3,0,19.9c0,3.2-1.2,4.4-4.4,4.4c-1.1,0-2.3,0-3.4,0c-2.3-0.1-3.7-1.4-3.8-3.8c0-2.9,0-5.8,0-8.7c0-10.6,0-21.2,0-31.8c0-3.3,1.2-4.5,4.5-4.5c0.9,0,1.8,0,2.7,0c3.1,0,4.4,1.3,4.4,4.5C72,12.3,72,19,72,25.7z" />
                  </svg>
                  <svg viewBox="98 0 67 51" className="status-wifi" fill="currentColor">
                    <path d="M134.6,0c9.8,0.1,20.4,4.8,29.2,13.7c1.6,1.6,1.6,2.1,0,3.8c-0.8,0.8-1.6,1.6-2.3,2.5c-1.1,1.3-2.1,1.2-3.3,0c-3.5-3.7-7.6-6.5-12.3-8.6c-13-5.6-28.3-2.7-38.7,7.3c-0.5,0.5-0.9,0.9-1.4,1.4c-1,1.1-2,1.1-3-0.1c-0.9-1.1-2-2-3-3.1c-0.9-0.9-0.9-1.8,0-2.8C107.7,5.4,119.9,0,134.6,0z" />
                    <path d="M132.1,13.9c8.9,0.2,16.5,3.5,22.8,9.8c1.1,1.1,1.1,2.1,0,3.2c-0.9,0.9-1.8,1.9-2.7,2.8c-1.1,1.2-2,1.1-3.1,0c-3.9-3.9-8.6-6.3-14.1-6.9c-7.5-0.9-13.9,1.5-19.4,6.5c-1.9,1.8-2.1,1.8-3.9,0c-0.8-0.8-1.6-1.7-2.5-2.6c-1.1-1-1-2,0-3C115.5,17.5,123.1,14.1,132.1,13.9z" />
                    <path d="M131.9,27.8c5.4,0.1,9.8,2,13.6,5.5c1.1,1,1.2,2,0.1,3c-0.9,0.9-1.9,1.8-2.7,2.8c-1.1,1.4-2.1,1.3-3.4,0.2c-3.6-3-7.7-3.7-12.1-1.9c-1.3,0.5-2.4,1.3-3.4,2.2c-0.9,0.8-1.8,0.9-2.6-0.1c-1.1-1.1-2.1-2.2-3.2-3.3c-0.9-1-0.8-1.8,0.1-2.8C122.2,29.8,126.8,27.9,131.9,27.8z" />
                    <path d="M132,41.6c1.8,0,3.5,0.5,5,1.6c0.9,0.6,1.1,1.3,0.2,2.2c-1.5,1.5-2.9,2.9-4.4,4.4c-0.7,0.7-1.2,0.6-1.8,0c-1.5-1.6-2.9-3.1-4.4-4.6c-0.7-0.8-0.5-1.3,0.2-1.9C128.4,42.1,130.1,41.5,132,41.6z" />
                  </svg>
                  <svg viewBox="0 0 26 12" className="status-battery" fill="currentColor">
                    <rect x="0.5" y="0.5" width="22" height="11" rx="2.6" fill="none" stroke="currentColor" strokeOpacity="0.42" strokeWidth="1" />
                    <rect x="22.7" y="4" width="1.8" height="4" rx="0.7" opacity="0.42" />
                    <rect x="2" y="2" width="14" height="8" rx="1.5" />
                  </svg>
                </div>
              </header>

              {notice ? (
                <aside className="phone-shell-notice" role="status" aria-live="polite">
                  {notice}
                </aside>
              ) : null}

              {achievementToast ? (
                <div
                  onClick={() => {
                    setAchievementToast(null);
                  }}
                  style={{
                    position: "absolute",
                    top: "calc(var(--page-header-safe-top, 48px) + 8px)",
                    left: 14,
                    right: 14,
                    zIndex: 960,
                    borderRadius: 18,
                    padding: "11px 14px",
                    background: "linear-gradient(135deg, rgba(255,250,245,0.96), rgba(252,238,240,0.96))",
                    border: "1px solid rgba(196,139,146,0.45)",
                    boxShadow: "0 12px 30px rgba(110,59,67,0.18)",
                    backdropFilter: "blur(14px)",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#b97a82", letterSpacing: "0.06em" }}>
                    🏆 解锁剧情成就 · {achievementToast.characterName}
                  </div>
                  <div style={{ fontSize: 14.5, fontWeight: 700, color: "#3f3430", marginTop: 2 }}>
                    {achievementToast.title}
                  </div>
                  {achievementToast.desc ? (
                    <div style={{ fontSize: 11.5, color: "#7d6f68", marginTop: 2, lineHeight: 1.4 }}>
                      {achievementToast.desc}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {chatMessageNotice ? (
                <button
                  type="button"
                  className="chat-message-notice-bar"
                  style={{
                    transform: noticeDragY ? `translateY(${noticeDragY}px)` : undefined,
                    opacity: noticeDragY < 0 ? Math.max(0, 1 + noticeDragY / 160) : 1,
                    transition: noticeDragRef.current.dragging ? "none" : "transform 180ms ease, opacity 180ms ease",
                    touchAction: "none",
                  }}
                  onPointerDown={handleNoticePointerDown}
                  onPointerMove={handleNoticePointerMove}
                  onPointerUp={handleNoticePointerUp}
                  onPointerCancel={handleNoticePointerUp}
                  onClick={handleNoticeClick}
                  aria-label={`查看 ${chatMessageNotice.title} 的新消息`}
                >
                  <div className="chat-message-notice-info">
                    {chatMessageNotice.avatar ? (
                      <img src={chatMessageNotice.avatar} alt="" className="chat-message-notice-avatar" />
                    ) : (
                      <span className="chat-message-notice-avatar chat-message-notice-avatar-fallback">
                        {chatMessageNotice.title[0] || "消"}
                      </span>
                    )}
                    <div className="chat-message-notice-text">
                      <span className="chat-message-notice-name">{chatMessageNotice.title}</span>
                      <span className="chat-message-notice-body">{chatMessageNotice.body}</span>
                    </div>
                  </div>
                  <span className="chat-message-notice-action">查看</span>
                </button>
              ) : null}

              {/* Music custom CSS — injected at shell level so it persists across apps */}
              {musicCustomCss && <style dangerouslySetInnerHTML={{ __html: musicCustomCss }} />}

              {/* Music overlays are isolated so playback progress does not rerender the desktop shell. */}
              <MusicShellOverlays
                activeApp={activeApp}
                onControllerChange={handleMusicOverlayControllerChange}
              />

              {/* Mini chat window — persists across music pages */}
              <AppChunkBoundary>
              <Suspense fallback={null}>
              <MiniAppWindow
                title="聊天"
                visible={showMiniChat}
                onClose={handleMiniChatClose}
                onExpand={handleMiniChatExpand}
              >
                {/* 只在浮窗显示时挂载聊天 App。
                    以前 MiniAppWindow 无条件渲染 children，于是整个聊天 App（含会话列表、
                    已打开的聊天室、数据库水合与四个全局事件订阅）从启动起就有一份藏在这个
                    display:none 的壳里；展开成全屏后又会挂第二份，两份同时活着。
                    关闭时传入上次的会话 id，重新打开仍回到原来的对话。 */}
                {showMiniChat && (
                  <PhoneChatApp
                    onClose={handleMiniChatClose}
                    initialSessionId={miniSharePayload ? null : (miniSessionRef.current?.id ?? null)}
                    onSessionChange={handleMiniChatSessionChange}
                    sharePayload={miniSharePayload}
                    onShareDone={handleMiniShareDone}
                  />
                )}
              </MiniAppWindow>
              </Suspense>
              </AppChunkBoundary>

              <div
                ref={workspaceRef}
                className={
                  activeApp
                    ? "phone-workspace app-open"
                    : editMode
                      ? "phone-workspace edit-mode"
                      : "phone-workspace"
                }
                style={{
                  touchAction: activeApp ? undefined : editMode ? "none" : "pan-y",
                  ...(!desktopReady && !activeApp ? { visibility: "hidden" } : {}),
                }}
                onPointerDown={handleSwipeStart}
                onPointerMove={handleSwipeMove}
                onPointerUp={handleSwipeEnd}
                onPointerCancel={handleSwipeEnd}
              >
                {/* Edit mode Done button */}
                {editMode && !activeApp && (
                  <>
                    <button type="button" className="edit-mode-edit" style={{ left: 16 }} onPointerDown={e => e.stopPropagation()} onClick={() => { setShowWidgetPicker(true); setShowDesktopCustomizer(false); }}>
                      添加
                    </button>
                    <button type="button" className="edit-mode-edit" style={{ left: "50%", transform: "translateX(-50%)" }} onPointerDown={e => e.stopPropagation()} onClick={() => { setShowDesktopCustomizer(true); setShowWidgetPicker(false); }}>
                      装扮
                    </button>
                    <button type="button" className="edit-mode-done" onClick={exitEditMode}>
                      完成
                    </button>
                  </>
                )}

                {/* 桌面常驻挂载：App 打开时只 display:none 隐藏，不卸载。
                    若按 {!activeApp} 卸载重挂，整套图标/小组件/头像图在回桌面瞬间
                    重建+图片重解码+玻璃层重合成——数据多时就是"闪一下再慢慢恢复"。
                    display:contents 下子节点仍作为 phone-workspace 的直接 flex 子项布局。 */}
                <div style={activeApp ? { display: "none" } : { display: "contents" }}>
                  <div
                      ref={swipeLayerRef}
                      className="phone-swipe-layer"
                      style={{ "--swipe-page": boundedCurrentPageIndex } as CSSProperties}
                    >
                      {pageKeys.map((pageKey, pageIndex) => {
                        const pageNum = getDesktopPageNumber(pageKey) || pageIndex + 1;
                        const pageIcons = layout[pageKey] ?? [];
                        const pageWidgets = widgets.filter((w) => w.page === pageNum);
                        const pageIconPositions = computeIconPositions(pageIcons, pageWidgets);

                        return (
                          <section
                            key={pageKey}
                            ref={(el) => {
                              gridRefs.current[pageKey] = el;
                              if (pageIndex === 0) iconGridRef.current = el;
                            }}
                            className={`icon-grid icon-grid-explicit icon-grid-${pageKey}`}
                            aria-label={pageIndex === 0 ? TEXT.ariaDesktopIcons : undefined}
                            style={
                              slotIconWidth || slotIconHeight || slotRowStep
                                ? ({
                                  ...(slotIconWidth ? { "--slot-icon-width": `${slotIconWidth}px` } : {}),
                                  ...(slotIconHeight ? { "--slot-icon-height": `${slotIconHeight}px` } : {}),
                                  ...(slotRowStep ? { "--slot-row-step": `${slotRowStep}px` } : {})
                                } as CSSProperties)
                                : undefined
                            }
                          >
                            {/* Render widgets for this page */}
                            {pageWidgets.map((widget) => {
                              const wDragging = dragItem?.type === "widget" && dragItem.id === widget.id;
                              return (
                                <div
                                  key={`${widget.id}-${diyRenderVersion}`}
                                  className={wDragging ? "widget-drag-wrap dragging" : "widget-drag-wrap"}
                                  onPointerDownCapture={(e) => handleItemPointerDown(e, "widget", widget.id, pageKey)}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setWidgetContextTarget({ widget, anchor: { x: e.clientX, y: e.clientY } });
                                  }}
                                >
                                  <WidgetRenderer widget={widget} onConfigChange={handleWidgetConfigChange} />
                                  {editMode && !wDragging && (
                                    <button
                                      type="button"
                                      className="widget-delete-btn"
                                      style={{
                                        gridRow: widget.row,
                                        gridColumn: `${widget.col + WIDGET_SIZE_CELLS[widget.size][1] - 1}`,
                                      }}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleWidgetsChange(widgetsRef.current.filter((w) => w.id !== widget.id));
                                      }}
                                      aria-label="删除组件"
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              );
                            })}

                            {/* Drop target indicator */}
                            {editMode && dropTarget && dropTarget.page === pageKey && (() => {
                              if (dragItem?.type === "widget") {
                                const w = widgets.find((ww) => ww.id === dragItem.id);
                                if (!w) return null;
                                const [wr, wc] = WIDGET_SIZE_CELLS[w.size];
                                return (
                                  <div
                                    className={`drop-indicator widget-${w.size}`}
                                    style={{
                                      gridRow: `${dropTarget.row} / span ${wr}`,
                                      gridColumn: `${dropTarget.col} / span ${wc}`,
                                      justifySelf: "start",
                                      alignSelf: "start",
                                      marginLeft: "var(--slot-icon-offset-x)",
                                    }}
                                  />
                                );
                              }
                              return (
                                <div
                                  className="drop-indicator"
                                  style={{ gridRow: dropTarget.row, gridColumn: dropTarget.col }}
                                />
                              );
                            })()}

                            {/* Render icons with explicit positions for this page */}
                            {pageIcons.map((iconPos) => {
                              const iconId = iconPos.id;
                              const pos = pageIconPositions.get(iconId);
                              if (!pos) return null;
                              const isDragging = dragItem?.type === "icon" && dragItem.id === iconId;
                              const isMergeTarget = mergeTargetId === iconId;
                              const itemClass = `icon-item${isDragging ? " dragging" : ""}${isMergeTarget ? " merge-target" : ""}`;
                              if (isFolderIconId(iconId)) {
                                const folder = folders[iconId];
                                if (!folder) return null;
                                return (
                                  <button
                                    key={iconId}
                                    data-flip-id={`icon:${iconId}`}
                                    className={itemClass}
                                    style={{ gridRow: pos.row, gridColumn: pos.col }}
                                    onClick={() => { if (!editMode) { setFolderPageIndex(0); setOpenFolderId(iconId); } }}
                                    onPointerDown={(e) => handleItemPointerDown(e, "icon", iconId, pageKey)}
                                  >
                                    <span className="icon-glyph-box folder-glyph-box" aria-hidden>
                                      <span className="folder-mini-grid">
                                        {folder.icons.slice(0, 4).map(memberId => renderFolderMini(memberId))}
                                      </span>
                                    </span>
                                    <span className="icon-label">{folder.name}</span>
                                  </button>
                                );
                              }
                              const icon = getDesktopIconMeta(iconId);
                              if (!icon) return null;
                              const builtinIconId = icon.id as IconId;
                              const iconSkinId = activeIconSkins[iconId];
                              const iconSkinUrl = iconSkinId ? themeAssets[iconSkinId] ?? null : null;
                              const hasImageIcon = Boolean(iconSkinUrl);
                              return (
                                <button
                                  key={iconId}
                                  data-flip-id={`icon:${iconId}`}
                                  className={itemClass}
                                  style={{ gridRow: pos.row, gridColumn: pos.col }}
                                  onClick={() => { if (!editMode) openApp(iconId); }}
                                  onPointerDown={(e) => handleItemPointerDown(e, "icon", iconId, pageKey)}
                                >
                                  <span
                                    className={hasImageIcon ? "icon-glyph-box icon-glyph-box-skin" : "icon-glyph-box"}
                                    style={hasImageIcon ? undefined : { "--icon-tone": icon.tone } as React.CSSProperties}
                                    aria-hidden
                                  >
                                    {iconSkinUrl ? (
                                      <span
                                        className="icon-skin-layer"
                                        style={{ backgroundImage: `url("${iconSkinUrl}")` }}
                                      />
                                    ) : null}
                                    <IconGlyph
                                      id={builtinIconId}
                                      className={
                                        builtinIconId === "music"
                                          ? iconSkinUrl
                                            ? "icon-glyph icon-glyph-music icon-glyph-hidden"
                                            : "icon-glyph icon-glyph-music"
                                          : iconSkinUrl
                                            ? "icon-glyph icon-glyph-hidden"
                                            : "icon-glyph"
                                      }
                                    />
                                  </span>
                                  <span className="icon-label">{icon.label}</span>
                                </button>
                              );
                            })}
                          </section>
                        );
                      })}
                    </div>

                    <div className="page-controls">
                      {pageKeys.map((pageKey, pageIndex) => (
                        <button
                          key={pageKey}
                          type="button"
                          className={boundedCurrentPageIndex === pageIndex ? "dot active dot-btn" : "dot dot-btn"}
                          aria-label={`第${pageIndex + 1}页`}
                          onClick={() => setCurrentPageIndex(pageIndex)}
                        />
                      ))}
                    </div>
                </div>
                {activeApp && (
                  <>
                    <section className="phone-app-pane">
                      <AppChunkBoundary onClose={() => setActiveApp(null)}>
                        <Suspense fallback={null}>{renderAppBody()}</Suspense>
                      </AppChunkBoundary>
                    </section>
                  </>
                )}
              </div>

              {/* Dock 同样常驻：App 开着时仅隐藏，回桌面不重建图标 */}
              <footer
                  ref={dockElRef}
                  className={editMode && !activeApp ? "dock edit-mode" : "dock"}
                  {...(dockSkinUrl ? { "data-skinned": "" } : {})}
                  style={{ display: activeApp ? "none" : undefined, "--dock-count": Math.max(1, dock.length) } as CSSProperties}
                  onPointerMove={handleSwipeMove}
                  onPointerUp={handleSwipeEnd}
                  onPointerCancel={handleSwipeEnd}
                >
                  {dockSkinUrl && (
                    <span className="dock-skin-layer" style={{ backgroundImage: `url("${dockSkinUrl}")` }} />
                  )}
                  {dock.map((iconId) => {
                    const icon = getDesktopIconMeta(iconId);
                    if (!icon) return null;
                    const builtinIconId = icon.id as IconId;
                    const iconSkinId = activeIconSkins[iconId];
                    const iconSkinUrl = iconSkinId ? themeAssets[iconSkinId] ?? null : null;
                    const hasImageIcon = Boolean(iconSkinUrl);
                    const isDragging = dragItem?.type === "icon" && dragItem.id === iconId;
                    return (
                      <button
                        key={iconId}
                        type="button"
                        data-flip-id={`icon:${iconId}`}
                        className={isDragging ? "dock-item dragging" : "dock-item"}
                        onClick={() => { if (!editMode) openApp(iconId); }}
                        onPointerDown={(e) => handleItemPointerDown(e, "icon", iconId, DOCK_PAGE_KEY)}
                      >
                        <span
                          className={
                            hasImageIcon
                              ? "icon-glyph-box dock-glyph-box icon-glyph-box-skin"
                              : "icon-glyph-box dock-glyph-box"
                          }
                          style={hasImageIcon ? undefined : { "--icon-tone": icon.tone } as React.CSSProperties}
                          aria-hidden
                        >
                          {iconSkinUrl ? (
                            <span className="icon-skin-layer" style={{ backgroundImage: `url("${iconSkinUrl}")` }} />
                          ) : null}
                          <IconGlyph
                            id={builtinIconId}
                            className={
                              builtinIconId === "music"
                                ? iconSkinUrl
                                  ? "icon-glyph icon-glyph-music icon-glyph-hidden"
                                  : "icon-glyph icon-glyph-music"
                                : iconSkinUrl
                                  ? "icon-glyph icon-glyph-hidden"
                                  : "icon-glyph"
                            }
                          />
                        </span>
                        <span className="icon-label">{icon.label}</span>
                      </button>
                    );
                  })}
                </footer>
              <DebugPromptGate />
              <QuickActionFloat />

              {/* Widget Picker Bottom Sheet */}
              {showWidgetPicker && (
                <div className="widget-picker-sheet" onClick={e => e.stopPropagation()}>
                  <div className="wm-header" style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="ts-16 font-medium text-[var(--c-text-title)] flex items-center gap-2">
                      <LayoutGrid size={18} /> 添加组件
                    </span>
                    <button className="ui-bare-btn text-[var(--c-icon)]" onClick={() => setShowWidgetPicker(false)}>✕</button>
                  </div>

                  <div className="px-4 py-3 flex gap-2 w-full">
                    {[
                      { id: "standard", label: "全局套件" },
                      { id: "freestyle", label: "自由艺术" },
                    ].map(tab => (
                      <button
                        key={tab.id}
                        onClick={() => setWidgetPickerTab(tab.id as "standard" | "freestyle")}
                        className={`flex-1 flex justify-center py-1.5 rounded-full text-[calc(13px*var(--app-text-scale,1))] font-medium transition-colors ${widgetPickerTab === tab.id ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-600'}`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="wm-catalog-list" style={{ overflow: "auto", maxHeight: "calc(65vh - 120px)", paddingTop: 10 }}>
                    {widgetPickerTab === "standard" && mergedCatalog.filter(e => e.track !== "freestyle").map(entry => {
                      const sizeClass = `wm-cat-size-${entry.size}`;
                      const dummyWidget: WidgetInstance = { id: `pick-${entry.type}`, type: entry.type, size: entry.size, page: 1, row: 1, col: 1 };
                      return (
                        <div
                          key={entry.type}
                          className={`wm-cat-item ${sizeClass}`}
                          role="button"
                          onClick={() => {
                            const page = currentPage;
                            const pageKey = currentPageKey;
                            const currentWidgets = widgetsRef.current;
                            const grid = buildOccupancyGrid(layoutRef.current[pageKey] ?? [], currentWidgets, page);
                            let placed = false;
                            for (let r = 1; r <= GRID_ROWS && !placed; r++) {
                              for (let c = 1; c <= GRID_COLS && !placed; c++) {
                                if (canPlaceWidget(grid, entry.size, r, c)) {
                                  const next = placeWidget(currentWidgets, { type: entry.type, size: entry.size, page, row: r, col: c });
                                  handleWidgetsChange(next);
                                  placed = true;
                                }
                              }
                            }
                            if (!placed) setNotice("当前页面没有足够空间");
                            setShowWidgetPicker(false);
                          }}
                        >
                          <WidgetRenderer widget={dummyWidget} preview />
                          <span className="wm-cat-name">{entry.name}</span>
                        </div>
                      );
                    })}
                    
                    {widgetPickerTab === "freestyle" && mergedCatalog.filter(e => e.track === "freestyle").map(entry => {
                      const sizeClass = `wm-cat-size-${entry.size}`;
                      const dummyWidget: WidgetInstance = { id: `pick-${entry.type}`, type: entry.type, size: entry.size, page: 1, row: 1, col: 1 };
                      const isDIY = entry.type.startsWith("diy-");
                      return (
                        <div
                          key={entry.type}
                          className={`wm-cat-item ${sizeClass} relative`}
                          style={{ overflow: "visible" }}
                        >
                          {/* Delete button removed from desktop picker layout per user request */}
                          <div
                            role="button"
                            className="w-full h-full flex flex-col items-center gap-2"
                            onClick={() => {
                            const page = currentPage;
                            const pageKey = currentPageKey;
                            const currentWidgets = widgetsRef.current;
                            const grid = buildOccupancyGrid(layoutRef.current[pageKey] ?? [], currentWidgets, page);
                            let placed = false;
                            for (let r = 1; r <= GRID_ROWS && !placed; r++) {
                              for (let c = 1; c <= GRID_COLS && !placed; c++) {
                                if (canPlaceWidget(grid, entry.size, r, c)) {
                                  const next = placeWidget(currentWidgets, { type: entry.type, size: entry.size, page, row: r, col: c });
                                  handleWidgetsChange(next);
                                  placed = true;
                                }
                              }
                            }
                            if (!placed) setNotice("当前页面没有足够空间");
                            setShowWidgetPicker(false);
                          }}
                        >
                          <WidgetRenderer widget={dummyWidget} preview />
                          <span className="wm-cat-name" style={{ color: "var(--c-home-pink)" }}>{entry.name}</span>
                        </div>
                      </div>
                    );
                  })}
                  </div>
                </div>
              )}
              {showDesktopCustomizer && (
                <DesktopCustomizer
                  draft={draftTheme}
                  onDraftChange={setDraftTheme}
                  onApply={applyTheme}
                  onClose={() => setShowDesktopCustomizer(false)}
                />
              )}

              {/* 文件夹面板：整屏压暗 + 毛玻璃，材质随 data-icon-effect 和图标底色走 */}
              {!activeApp && openFolderId && folders[openFolderId] && (() => {
                const folder = folders[openFolderId];
                const memberPages: DesktopIconId[][] = [];
                for (let i = 0; i < folder.icons.length; i += 4) {
                  memberPages.push(folder.icons.slice(i, i + 4));
                }
                if (memberPages.length === 0) memberPages.push([]);
                const boundedFolderPage = Math.min(folderPageIndex, memberPages.length - 1);
                return (
                  <div className="folder-overlay" onClick={() => setOpenFolderId(null)}>
                    <input
                      key={openFolderId}
                      className="folder-name-input"
                      defaultValue={folder.name}
                      maxLength={24}
                      aria-label="文件夹名称"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                      onBlur={(e) => renameFolder(openFolderId, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      }}
                    />
                    <div className="folder-panel" onClick={(e) => e.stopPropagation()}>
                      <div
                        className="folder-pages"
                        onScroll={(e) => {
                          const el = e.currentTarget;
                          const idx = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
                          if (idx !== folderPageIndex) setFolderPageIndex(idx);
                        }}
                      >
                        {memberPages.map((members, pageIdx) => (
                          <div key={pageIdx} className="folder-page">
                            {members.map((memberId) => {
                              const meta = getDesktopIconMeta(memberId);
                              if (!meta) return null;
                              const memberBuiltinId = meta.id as IconId;
                              const memberSkinId = activeIconSkins[memberId];
                              const memberSkinUrl = memberSkinId ? themeAssets[memberSkinId] ?? null : null;
                              return (
                                <button
                                  key={memberId}
                                  type="button"
                                  className="folder-app"
                                  onClick={() => { setOpenFolderId(null); openApp(memberId); }}
                                  onPointerDown={(e) => handleFolderIconPointerDown(e, memberId)}
                                  onPointerMove={handleFolderIconPointerMove}
                                  onPointerUp={cancelFolderIconPress}
                                  onPointerCancel={cancelFolderIconPress}
                                >
                                  <span
                                    className={memberSkinUrl ? "icon-glyph-box icon-glyph-box-skin" : "icon-glyph-box"}
                                    style={memberSkinUrl ? undefined : { "--icon-tone": meta.tone } as CSSProperties}
                                    aria-hidden
                                  >
                                    {memberSkinUrl ? (
                                      <span className="icon-skin-layer" style={{ backgroundImage: `url("${memberSkinUrl}")` }} />
                                    ) : null}
                                    <IconGlyph
                                      id={memberBuiltinId}
                                      className={memberSkinUrl ? "icon-glyph icon-glyph-hidden" : "icon-glyph"}
                                    />
                                  </span>
                                  <span className="icon-label">{meta.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                      {memberPages.length > 1 && (
                        <div className="folder-dots">
                          {memberPages.map((_, pageIdx) => (
                            <span key={pageIdx} className={pageIdx === boundedFolderPage ? "dot active" : "dot"} />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Drag ghost — absolutely positioned INSIDE .phone-shell so the
                  clone keeps theme variables + glass effect selectors
                  (.phone-shell[data-icon-effect] etc.); follows pointer via ref */}
              <div ref={ghostRef} className="drag-ghost" />

              {widgetContextTarget ? (
                <WidgetQuickMenu
                  widget={widgetContextTarget.widget}
                  anchor={widgetContextTarget.anchor}
                  onClose={() => setWidgetContextTarget(null)}
                  onEditContent={(w) => setEditingCodeWidget(w)}
                  onChangeStyle={() => setShowWidgetPicker(true)}
                  onEditHomeScreen={() => setEditMode(true)}
                />
              ) : null}

              {editingCodeWidget ? (
                <AdvancedWidgetCodeModal
                  widget={editingCodeWidget}
                  onClose={() => setEditingCodeWidget(null)}
                  onSaved={(msg) => {
                    setDiyRenderVersion((v) => v + 1);
                    setNotice(msg);
                  }}
                />
              ) : null}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
