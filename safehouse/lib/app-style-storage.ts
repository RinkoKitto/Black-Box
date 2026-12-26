"use client";

import { kvGet, kvSet } from "@/lib/kv-db";

export type AppStyleId =
  | "chat"
  | "reading"
  | "cinema"
  | "health"
  | "worldbook"
  | "characters"
  | "music"
  | "couple_space";

export type AppStylePreset = {
  id: string;
  name: string;
  css: string;
  updatedAt: string;
};

export type AppStyleState = {
  css: string;
  accentColor: string;
  presets: AppStylePreset[];
};

export const APP_STYLE_UPDATED_EVENT = "safehouse-app-style-updated";

export const APP_STYLE_META: Record<
  AppStyleId,
  {
    title: string;
    scope: string;
    selectors: Array<{ code: string; desc: string }>;
    starters?: Array<{ name: string; css: string }>;
  }
> = {
  chat: {
    title: "聊天界面美化",
    scope: ".chat-app",
    selectors: [
      { code: ".chat-header", desc: "顶部标题栏背景与文字" },
      { code: ".chat-bubble-role-user", desc: "我方发送的消息气泡" },
      { code: ".chat-bubble-role-assistant", desc: "TA 的消息气泡" },
      { code: ".chat-input-bar", desc: "底部输入框栏" },
      { code: ".chat-tab-bar", desc: "底部消息/通讯录导航栏" },
      { code: "--c-bubble-self / --c-bubble-other", desc: "气泡底色 CSS 变量" },
    ],
    starters: [
      {
        name: "清爽基础白蓝",
        css: `:root {
  --c-page-body-bg: #f4f7fb;
  --c-header-bg: rgba(255, 255, 255, 0.88);
  --c-bubble-self: #007aff;
  --c-bubble-other: #ffffff;
  --c-icon-active: #007aff;
}
.chat-bubble-role-user {
  color: #ffffff !important;
  border-radius: 18px 18px 6px 18px !important;
  box-shadow: 0 2px 8px rgba(0, 122, 255, 0.16);
}
.chat-bubble-role-assistant {
  color: #1d1d1f !important;
  border-radius: 18px 18px 18px 6px !important;
  border: 1px solid rgba(15, 23, 42, 0.06);
}`,
      },
      {
        name: "柔雾樱花粉",
        css: `:root {
  --c-page-body-bg: #fdf6f8;
  --c-header-bg: rgba(255, 250, 252, 0.9);
  --c-bubble-self: #ff8fb1;
  --c-bubble-other: #ffffff;
  --c-icon-active: #f472b6;
}
.chat-bubble-role-user {
  color: #ffffff !important;
  border-radius: 18px !important;
}`,
      },
      {
        name: "极简雾灰",
        css: `:root {
  --c-page-body-bg: #f3f4f6;
  --c-header-bg: rgba(248, 249, 250, 0.9);
  --c-bubble-self: #27272a;
  --c-bubble-other: #ffffff;
  --c-icon-active: #18181b;
}
.chat-bubble-role-user {
  color: #ffffff !important;
  border-radius: 16px !important;
}`,
      },
    ],
  },
  reading: {
    title: "一起看书美化",
    scope: '[data-app-style="reading"]',
    selectors: [
      { code: '[data-app-style="reading"]', desc: "阅读器整体背景与字体" },
      { code: "header", desc: "顶部导航栏" },
      { code: "button", desc: "按钮与标签样式" },
    ],
  },
  cinema: {
    title: "一起看电影美化",
    scope: '[data-app-style="cinema"]',
    selectors: [
      { code: ".page-shell", desc: "放映厅整体页面底色" },
      { code: ".page-header", desc: "顶部标题栏" },
      { code: ".rounded-2xl", desc: "场次卡片与聊天框" },
    ],
  },
  health: {
    title: "健康页面美化",
    scope: '[data-app-style="health"]',
    selectors: [
      { code: ".sh-health-shell", desc: "健康页面整体底色" },
      { code: ".sh-glass-card", desc: "毛玻璃数据卡片" },
      { code: ".sh-health-title", desc: "大标题文字样式" },
    ],
  },
  worldbook: {
    title: "世界书美化",
    scope: '[data-app-style="worldbook"]',
    selectors: [
      { code: ".page-shell", desc: "世界书页面底色" },
      { code: ".page-header", desc: "顶部标题栏" },
      { code: "button", desc: "条目与操作按钮" },
    ],
  },
  characters: {
    title: "角色名册美化",
    scope: '[data-app-style="characters"]',
    selectors: [
      { code: ".page-shell", desc: "名册整体背景" },
      { code: ".page-header", desc: "顶部导航栏" },
      { code: "button", desc: "角色卡片与操作按钮" },
    ],
  },
  music: {
    title: "一起听美化",
    scope: '[data-app-style="music"]',
    selectors: [
      { code: '[data-app-style="music"]', desc: "音乐页整体容器" },
      { code: "button", desc: "歌单与播放控制按钮" },
    ],
  },
  couple_space: {
    title: "情侣空间美化",
    scope: '[data-app-style="couple_space"]',
    selectors: [
      { code: '[data-app-style="couple_space"]', desc: "情侣空间整体容器" },
      { code: "button", desc: "入口卡片与交互按钮" },
    ],
  },
};

function storageKey(appId: AppStyleId): string {
  return `safehouse_app_style_v1_${appId}`;
}

export function loadAppStyle(appId: AppStyleId): AppStyleState {
  const fallbackCss = appId === "chat" ? kvGet("chat-app-custom-css") || "" : "";
  const raw = kvGet(storageKey(appId));
  if (!raw) {
    return { css: fallbackCss, accentColor: "", presets: [] };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<AppStyleState>;
    return {
      css: typeof parsed.css === "string" ? parsed.css : fallbackCss,
      accentColor: typeof parsed.accentColor === "string" ? parsed.accentColor : "",
      presets: Array.isArray(parsed.presets) ? parsed.presets : [],
    };
  } catch {
    return { css: fallbackCss, accentColor: "", presets: [] };
  }
}

export function saveAppStyle(appId: AppStyleId, next: AppStyleState): void {
  kvSet(storageKey(appId), JSON.stringify(next));
  if (appId === "chat") {
    kvSet("chat-app-custom-css", buildEffectiveAppCss(appId, next));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("chat-app-css-updated"));
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(APP_STYLE_UPDATED_EVENT, { detail: { appId } }));
  }
}

export function buildEffectiveAppCss(appId: AppStyleId, state: AppStyleState): string {
  const parts: string[] = [];
  if (state.accentColor) {
    parts.push(
      `:root { --c-icon-active: ${state.accentColor}; --app-accent: ${state.accentColor}; }`,
    );
    if (appId === "chat") {
      parts.push(
        `.chat-bubble-role-user { background-color: ${state.accentColor} !important; color: #ffffff !important; }`,
      );
    }
  }
  if (state.css.trim()) {
    parts.push(state.css.trim());
  }
  return parts.join("\n\n");
}
