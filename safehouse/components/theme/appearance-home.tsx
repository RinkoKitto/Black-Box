"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
    Bell,
    Bookmark,
    ChevronDown,
    Code2,
    Download,
    FolderX,
    Image as ImageIcon,
    LayoutGrid,
    Lock,
    Maximize2,
    Music,
    Palette,
    PhoneIncoming,
    PhoneOutgoing,
    Play,
    Plus,
    Send,
    Shapes,
    Sliders,
    Smartphone,
    Sparkles,
    Tag,
    Trash2,
    Type,
    Unlock,
    Upload,
    Vibrate,
    Wifi,
    ZoomIn,
} from "lucide-react";
import {
  SoftIosBadge,
  SoftIosCard,
  SoftIosDivider,
  SoftIosFloatingBack,
  SoftIosLargeHeader,
  SoftIosRow,
  SoftIosSearchBar,
  SoftIosSwitch,
} from "@/components/ui/soft-ios-settings";
import {
  getBootSplashStyle,
  setBootSplashStyle,
  triggerBootSplashPreview,
  type BootSplashStyle,
} from "@/components/boot-splash";
import { isSmoothModeEnabled, setSmoothMode } from "@/lib/perf-mode";
import { loadChatAppSettings, saveChatAppSettings, type ChatSoundKind } from "@/lib/chat-storage";
import { saveChatAudioToIndexedDB } from "@/lib/chat-asset-storage";
import { previewChatSound } from "@/lib/chat-sound";
import type { DockStylePreset, IconTexturePreset, ThemeProfile } from "@/lib/theme-types";
import type { ThemePreset } from "@/lib/theme-preset-storage";
import { AppStyleDrawer } from "@/components/ui/app-style-drawer";
import type { AppStyleId } from "@/lib/app-style-storage";

const DOCK_PRESETS: Array<{ id: DockStylePreset; label: string }> = [
  { id: "liquid-glass", label: "液态玻璃" },
  { id: "no-pill", label: "无胶囊" },
  { id: "android", label: "安卓风" },
  { id: "dark-pill", label: "深色胶囊" },
  { id: "white-pill", label: "白色胶囊" },
];

const ICON_TEXTURES: Array<{ id: IconTexturePreset; label: string }> = [
  { id: "original", label: "原样" },
  { id: "glass", label: "毛玻璃" },
  { id: "soft", label: "柔和半透" },
  { id: "flat", label: "平铺方角" },
  { id: "embossed", label: "立体浮雕" },
];

const SCALE_PRESETS = [70, 85, 100, 120, 150];

const BOOT_LABELS: Record<BootSplashStyle, string> = {
  tactical: "战术安全屋",
  classic: "经典原版",
  off: "关闭",
};

