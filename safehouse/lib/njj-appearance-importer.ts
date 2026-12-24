"use client";

import type { DesktopIconId } from "@/lib/desktop-config";
import { saveThemeAssetFromBlob } from "@/lib/theme-storage";
import {
  normalizeThemeProfile,
  type DockStylePreset,
  type ThemeProfile,
} from "@/lib/theme-types";
import { loadDIYTemplates, saveDIYTemplates } from "@/lib/widget-storage";
import { WIDGET_SIZE_CELLS, type DIYWidgetTemplate, type WidgetInstance, type WidgetSize } from "@/lib/widget-types";

type NjjAppCustomization = {
  name?: string;
  icon?: string;
};

type NjjDesktopWidget = {
  id?: string;
  type?: string;
  size?: string;
  pageIndex?: number;
  gridX?: number;
  gridY?: number;
  data?: {
    name?: string;
    html?: string;
    css?: string;
    images?: Record<string, string>;
    image?: string;
    imgLeft?: string;
    imgCenter?: string;
    imgRight?: string;
    title?: string;
    startDate?: string;
    userFields?: Record<string, string>;
  };
};

type NjjAppearanceJson = {
  version?: string;
  homeWallpaper?: string;
  showStatusBar?: boolean;
  showAppLabels?: boolean;
  showFolderCloseBtn?: boolean;
  textColor?: string;
  iconColor?: string;
  homeDockTheme?: {
    preset?: string;
    dockBgAlpha?: number;
    dockBgColor?: string;
  };
  appCustomizations?: Record<string, NjjAppCustomization>;
  homeScreenLayout?: {
    desktopWidgets?: NjjDesktopWidget[];
  };
  customWidgetState?: Record<string, Record<string, unknown>>;
};

const NJJ_TO_SAFEHOUSE_ICON_MAP: Record<string, DesktopIconId> = {
  ig: "chat",
  wallpaper: "theme",
  "memory-palace": "resources",
  "world-book": "worldbook_app",
  "prompt-preset": "presets_app",
  calendar: "calendar",
  health: "health_app",
  mcp: "mcp_tools",
  "character-roster": "characters",
  shop: "shopping",
  forum: "xiaohongshu",
  "game-lobby": "game",
  plugins: "appmarket",
  radio: "music",
  "going-out": "story",
  settings: "settings",
};

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const [meta, b64] = dataUrl.split(",");
    if (!meta || !b64) return null;
    const mimeMatch = meta.match(/data:([^;]+);base64/);
    const mime = mimeMatch ? mimeMatch[1] : "image/png";
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

function mapNjjDockStyle(dockTheme?: NjjAppearanceJson["homeDockTheme"]): DockStylePreset {
  const preset = dockTheme?.preset;
  if (preset === "none" || dockTheme?.dockBgAlpha === 0) return "no-pill";
  if (preset === "android") return "android";
  if (preset === "dark" || preset === "dark-pill") return "dark-pill";
  if (preset === "white" || preset === "white-pill") return "white-pill";
  return "liquid-glass";
}

function mapNjjWidgetSize(size?: string): WidgetSize {
  if (size === "small") return "2x2";
  if (size === "large") return "4x4";
  return "2x4";
}

function resolveNjjWidgetHtml(
  widget: NjjDesktopWidget,
  customState?: Record<string, unknown>,
): { name: string; html: string; images?: Record<string, string>; state?: Record<string, unknown> } | null {
  const data = widget.data;
  if (!data || !data.html) return null;

  // Keep {{avatar1}} / {{image}} placeholders clean in HTML; pass actual image URLs via widget.config.images
  const images: Record<string, string> = {};
  if (data.images && typeof data.images === "object") {
    for (const [k, v] of Object.entries(data.images)) {
      if (typeof v === "string" && v.trim()) images[k] = v;
    }
  }
  if (typeof data.image === "string" && data.image.trim()) {
    images.image = data.image;
  }

  const css = data.css || "";
  return {
    name: data.name?.trim() || "自定义桌面组件",
    html: `${css ? `<style>${css}</style>\n` : ""}${data.html}`,
    images: Object.keys(images).length > 0 ? images : undefined,
    state: customState && Object.keys(customState).length > 0 ? customState : undefined,
  };
}

export type NjjImportResult = {
  themeProfile: ThemeProfile;
  placedWidgets: WidgetInstance[];
  importedIcons: number;
  importedWidgets: number;
  hasWallpaper: boolean;
};

