import { getMusicControlBridge } from "./music-control-bridge";
// lib/listen-together.ts
// 一起听歌状态管理：当前陪听角色、单次与累计时长持久化、当前歌曲与歌词实时快照（供聊天引擎感知）

const SESSION_KEY = "safehouse_listen_together_session_v1";
const TOTALS_KEY = "safehouse_listen_together_totals_v1";
const SNAPSHOT_KEY = "safehouse_listen_together_snapshot_v1";
const WIDGET_STYLE_KEY = "safehouse_music_widget_style_v1";
export const LISTEN_TOGETHER_EVENT = "safehouse-listen-together-updated";
export const MUSIC_WIDGET_STYLE_EVENT = "safehouse-music-widget-style-updated";

export type MusicWidgetStyle = "island_lyrics" | "island_title" | "desktop_lyrics" | "off";

export function getMusicWidgetStyle(): MusicWidgetStyle {
  if (typeof window === "undefined") return "island_lyrics";
  const raw = window.localStorage.getItem(WIDGET_STYLE_KEY);
  if (raw === "island_lyrics" || raw === "island_title" || raw === "desktop_lyrics" || raw === "off") {
    return raw;
  }
  return "island_lyrics";
}

export function setMusicWidgetStyle(style: MusicWidgetStyle): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(WIDGET_STYLE_KEY, style);
  window.dispatchEvent(new CustomEvent(MUSIC_WIDGET_STYLE_EVENT));
}

export type ListenTogetherSession = {
  characterId: string;
  startedAt: number; // ms
};

export type NowPlayingSnapshot = {
  trackId: string;
  title: string;
  artist: string;
  album?: string;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  currentLyric: string;
  lyricsContext: string;
  updatedAt: number;
};

function notifyUpdated(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(LISTEN_TOGETHER_EVENT));
}

export function loadListenTogetherSession(): ListenTogetherSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ListenTogetherSession>;
    if (typeof parsed.characterId === "string" && parsed.characterId) {
      return {
        characterId: parsed.characterId,
        startedAt: typeof parsed.startedAt === "number" ? parsed.startedAt : Date.now(),
      };
    }
  } catch { /* ignore */ }
  return null;
}

export function startListenTogether(characterId: string): ListenTogetherSession {
  const existing = loadListenTogetherSession();
  if (existing && existing.characterId === characterId) return existing;
  const session: ListenTogetherSession = { characterId, startedAt: Date.now() };
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch { /* ignore */ }
  notifyUpdated();
  return session;
}

export function stopListenTogether(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch { /* ignore */ }
  notifyUpdated();
}

export function loadListenTogetherTotals(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TOTALS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function getCharacterListenTotalSec(characterId: string): number {
  const totals = loadListenTogetherTotals();
  return Math.max(0, Math.floor(totals[characterId] || 0));
}

export function addCharacterListenSeconds(characterId: string, deltaSec: number): number {
  if (!characterId || deltaSec <= 0) return getCharacterListenTotalSec(characterId);
  const totals = loadListenTogetherTotals();
  const next = Math.floor((totals[characterId] || 0) + deltaSec);
  totals[characterId] = next;
  try {
    window.localStorage.setItem(TOTALS_KEY, JSON.stringify(totals));
  } catch { /* ignore */ }
  return next;
}

export function saveNowPlayingSnapshot(snapshot: NowPlayingSnapshot | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!snapshot) {
      window.localStorage.removeItem(SNAPSHOT_KEY);
    } else {
      window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
    }
  } catch { /* ignore */ }
}

export function loadNowPlayingSnapshot(): NowPlayingSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as NowPlayingSnapshot;
  } catch {
    return null;
  }
}

export function formatListenDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  if (hours > 0) return `${hours}小时${mins}分钟`;
  return `${Math.max(1, mins)}分钟`;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

/**
 * 为聊天引擎生成「正在一起听歌」的实时系统提示，让角色准确感知当前歌名、歌手、进度、歌词与累计一起听时长。
 */
export function buildListenTogetherPromptHint(characterId: string): string | null {
  const session = loadListenTogetherSession();
  if (!session || session.characterId !== characterId) return null;

  const live = getMusicControlBridge()?.getState();
  const cached = loadNowPlayingSnapshot();
  if (live && !live.currentTrack) return null;
  const snap: NowPlayingSnapshot | null = live?.currentTrack ? {
    currentLyric:"", lyricsContext:"",
    ...(cached?.trackId === live.currentTrack.id ? cached : {}),
    trackId:live.currentTrack.id, title:live.currentTrack.title, artist:live.currentTrack.artist || "",
    currentTimeSec:live.currentTime, durationSec:live.duration,isPlaying:live.isPlaying,updatedAt:Date.now(),
  } : cached;
  // 超过 30 分钟没更新则认为已离开播放器
  if (!snap || Date.now() - snap.updatedAt > 30 * 60_000) return null;

  const sessionSec = Math.max(60, Math.floor((Date.now() - session.startedAt) / 1000));
  const totalSec = Math.max(sessionSec, getCharacterListenTotalSec(characterId));
  const lines = [
    "【正在一起听歌】",
    `你正和用户一起听歌：《${snap.title}》 — ${snap.artist || "未知歌手"}${snap.album ? `（专辑：${snap.album}）` : ""}`,
    `播放状态：${snap.isPlaying ? "播放中" : "已暂停"}（${formatClock(snap.currentTimeSec)} / ${formatClock(snap.durationSec)}）`,
    `本次一起听：${formatListenDuration(sessionSec)} · 累计一起听：${formatListenDuration(totalSec)}`,
  ];
  if (snap.currentLyric) {
    lines.push(`当前唱到的歌词：${snap.currentLyric}`);
  }
  if (snap.lyricsContext) {
    lines.push(`附近歌词：\n${snap.lyricsContext}`);
  }
  lines.push("你可以自然地回应当前歌曲旋律、氛围或歌词，不要机械复述系统格式。");
  return lines.join("\n");
}