export function AppearanceHome({
  draft,
  wallpaperStyle,
  presets,
  presetBusyId,
  themeTransferBusy,
  onClose,
  onPatchTheme,
  onOpenSection,
  onOpenTextAdjust,
  onOpenStatusBarAdjust,
  onOpenPresetsModal,
  onApplyPreset,
  onRequestDeletePreset,
  onExportTheme,
  onTriggerImportTheme,
  onRequestReset,
  onNotice,
}: {
  draft: ThemeProfile;
  wallpaperStyle?: CSSProperties;
  presets: ThemePreset[];
  presetBusyId: string | null;
  themeTransferBusy: boolean;
  onClose: () => void;
  onPatchTheme: (patch: Partial<ThemeProfile>) => void;
  onOpenSection: (section: "wallpaper" | "icons" | "widgets" | "css" | "palette") => void;
  onOpenTextAdjust: () => void;
  onOpenStatusBarAdjust: () => void;
  onOpenPresetsModal: () => void;
  onApplyPreset: (preset: ThemePreset) => void;
  onRequestDeletePreset: (preset: ThemePreset) => void;
  onExportTheme: () => void;
  onTriggerImportTheme: () => void;
  onRequestReset: () => void;
  onNotice: (text: string) => void;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [smoothMode, setSmoothModeState] = useState(() => isSmoothModeEnabled());
  const [bootStyle, setBootStyleState] = useState<BootSplashStyle>(() => getBootSplashStyle());
  const [expandBoot, setExpandBoot] = useState(false);
  const [expandDock, setExpandDock] = useState(false);
  const [expandIconTex, setExpandIconTex] = useState(false);
  const [expandIconFineTune, setExpandIconFineTune] = useState(false);
  const [expandLabelColor, setExpandLabelColor] = useState(false);
  const [expandIconTint, setExpandIconTint] = useState(false);
  const [fullscreenOn, setFullscreenOn] = useState(false);
  const [activeAppStyleId, setActiveAppStyleId] = useState<AppStyleId | null>(null);

  // Sound state synced to ChatAppSettings.globalChatSounds
  const [sounds, setSounds] = useState(() => loadChatAppSettings().globalChatSounds ?? {});
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const audioTargetKindRef = useRef<ChatSoundKind>("incomingCall");
  const dockImportRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const syncFs = () => setFullscreenOn(Boolean(document.fullscreenElement));
    syncFs();
    document.addEventListener("fullscreenchange", syncFs);
    return () => document.removeEventListener("fullscreenchange", syncFs);
  }, []);

  const updateSoundToggle = (kind: ChatSoundKind, enabled: boolean) => {
    const settings = loadChatAppSettings();
    const cur = settings.globalChatSounds ?? {};
    const prev = cur[kind] ?? { enabled: false, sourceType: "file" as const, value: "" };
    const nextSounds = { ...cur, [kind]: { ...prev, enabled } };
    saveChatAppSettings({ ...settings, globalChatSounds: nextSounds });
    setSounds(nextSounds);
  };

  const handleUploadSound = async (file: File) => {
    const kind = audioTargetKindRef.current;
    try {
      const assetId = await saveChatAudioToIndexedDB(file);
      const settings = loadChatAppSettings();
      const cur = settings.globalChatSounds ?? {};
      const nextSounds = {
        ...cur,
        [kind]: { enabled: true, sourceType: "file" as const, value: assetId },
      };
      saveChatAppSettings({ ...settings, globalChatSounds: nextSounds });
      setSounds(nextSounds);
      onNotice(`已上传自定义音效：${file.name}`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "音频上传失败");
    }
  };

  const toggleFullscreen = async (next: boolean) => {
    try {
      if (next && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else if (!next && document.fullscreenElement) {
        await document.exitFullscreen();
      }
      setFullscreenOn(next);
    } catch {
      onNotice("当前浏览器不支持一键全屏");
    }
  };

  const handleExportDockConfig = () => {
    const payload = JSON.stringify({ dockStyle: draft.dockStyle }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "safehouse-dock-style.json";
    a.click();
    URL.revokeObjectURL(url);
    onNotice("已导出当前 Dock 样式配置");
  };

  const handleImportDockConfig = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as { dockStyle?: DockStylePreset };
      if (parsed.dockStyle && DOCK_PRESETS.some((p) => p.id === parsed.dockStyle)) {
        onPatchTheme({ dockStyle: parsed.dockStyle });
        onNotice("已导入 Dock 样式");
      } else {
        onNotice("文件里没有有效的 Dock 样式配置");
      }
    } catch {
      onNotice("导入失败：JSON 格式无效");
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const match = (...terms: string[]) =>
    !q || terms.some((t) => t.toLowerCase().includes(q));

  const dockLabel = DOCK_PRESETS.find((p) => p.id === draft.dockStyle)?.label ?? "液态玻璃";
  const iconTexLabel = ICON_TEXTURES.find((t) => t.id === draft.iconTexture)?.label ?? "毛玻璃";

  const previewIconStyle = (color: string, tex: IconTexturePreset): CSSProperties => {
    const radius = tex === "flat" ? 10 : Math.min(20, Math.max(8, Math.round(draft.iconTextureRadius * 0.8)));
    const opacity = (draft.iconTextureOpacity ?? 100) / 100;
    const shadowAlpha = ((draft.iconTextureShadow ?? 50) / 100) * 0.22;
    if (tex === "glass") {
      return {
        background: `linear-gradient(145deg, rgba(255,255,255,0.72), rgba(255,255,255,0.34))`,
        border: "1px solid rgba(255,255,255,0.75)",
        borderRadius: radius,
        boxShadow: `0 6px 14px rgba(15,23,42,${shadowAlpha}), inset 0 1px 0 rgba(255,255,255,0.8)`,
        opacity,
      };
    }
    if (tex === "soft") {
      return {
        background: `${color}bb`,
        border: "1px solid rgba(255,255,255,0.45)",
        borderRadius: radius,
        boxShadow: `0 4px 12px rgba(15,23,42,${shadowAlpha * 0.7})`,
        opacity: Math.min(opacity, 0.88),
      };
    }
    if (tex === "flat") {
      return {
        background: color,
        borderRadius: radius,
        boxShadow: "none",
        opacity,
      };
    }
    if (tex === "embossed") {
      return {
        background: color,
        borderRadius: radius,
        borderTop: "1px solid rgba(255,255,255,0.65)",
        boxShadow: `0 6px 0 rgba(0,0,0,0.14), 0 10px 18px rgba(15,23,42,${shadowAlpha})`,
        opacity,
      };
    }
    return {
      background: color,
      borderRadius: radius,
      boxShadow: `0 4px 10px rgba(15,23,42,${shadowAlpha})`,
      opacity,
    };
  };

  return (
    <div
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
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/*"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void handleUploadSound(file);
        }}
      />
      <input
        ref={dockImportRef}
        type="file"
        accept="application/json,.json"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void handleImportDockConfig(file);
        }}
      />

      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "0 14px calc(36px + env(safe-area-inset-bottom, 0px))",
        }}
      >
        <div className="page-header-safe-area" />
        <SoftIosLargeHeader title="外观" />
        <SoftIosSearchBar value={searchQuery} onChange={setSearchQuery} placeholder="搜索设置项" />

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {/* 1. 壁纸 */}
          {match("壁纸", "主页背景", "背景") ? (
            <SoftIosCard title="壁纸">
              <SoftIosRow
                first
                tone="sky"
                icon={<ImageIcon size={15} strokeWidth={1.9} />}
                label="主页背景"
                trailing={
                  <span
                    style={{
                      width: 34,
                      height: 46,
                      borderRadius: 8,
                      border: "1px solid rgba(15,23,42,0.08)",
                      background:
                        wallpaperStyle?.backgroundImage
                          ? undefined
                          : "linear-gradient(135deg, #dbeafe 0%, #ede9fe 50%, #fce7f3 100%)",
                      ...wallpaperStyle,
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                      flexShrink: 0,
                    }}
                  />
                }
                showChevron
                onClick={() => onOpenSection("wallpaper")}
              />
            </SoftIosCard>
          ) : null}

          {/* 2. 主页面 */}
          {match(
            "主页面",
            "显示 App 名称",
            "文件夹",
            "毛玻璃",
            "省电",
            "开屏动画",
            "Dock",
            "页数点点",
            "图标质感",
            "文字颜色",
            "自定义图标",
            "图标颜色",
            "组件",
            "CSS",
          ) ? (
            <SoftIosCard title="主页面">
              {match("显示 App 名称", "应用名称", "主页面") ? (
                <SoftIosRow
                  first
                  tone="lime"
                  icon={<Tag size={15} strokeWidth={1.9} />}
                  label="显示 App 名称"
                  trailing={
                    <SoftIosSwitch
                      checked={draft.showAppNames}
                      onChange={(next) => onPatchTheme({ showAppNames: next })}
                    />
                  }
                />
              ) : null}

              {match("文件夹右上角显示关闭键", "文件夹", "主页面") ? (
                <SoftIosRow
                  tone="mint"
                  icon={<FolderX size={15} strokeWidth={1.9} />}
                  label="文件夹右上角显示关闭键"
                  trailing={
                    <SoftIosSwitch
                      checked={draft.folderCloseButton}
                      onChange={(next) => onPatchTheme({ folderCloseButton: next })}
                    />
                  }
                />
              ) : null}

              {match("关闭毛玻璃效果", "省电降温", "流畅模式", "主页面") ? (
                <SoftIosRow
                  tone="sky"
                  icon={<Sparkles size={15} strokeWidth={1.9} />}
                  label="关闭毛玻璃效果（省电降温）"
                  trailing={
                    <SoftIosSwitch
                      checked={smoothMode}
                      onChange={(next) => {
                        setSmoothMode(next);
                        setSmoothModeState(next);
                        onNotice(next ? "已开启省电流畅模式" : "已恢复毛玻璃质感");
                      }}
                    />
                  }
                />
              ) : null}

              {match("开屏动画", "开机动画", "主页面") ? (
                <>
                  <SoftIosRow
                    tone="pink"
                    icon={<Play size={14} strokeWidth={2} />}
                    label="开屏动画"
                    value={BOOT_LABELS[bootStyle]}
                    showChevron
                    onClick={() => setExpandBoot((v) => !v)}
                  />
                  {expandBoot ? (
                    <div style={{ padding: "4px 14px 12px 54px", display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {(["tactical", "classic", "off"] as BootSplashStyle[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            setBootSplashStyle(st);
                            setBootStyleState(st);
                            onNotice(`开屏动画已切换为「${BOOT_LABELS[st]}」`);
                          }}
                          style={{
                            padding: "5px 11px",
                            borderRadius: 999,
                            border: bootStyle === st ? "1px solid #3b82f6" : "1px solid #e5e7eb",
                            background: bootStyle === st ? "#eff6ff" : "#ffffff",
                            color: bootStyle === st ? "#2563eb" : "#4b5563",
                            fontSize: 12,
                            fontWeight: 500,
                            cursor: "pointer",
                          }}
                        >
                          {BOOT_LABELS[st]}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => triggerBootSplashPreview()}
                        style={{
                          padding: "5px 11px",
                          borderRadius: 999,
                          border: "none",
                          background: "#f3f4f6",
                          color: "#374151",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        重播预览
                      </button>
                    </div>
                  ) : null}
                </>
              ) : null}

              {/* Dock 与页数点点美化 */}
              {match("Dock", "页数点点", "胶囊", "主页面") ? (
                <>
                  <SoftIosRow
                    tone="blue"
                    icon={<LayoutGrid size={15} strokeWidth={1.9} />}
                    label="Dock 与页数点点美化"
                    value={dockLabel}
                    trailing={
                      <ChevronDown
                        size={15}
                        style={{
                          color: "#8e8e93",
                          transform: expandDock ? "rotate(180deg)" : "none",
                          transition: "transform 0.2s",
                        }}
                      />
                    }
                    onClick={() => setExpandDock((v) => !v)}
                  />
                  {expandDock ? (
                    <div style={{ padding: "4px 14px 14px" }}>
                      {/* Live preview banner */}
                      <div
                        style={{
                          borderRadius: 16,
                          padding: "16px 12px 12px",
                          background: "linear-gradient(135deg, #fde2f3 0%, #dbeafe 55%, #fef3c7 100%)",
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          gap: 10,
                          marginBottom: 10,
                        }}
                      >
                        {/* Page dots preview */}
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                            padding: draft.dockStyle === "android" ? "3px 10px" : 0,
                            borderRadius: 999,
                            background: draft.dockStyle === "android" ? "rgba(0,0,0,0.22)" : "transparent",
                          }}
                        >
                          <span
                            style={{
                              width: draft.dockStyle === "android" ? 12 : 6,
                              height: 6,
                              borderRadius: 999,
                              background: "#ffffff",
                            }}
                          />
                          <span style={{ width: 6, height: 6, borderRadius: 999, background: "rgba(255,255,255,0.5)" }} />
                          <span style={{ width: 6, height: 6, borderRadius: 999, background: "rgba(255,255,255,0.5)" }} />
                        </div>
                        {draft.dockStyle === "no-pill" ? (
                          <div style={{ width: "86%", height: 1, background: "rgba(255,255,255,0.65)" }} />
                        ) : null}
                        {/* Mini dock */}
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-around",
                            width: "92%",
                            padding: draft.dockStyle === "no-pill" ? "4px 6px" : "8px 10px",
                            borderRadius: 18,
                            background:
                              draft.dockStyle === "liquid-glass"
                                ? "rgba(255,255,255,0.42)"
                                : draft.dockStyle === "dark-pill"
                                  ? "rgba(28,28,32,0.78)"
                                  : draft.dockStyle === "white-pill"
                                    ? "rgba(255,255,255,0.92)"
                                    : "transparent",
                            border:
                              draft.dockStyle === "liquid-glass"
                                ? "1px solid rgba(255,255,255,0.65)"
                                : "1px solid transparent",
                          }}
                        >
                          {["#fb7185", "#60a5fa", "#fbbf24", "#4ade80"].map((c, idx) => (
                            <div key={idx} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                              <span style={{ width: 28, height: 28, borderRadius: 8, background: c, display: "block" }} />
                              {draft.showAppNames ? (
                                <span
                                  style={{
                                    fontSize: 9,
                                    color: draft.dockStyle === "white-pill" ? "#4b5563" : "#ffffff",
                                    textShadow: draft.dockStyle === "white-pill" ? "none" : "0 1px 2px rgba(0,0,0,0.2)",
                                  }}
                                >
                                  App
                                </span>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* 5 preset cards */}
                      <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
                        {DOCK_PRESETS.map((p) => {
                          const active = draft.dockStyle === p.id;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => onPatchTheme({ dockStyle: p.id })}
                              style={{
                                flexShrink: 0,
                                width: 72,
                                padding: 6,
                                borderRadius: 12,
                                border: active ? "1.5px solid #3b82f6" : "1px solid #e5e7eb",
                                background: "#ffffff",
                                display: "flex",
                                flexDirection: "column",
                                alignItems: "center",
                                gap: 5,
                                cursor: "pointer",
                              }}
                            >
                              <div
                                style={{
                                  width: "100%",
                                  height: 36,
                                  borderRadius: 8,
                                  background: "linear-gradient(135deg, #fce7f3, #dbeafe)",
                                  display: "flex",
                                  alignItems: "flex-end",
                                  justifyContent: "center",
                                  padding: 4,
                                }}
                              >
                                <div
                                  style={{
                                    display: "flex",
                                    gap: 3,
                                    padding: p.id === "no-pill" ? "1px 2px" : "3px 5px",
                                    borderRadius: 999,
                                    background:
                                      p.id === "dark-pill"
                                        ? "rgba(24,24,27,0.82)"
                                        : p.id === "white-pill"
                                          ? "#ffffff"
                                          : p.id === "liquid-glass"
                                            ? "rgba(255,255,255,0.58)"
                                            : "transparent",
                                  }}
                                >
                                  <span style={{ width: 8, height: 8, borderRadius: 2, background: "#f472b6" }} />
                                  <span style={{ width: 8, height: 8, borderRadius: 2, background: "#60a5fa" }} />
                                  <span style={{ width: 8, height: 8, borderRadius: 2, background: "#facc15" }} />
                                </div>
                              </div>
                              <span style={{ fontSize: 11, color: active ? "#2563eb" : "#4b5563", fontWeight: active ? 600 : 400 }}>
                                {p.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Import / Export / Reset */}
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 10 }}>
                        <button
                          type="button"
                          onClick={() => dockImportRef.current?.click()}
                          style={{
                            padding: "6px 0",
                            borderRadius: 10,
                            border: "1px solid #e5e7eb",
                            background: "#ffffff",
                            fontSize: 12,
                            color: "#374151",
                            cursor: "pointer",
                          }}
                        >
                          导入
                        </button>
                        <button
                          type="button"
                          onClick={handleExportDockConfig}
                          style={{
                            padding: "6px 0",
                            borderRadius: 10,
                            border: "1px solid #e5e7eb",
                            background: "#ffffff",
                            fontSize: 12,
                            color: "#374151",
                            cursor: "pointer",
                          }}
                        >
                          导出当前
                        </button>
                        <button
                          type="button"
                          onClick={() => onPatchTheme({ dockStyle: "liquid-glass" })}
                          style={{
                            padding: "6px 0",
                            borderRadius: 10,
                            border: "1px solid #e5e7eb",
                            background: "#ffffff",
                            fontSize: 12,
                            color: "#374151",
                            cursor: "pointer",
                          }}
                        >
                          恢复默认
                        </button>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}

              {/* App 图标质感 */}
              {match("App 图标质感", "图标质感", "圆角", "阴影", "主页面") ? (
                <>
                  <SoftIosRow
                    tone="purple"
                    icon={<Shapes size={15} strokeWidth={1.9} />}
                    label="App 图标质感"
                    value={iconTexLabel}
                    trailing={
                      <ChevronDown
                        size={15}
                        style={{
                          color: "#8e8e93",
                          transform: expandIconTex ? "rotate(180deg)" : "none",
                          transition: "transform 0.2s",
                        }}
                      />
                    }
                    onClick={() => setExpandIconTex((v) => !v)}
                  />
                  {expandIconTex ? (
                    <div style={{ padding: "4px 14px 14px" }}>
                      <div
                        style={{
                          borderRadius: 16,
                          padding: "16px 14px",
                          background: "linear-gradient(135deg, #fde2f3 0%, #dbeafe 55%, #fef3c7 100%)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-around",
                          marginBottom: 10,
                        }}
                      >
                        {["#fb7185", "#60a5fa", "#a78bfa", "#34d399"].map((c, idx) => (
                          <span
                            key={idx}
                            style={{
                              width: 40,
                              height: 40,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              ...previewIconStyle(c, draft.iconTexture),
                            }}
                          />
                        ))}
                      </div>

                      <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
                        {ICON_TEXTURES.map((tex) => {
                          const active = draft.iconTexture === tex.id;
                          return (
                            <button
                              key={tex.id}
                              type="button"
                              onClick={() =>
                                onPatchTheme({
                                  iconTexture: tex.id,
                                  cssOverrides: {
                                    ...draft.cssOverrides,
                                    "--desktop-icon-effect": tex.id === "glass" ? "glass" : tex.id,
                                  },
                                })
                              }
                              style={{
                                flexShrink: 0,
                                width: 72,
                                padding: 6,
                                borderRadius: 12,
                                border: active ? "1.5px solid #3b82f6" : "1px solid #e5e7eb",
                                background: "#ffffff",
                                display: "flex",
                                flexDirection: "column",
                                alignItems: "center",
                                gap: 5,
                                cursor: "pointer",
                              }}
                            >
                              <div
                                style={{
                                  width: "100%",
                                  height: 32,
                                  borderRadius: 8,
                                  background: "linear-gradient(135deg, #fce7f3, #dbeafe)",
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  gap: 6,
                                }}
                              >
                                <span
                                  style={{
                                    width: 14,
                                    height: 14,
                                    ...previewIconStyle("#f472b6", tex.id),
                                    borderRadius: tex.id === "flat" ? 3 : 5,
                                  }}
                                />
                                <span
                                  style={{
                                    width: 14,
                                    height: 14,
                                    ...previewIconStyle("#60a5fa", tex.id),
                                    borderRadius: tex.id === "flat" ? 3 : 5,
                                  }}
                                />
                              </div>
                              <span style={{ fontSize: 11, color: active ? "#2563eb" : "#4b5563", fontWeight: active ? 600 : 400 }}>
                                {tex.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => setExpandIconFineTune((v) => !v)}
                        style={{
                          width: "100%",
                          marginTop: 8,
                          padding: "8px 12px",
                          borderRadius: 12,
                          border: "1px solid #e5e7eb",
                          background: "#ffffff",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          fontSize: 12,
                          color: "#4b5563",
                          cursor: "pointer",
                        }}
                      >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <Sliders size={13} /> 细调（透明度 / 圆角 / 阴影）
                        </span>
                        <ChevronDown
                          size={14}
                          style={{ transform: expandIconFineTune ? "rotate(180deg)" : "none", transition: "transform 0.2s" }}
                        />
                      </button>

                      {expandIconFineTune ? (
                        <div style={{ marginTop: 8, padding: 10, borderRadius: 12, background: "#f8fafc", display: "flex", flexDirection: "column", gap: 8 }}>
                          <label style={{ fontSize: 11.5, color: "#4b5563", display: "flex", flexDirection: "column", gap: 4 }}>
                            <span style={{ display: "flex", justifyContent: "space-between" }}>
                              <span>图标大小</span>
                              <span>{draft.iconSize ?? 50}px</span>
                            </span>
                            <input
                              type="range"
                              min={40}
                              max={60}
                              value={draft.iconSize ?? 50}
                              onChange={(e) => onPatchTheme({ iconSize: Number(e.target.value) })}
                            />
                          </label>
                          <label style={{ fontSize: 11.5, color: "#4b5563", display: "flex", flexDirection: "column", gap: 4 }}>
                            <span style={{ display: "flex", justifyContent: "space-between" }}>
                              <span>透明度</span>
                              <span>{draft.iconTextureOpacity}%</span>
                            </span>
                            <input
                              type="range"
                              min={40}
                              max={100}
                              value={draft.iconTextureOpacity}
                              onChange={(e) => onPatchTheme({ iconTextureOpacity: Number(e.target.value) })}
                            />
                          </label>
                          <label style={{ fontSize: 11.5, color: "#4b5563", display: "flex", flexDirection: "column", gap: 4 }}>
                            <span style={{ display: "flex", justifyContent: "space-between" }}>
                              <span>圆角</span>
                              <span>{draft.iconTextureRadius}px</span>
                            </span>
                            <input
                              type="range"
                              min={4}
                              max={24}
                              value={draft.iconTextureRadius}
                              onChange={(e) => onPatchTheme({ iconTextureRadius: Number(e.target.value) })}
                            />
                          </label>
                          <label style={{ fontSize: 11.5, color: "#4b5563", display: "flex", flexDirection: "column", gap: 4 }}>
                            <span style={{ display: "flex", justifyContent: "space-between" }}>
                              <span>阴影强度</span>
                              <span>{draft.iconTextureShadow}%</span>
                            </span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={draft.iconTextureShadow}
                              onChange={(e) => onPatchTheme({ iconTextureShadow: Number(e.target.value) })}
                            />
                          </label>
                        </div>
                      ) : null}

                      <button
                        type="button"
                        onClick={() =>
                          onPatchTheme({
                            iconTexture: "original",
                            iconSize: 54,
                            iconTextureOpacity: 100,
                            iconTextureRadius: 8,
                            iconTextureShadow: 50,
                            cssOverrides: { ...draft.cssOverrides, "--desktop-icon-effect": "original" },
                          })
                        }
                        style={{
                          width: "100%",
                          marginTop: 8,
                          padding: "7px 0",
                          borderRadius: 10,
                          border: "1px solid #e5e7eb",
                          background: "#ffffff",
                          fontSize: 12,
                          color: "#4b5563",
                          cursor: "pointer",
                        }}
                      >
                        恢复默认
                      </button>
                    </div>
                  ) : null}
                </>
              ) : null}

              {/* 文字颜色 */}
              {match("文字颜色", "桌面文字", "主页面") ? (
                <>
                  <SoftIosRow
                    tone="slate"
                    icon={<Palette size={15} strokeWidth={1.9} />}
                    label="文字颜色"
                    value={draft.desktopLabelColor === "#ffffff" ? "默认（白色）" : draft.desktopLabelColor}
                    trailing={
                      <span
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: "50%",
                          background: draft.desktopLabelColor,
                          border: "1px solid rgba(15,23,42,0.14)",
                          flexShrink: 0,
                        }}
                      />
                    }
                    showChevron
                    onClick={() => setExpandLabelColor((v) => !v)}
                  />
                  {expandLabelColor ? (
                    <div style={{ padding: "4px 14px 12px 54px", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {["#ffffff", "#1d1d1f", "#334155", "#2563eb", "#ec4899"].map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => onPatchTheme({ desktopLabelColor: hex })}
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: "50%",
                            background: hex,
                            border: draft.desktopLabelColor === hex ? "2px solid #3b82f6" : "1px solid rgba(15,23,42,0.16)",
                            cursor: "pointer",
                          }}
                        />
                      ))}
                      <input
                        type="color"
                        value={draft.desktopLabelColor}
                        onChange={(e) => onPatchTheme({ desktopLabelColor: e.target.value })}
                        style={{ width: 28, height: 24, border: "none", background: "transparent", cursor: "pointer" }}
                      />
                    </div>
                  ) : null}
                </>
              ) : null}

              {match("自定义图标", "图标替换", "主页面") ? (
                <SoftIosRow
                  tone="sky"
                  icon={<LayoutGrid size={15} strokeWidth={1.9} />}
                  label="自定义图标"
                  showChevron
                  onClick={() => onOpenSection("icons")}
                />
              ) : null}

              {match("图标颜色", "主页面") ? (
                <>
                  <SoftIosRow
                    tone="indigo"
                    icon={<Palette size={15} strokeWidth={1.9} />}
                    label="图标颜色"
                    value={draft.desktopIconTint ? draft.desktopIconTint : "各 App 原色"}
                    trailing={
                      <span
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: "50%",
                          background: draft.desktopIconTint || "conic-gradient(#93c5fd, #c4b5fd, #fbcfe8, #93c5fd)",
                          border: "1px solid rgba(15,23,42,0.14)",
                          flexShrink: 0,
                        }}
                      />
                    }
                    showChevron
                    onClick={() => setExpandIconTint((v) => !v)}
                  />
                  {expandIconTint ? (
                    <div style={{ padding: "4px 14px 12px 54px", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => onPatchTheme({ desktopIconTint: "" })}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 999,
                          border: !draft.desktopIconTint ? "1px solid #3b82f6" : "1px solid #e5e7eb",
                          background: !draft.desktopIconTint ? "#eff6ff" : "#ffffff",
                          color: !draft.desktopIconTint ? "#2563eb" : "#4b5563",
                          fontSize: 11.5,
                          cursor: "pointer",
                        }}
                      >
                        恢复原色
                      </button>
                      {["#60a5fa", "#818cf8", "#f472b6", "#34d399", "#1d1d1f"].map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => onPatchTheme({ desktopIconTint: hex })}
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: "50%",
                            background: hex,
                            border: draft.desktopIconTint === hex ? "2px solid #3b82f6" : "1px solid rgba(15,23,42,0.16)",
                            cursor: "pointer",
                          }}
                        />
                      ))}
                      <input
                        type="color"
                        value={draft.desktopIconTint || "#60a5fa"}
                        onChange={(e) => onPatchTheme({ desktopIconTint: e.target.value })}
                        style={{ width: 28, height: 24, border: "none", background: "transparent", cursor: "pointer" }}
                      />
                    </div>
                  ) : null}
                </>
              ) : null}

              {match("桌面组件", "小组件", "Widget", "主页面") ? (
                <SoftIosRow
                  tone="mint"
                  icon={<Shapes size={15} strokeWidth={1.9} />}
                  label="桌面小组件"
                  showChevron
                  onClick={() => onOpenSection("widgets")}
                />
              ) : null}

              {match("全局 CSS", "自定义 CSS", "主页面") ? (
                <SoftIosRow
                  tone="lavender"
                  icon={<Code2 size={15} strokeWidth={1.9} />}
                  label="全局自定义 CSS"
                  showChevron
                  onClick={() => onOpenSection("css")}
                />
              ) : null}
            </SoftIosCard>
          ) : null}

          {/* 3. 独立 App 页面美化 */}
          {match("App", "独立美化", "聊天", "看书", "看电影", "世界书", "名册", "一起听", "CSS") ? (
            <SoftIosCard title="独立 App 页面美化">
              {(
                [
                  { id: "chat", label: "聊天界面美化", tone: "sky" },
                  { id: "reading", label: "一起看书美化", tone: "amber" },
                  { id: "cinema", label: "一起看电影美化", tone: "rose" },
                  { id: "worldbook", label: "世界书美化", tone: "indigo" },
                  { id: "characters", label: "角色名册美化", tone: "purple" },
                  { id: "music", label: "一起听美化", tone: "mint" },
                ] as const
              ).map((item, idx) => (
                <SoftIosRow
                  key={item.id}
                  first={idx === 0}
                  tone={item.tone}
                  icon={<Palette size={15} strokeWidth={1.9} />}
                  label={item.label}
                  showChevron
                  onClick={() => setActiveAppStyleId(item.id)}
                />
              ))}
            </SoftIosCard>
          ) : null}

          {/* 4. 声音（轻量接口，直接复用 chat-sound） */}
          {match("声音", "音效", "通知音效", "发送消息音效", "来电音效", "致电音效", "MP3", "WAV") ? (
            <SoftIosCard title="声音">
              <SoftIosRow
                first
                tone="sky"
                icon={<Bell size={15} strokeWidth={1.9} />}
                label="通知音效"
                trailing={
                  <SoftIosSwitch
                    checked={Boolean(sounds.newMessage?.enabled)}
                    onChange={(next) => updateSoundToggle("newMessage", next)}
                  />
                }
              />
              <SoftIosRow
                tone="pink"
                icon={<Send size={14} strokeWidth={1.9} />}
                label="发送消息音效"
                trailing={
                  <SoftIosSwitch
                    checked={Boolean(sounds.sendMessage?.enabled)}
                    onChange={(next) => updateSoundToggle("sendMessage", next)}
                  />
                }
              />
              <SoftIosRow
                tone="lime"
                icon={<PhoneIncoming size={15} strokeWidth={1.9} />}
                label="来电音效"
                trailing={
                  <SoftIosSwitch
                    checked={Boolean(sounds.incomingCall?.enabled)}
                    onChange={(next) => updateSoundToggle("incomingCall", next)}
                  />
                }
              />
              <SoftIosRow
                tone="purple"
                icon={<Music size={15} strokeWidth={1.9} />}
                label="上传来电音效（MP3 / WAV）"
                value={sounds.incomingCall?.value ? "已自定义" : "系统默认"}
                showChevron
                onClick={() => {
                  audioTargetKindRef.current = "incomingCall";
                  audioInputRef.current?.click();
                }}
              />
              <SoftIosRow
                tone="rose"
                icon={<PhoneOutgoing size={15} strokeWidth={1.9} />}
                label="致电音效"
                trailing={
                  <SoftIosSwitch
                    checked={Boolean(sounds.outgoingCall?.enabled)}
                    onChange={(next) => updateSoundToggle("outgoingCall", next)}
                  />
                }
              />
              <SoftIosRow
                tone="indigo"
                icon={<Music size={15} strokeWidth={1.9} />}
                label="上传致电音效（MP3 / WAV）"
                value={sounds.outgoingCall?.value ? "已自定义" : "系统默认"}
                trailing={
                  sounds.outgoingCall?.value ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void previewChatSound("outgoingCall");
                      }}
                      style={{
                        border: "none",
                        background: "#eff6ff",
                        color: "#2563eb",
                        fontSize: 11,
                        padding: "3px 8px",
                        borderRadius: 999,
                        cursor: "pointer",
                      }}
                    >
                      试听
                    </button>
                  ) : null
                }
                showChevron
                onClick={() => {
                  audioTargetKindRef.current = "outgoingCall";
                  audioInputRef.current?.click();
                }}
              />
            </SoftIosCard>
          ) : null}

          {/* 4. 系统 */}
          {match("系统", "字体", "界面大小", "缩放", "状态栏", "振动", "全屏", "重置") ? (
            <SoftIosCard title="系统">
              {match("字体", "系统") ? (
                <SoftIosRow
                  first
                  tone="pink"
                  icon={<Type size={15} strokeWidth={1.9} />}
                  label="字体"
                  showChevron
                  onClick={onOpenTextAdjust}
                />
              ) : null}

              {match("界面大小", "缩放", "系统") ? (
                <>
                  <SoftIosDivider />
                  <div style={{ padding: "10px 14px 12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
                      <SoftIosBadge tone="sky">
                        <ZoomIn size={15} strokeWidth={1.9} />
                      </SoftIosBadge>
                      <span style={{ flex: 1, fontSize: 14, color: "#1d1d1f" }}>界面大小</span>
                      <span style={{ fontSize: 12.5, color: "#8e8e93", fontVariantNumeric: "tabular-nums" }}>
                        {draft.uiScale}%
                      </span>
                      <button
                        type="button"
                        aria-label={draft.uiScaleLocked ? "解锁界面大小" : "锁定界面大小"}
                        onClick={() => onPatchTheme({ uiScaleLocked: !draft.uiScaleLocked })}
                        style={{
                          border: "none",
                          background: "transparent",
                          color: draft.uiScaleLocked ? "#3b82f6" : "#9ca3af",
                          cursor: "pointer",
                          padding: 2,
                          display: "inline-flex",
                        }}
                      >
                        {draft.uiScaleLocked ? <Lock size={15} /> : <Unlock size={15} />}
                      </button>
                    </div>
                    <input
                      type="range"
                      min={50}
                      max={150}
                      step={5}
                      disabled={draft.uiScaleLocked}
                      value={draft.uiScale}
                      onChange={(e) => onPatchTheme({ uiScale: Number(e.target.value) })}
                      style={{ width: "100%", accentColor: "#3b82f6", opacity: draft.uiScaleLocked ? 0.45 : 1 }}
                    />
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6, marginTop: 8 }}>
                      {SCALE_PRESETS.map((pct) => {
                        const active = draft.uiScale === pct;
                        return (
                          <button
                            key={pct}
                            type="button"
                            disabled={draft.uiScaleLocked}
                            onClick={() => onPatchTheme({ uiScale: pct })}
                            style={{
                              padding: "5px 0",
                              borderRadius: 8,
                              border: active ? "1px solid #93c5fd" : "1px solid transparent",
                              background: active ? "#eff6ff" : "#f3f4f6",
                              color: active ? "#2563eb" : "#4b5563",
                              fontSize: 11.5,
                              fontWeight: active ? 600 : 400,
                              cursor: draft.uiScaleLocked ? "not-allowed" : "pointer",
                            }}
                          >
                            {pct}%
                          </button>
                        );
                      })}
                    </div>
                    <p style={{ margin: "8px 0 0", fontSize: 11, color: "#9ca3af", lineHeight: 1.5 }}>
                      整体缩放小手机界面，50%–150% 随你拖。调好后点右上角锁头上锁，避免误触拖歪。
                    </p>
                  </div>
                </>
              ) : null}

              {match("显示状态栏", "状态栏", "系统") ? (
                <SoftIosRow
                  tone="slate"
                  icon={<Wifi size={15} strokeWidth={1.9} />}
                  label="显示状态栏"
                  onClick={onOpenStatusBarAdjust}
                  trailing={
                    <SoftIosSwitch
                      checked={!draft.hideTopBar}
                      onChange={(next) => onPatchTheme({ hideTopBar: !next })}
                    />
                  }
                />
              ) : null}

              {match("振动反馈", "震动", "系统") ? (
                <SoftIosRow
                  tone="lime"
                  icon={<Vibrate size={15} strokeWidth={1.9} />}
                  label="振动反馈"
                  trailing={
                    <SoftIosSwitch
                      checked={draft.hapticFeedback}
                      onChange={(next) => {
                        onPatchTheme({ hapticFeedback: next });
                        if (next && typeof navigator !== "undefined" && "vibrate" in navigator) {
                          navigator.vibrate(15);
                        }
                      }}
                    />
                  }
                />
              ) : null}

              {match("无边框", "手机边框", "隐藏边框", "手机壳", "系统") ? (
                <SoftIosRow
                  tone="indigo"
                  icon={<Smartphone size={15} strokeWidth={1.9} />}
                  label="无边框 App 模式（隐藏手机壳）"
                  trailing={
                    <SoftIosSwitch
                      checked={draft.hidePhoneBezel}
                      onChange={(next) => onPatchTheme({ hidePhoneBezel: next })}
                    />
                  }
                />
              ) : null}

              {match("全屏模式", "全屏", "系统") ? (
                <SoftIosRow
                  tone="sky"
                  icon={<Maximize2 size={14} strokeWidth={1.9} />}
                  label="全屏模式"
                  trailing={<SoftIosSwitch checked={fullscreenOn} onChange={(next) => void toggleFullscreen(next)} />}
                />
              ) : null}

              {match("重置美化", "恢复默认", "系统") ? (
                <SoftIosRow
                  tone="danger"
                  icon={<Trash2 size={15} strokeWidth={1.9} />}
                  label="重置美化"
                  danger
                  showChevron
                  onClick={onRequestReset}
                />
              ) : null}
            </SoftIosCard>
          ) : null}

          {/* 5. 外观预设 */}
          {match("外观预设", "主题预设", "预设") ? (
            <SoftIosCard title="外观预设">
              {presets.length === 0 ? (
                <div style={{ padding: "10px 15px 6px", fontSize: 12.5, color: "#9ca3af" }}>
                  还没有保存的外观预设，把当前喜欢的搭配存一套吧。
                </div>
              ) : (
                presets.map((preset, idx) => (
                  <SoftIosRow
                    key={preset.id}
                    first={idx === 0}
                    tone={idx % 2 === 0 ? "sky" : "mint"}
                    icon={<Bookmark size={15} strokeWidth={1.9} />}
                    label={preset.name}
                    value={presetBusyId === preset.id ? "切换中..." : preset.updatedAt.slice(0, 10)}
                    onClick={() => onApplyPreset(preset)}
                    trailing={
                      <button
                        type="button"
                        aria-label={`删除 ${preset.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRequestDeletePreset(preset);
                        }}
                        style={{
                          border: "none",
                          background: "transparent",
                          color: "#f87171",
                          padding: 4,
                          cursor: "pointer",
                          display: "inline-flex",
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    }
                  />
                ))
              )}
              <SoftIosRow
                first={presets.length === 0}
                tone="blue"
                icon={<Plus size={15} strokeWidth={2} />}
                label="管理 / 保存当前为新预设"
                showChevron
                onClick={onOpenPresetsModal}
              />
            </SoftIosCard>
          ) : null}

          {/* 6. 布局备份 */}
          {match("布局备份", "导出主画面", "导入主画面", "备份") ? (
            <SoftIosCard title="布局备份">
              <SoftIosRow
                first
                tone="lime"
                icon={<Download size={15} strokeWidth={1.9} />}
                label={themeTransferBusy ? "导出中..." : "导出主画面"}
                showChevron
                onClick={onExportTheme}
              />
              <SoftIosRow
                tone="pink"
                icon={<Upload size={15} strokeWidth={1.9} />}
                label={themeTransferBusy ? "导入中..." : "导入主画面"}
                showChevron
                onClick={onTriggerImportTheme}
              />
              <div style={{ padding: "6px 15px 12px", fontSize: 11.5, color: "#9ca3af", borderTop: "1px solid rgba(15,23,42,0.06)" }}>
                备份包括：图标位置、Widget、自定义图标、壁纸及颜色设置（支持主题包与 .json 配置）
              </div>
            </SoftIosCard>
          ) : null}
        </div>
      </div>
      {activeAppStyleId ? (
        <AppStyleDrawer
          appId={activeAppStyleId}
          open={Boolean(activeAppStyleId)}
          onClose={() => setActiveAppStyleId(null)}
        />
      ) : null}
    </div>
  );
}