export async function importNjjAppearanceJson(
  file: File,
  currentTheme: ThemeProfile,
): Promise<NjjImportResult> {
  const text = await file.text();
  const raw = JSON.parse(text) as NjjAppearanceJson;

  let wallpaperAssetId = currentTheme.wallpaperAssetId;
  let wallpaperLibrary = [...currentTheme.wallpaperLibrary];
  let hasWallpaper = false;

  // 1. Wallpaper
  if (typeof raw.homeWallpaper === "string" && raw.homeWallpaper.startsWith("data:image/")) {
    const blob = dataUrlToBlob(raw.homeWallpaper);
    if (blob) {
      const savedId = await saveThemeAssetFromBlob(blob, "wallpaper");
      wallpaperAssetId = savedId;
      wallpaperLibrary = [savedId, ...wallpaperLibrary.filter((id) => id !== savedId)];
      hasWallpaper = true;
    }
  }

  // 2. Custom icons mapped to Safehouse icons
  const importedSkins: Partial<Record<DesktopIconId, string>> = {};
  let importedIcons = 0;
  if (raw.appCustomizations && typeof raw.appCustomizations === "object") {
    for (const [njjId, entry] of Object.entries(raw.appCustomizations)) {
      const targetId = NJJ_TO_SAFEHOUSE_ICON_MAP[njjId];
      if (!targetId || !entry?.icon || !entry.icon.startsWith("data:image/")) continue;
      const blob = dataUrlToBlob(entry.icon);
      if (!blob) continue;
      try {
        const savedId = await saveThemeAssetFromBlob(blob, "icon_skin");
        importedSkins[targetId] = savedId;
        importedIcons += 1;
      } catch {
        // Ignore single oversized icon
      }
    }
  }

  const nextSchemes = [...currentTheme.iconSchemes];
  let activeIconSchemeId = currentTheme.activeIconSchemeId;
  if (importedIcons > 0) {
    const schemeId = `njj_scheme_${Date.now()}`;
    nextSchemes.unshift({
      id: schemeId,
      name: `NJJ 导入图标 (${new Date().toLocaleDateString("zh-CN")})`,
      iconSkins: importedSkins,
      updatedAt: new Date().toISOString(),
    });
    activeIconSchemeId = schemeId;
  }

  // 3. Convert desktop widgets to Safehouse DIYWidgetTemplates AND place them on the home screen
  const existingDiy = loadDIYTemplates();
  const newDiy: DIYWidgetTemplate[] = [];
  const placedWidgets: WidgetInstance[] = [];
  const desktopWidgets = raw.homeScreenLayout?.desktopWidgets ?? [];
  const widgetStates = raw.customWidgetState ?? {};

  for (let i = 0; i < desktopWidgets.length; i += 1) {
    const w = desktopWidgets[i];
    if (w?.type === "couples") {
      const wSize = mapNjjWidgetSize(w.size);
      const [rows, cols] = WIDGET_SIZE_CELLS[wSize];
      const page = Math.max(1, (typeof w.pageIndex === "number" ? w.pageIndex : 0) + 1);
      const col = Math.min(Math.max(1, (typeof w.gridX === "number" ? w.gridX : 0) + 1), Math.max(1, 5 - cols));
      const row = Math.min(Math.max(1, (typeof w.gridY === "number" ? w.gridY : 0) + 1), Math.max(1, 7 - rows));
      placedWidgets.push({
        id: `w-anniv-${w.id || Date.now() + i}`,
        type: "anniversary",
        size: "2x2",
        page,
        row,
        col,
        config: {
          title: w.data?.title || "恋爱纪念",
          startDate: w.data?.startDate || "2024-12-19",
        },
      });
      continue;
    }

    const resolved = resolveNjjWidgetHtml(w, w.id ? widgetStates[w.id] : undefined);
    if (!resolved) continue;
    const tplId = `diy-import-${w.id || Date.now() + i}`;
    const wSize = mapNjjWidgetSize(w.size);
    newDiy.push({
      id: tplId,
      name: resolved.name || `桌面组件 #${i + 1}`,
      size: wSize,
      mode: "code",
      htmlString: resolved.html,
    });

    const [rows, cols] = WIDGET_SIZE_CELLS[wSize];
    const page = Math.max(1, (typeof w.pageIndex === "number" ? w.pageIndex : 0) + 1);
    const col = Math.min(Math.max(1, (typeof w.gridX === "number" ? w.gridX : 0) + 1), Math.max(1, 5 - cols));
    const row = Math.min(Math.max(1, (typeof w.gridY === "number" ? w.gridY : 0) + 1), Math.max(1, 7 - rows));
    const cfg: Record<string, unknown> = {};
    if (resolved.images) cfg.images = resolved.images;
    if (resolved.state) cfg.state = resolved.state;

    placedWidgets.push({
      id: `w-import-${w.id || Date.now() + i}`,
      type: tplId,
      size: wSize,
      page,
      row,
      col,
      ...(Object.keys(cfg).length > 0 ? { config: cfg } : {}),
    });
  }

  if (newDiy.length > 0) {
    const merged = [
      ...newDiy,
      ...existingDiy.filter((t) => !newDiy.some((n) => n.id === t.id)),
    ];
    saveDIYTemplates(merged);
  }

  // 4. Build updated ThemeProfile
  const labelColor =
    raw.textColor === "black"
      ? "#1d1d1f"
      : raw.textColor === "white" || !raw.textColor
        ? "#ffffff"
        : raw.textColor;

  const themeProfile = normalizeThemeProfile({
    ...currentTheme,
    wallpaperAssetId,
    wallpaperLibrary,
    iconSchemes: nextSchemes,
    activeIconSchemeId,
    iconSkins: importedIcons > 0 ? importedSkins : currentTheme.iconSkins,
    showAppNames: typeof raw.showAppLabels === "boolean" ? raw.showAppLabels : currentTheme.showAppNames,
    folderCloseButton:
      typeof raw.showFolderCloseBtn === "boolean"
        ? raw.showFolderCloseBtn
        : currentTheme.folderCloseButton,
    hideTopBar: typeof raw.showStatusBar === "boolean" ? !raw.showStatusBar : currentTheme.hideTopBar,
    dockStyle: mapNjjDockStyle(raw.homeDockTheme),
    desktopLabelColor: labelColor,
  });

  return {
    themeProfile,
    placedWidgets,
    importedIcons,
    importedWidgets: newDiy.length,
    hasWallpaper,
  };
}
