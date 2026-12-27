export type CustomAppIconId = `custom_app:${string}`;

export type IconId =
  | `feature:${string}`
  | "chat"
  | "music"
  | "calendar"
  | "settings"
  | "theme"
  | "resources"
  | "characters"
  | "worldbook_app"
  | "presets_app"
  | "regex_app"
  | "mcp_tools"
  | "cinema"
  | "health_app"
  | "couple_space";

// 桌面文件夹：以 folder: 前缀的 id 伪装成图标占一个格子参与拖拽/换页，
// 内容（名字 + 成员图标）另存 DesktopFolderMap。文件夹不允许进 dock。
export type FolderIconId = `folder:${string}`;

export function isFolderIconId(id: string): id is FolderIconId {
  return id.startsWith("folder:");
}

export function createFolderIconId(): FolderIconId {
  return `folder:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export type DesktopIconId = IconId | CustomAppIconId | FolderIconId;

export type IconPosition = { id: DesktopIconId; row: number; col: number };

export type IconMeta = {
  id: IconId;
  label: string;
  tone: string;
  placeholder: boolean;
  iconPath?: string;
  path?: string;
};

export const PAGE_1_DEFAULT: IconId[] = ["chat", "couple_space", "worldbook_app", "presets_app", "regex_app", "mcp_tools", "health_app", "cinema", "calendar"];

export const PAGE_2_DEFAULT: IconId[] = [
  "music",
];

// 第三页默认图标：留白给自定义小组件与拓展应用
export const PAGE_3_DEFAULT: IconId[] = [];

export const DOCK_DEFAULT: IconId[] = ["resources", "characters", "theme", "settings"];

export const ICONS: Record<IconId, IconMeta> = {
  chat: { id: "chat", label: "消息", tone: "var(--c-icon-green)", placeholder: false },
  music: { id: "music", label: "音乐", tone: "var(--c-icon-coral)", placeholder: false },
  calendar: { id: "calendar", label: "日历", tone: "var(--c-icon-rose)", placeholder: false },
  settings: { id: "settings", label: "设置", tone: "var(--c-icon-slate)", placeholder: false },
  theme: { id: "theme", label: "外观", tone: "var(--c-icon-violet)", placeholder: false },
  resources: { id: "resources", label: "黑匣子", tone: "var(--c-icon-teal)", placeholder: false },
  characters: {
    id: "characters",
    label: "档案",
    tone: "var(--c-icon-lilac)",
    placeholder: false,
    path: "/characters"
  },
  worldbook_app: { id: "worldbook_app", label: "世界书", tone: "var(--c-icon-blue)", placeholder: false },
  presets_app: { id: "presets_app", label: "预设", tone: "var(--c-icon-amber)", placeholder: false },
  regex_app: { id: "regex_app", label: "正则", tone: "var(--c-icon-teal)", placeholder: false },
  mcp_tools: { id: "mcp_tools", label: "MCP 工具", tone: "var(--c-icon-violet)", placeholder: false },
  cinema: { id: "cinema", label: "放映厅", tone: "var(--c-icon-rose)", placeholder: false },
  health_app: { id: "health_app", label: "健康", tone: "var(--c-icon-rose)", placeholder: false },
  couple_space: { id: "couple_space", label: "羁绊空间", tone: "var(--c-icon-rose)", placeholder: false },
};
