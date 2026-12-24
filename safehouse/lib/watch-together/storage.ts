import type { WatchSession } from "./types";

const STORAGE_KEY = "safehouse_watch_sessions_v1";

export function loadWatchSessions(): WatchSession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WatchSession[]) : [];
  } catch {
    return [];
  }
}

export function saveWatchSessions(sessions: WatchSession[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.slice(0, 50)));
  } catch {
    // ignore quota errors
  }
}

export function upsertWatchSession(session: WatchSession): WatchSession[] {
  const list = loadWatchSessions();
  const idx = list.findIndex(item => item.id === session.id);
  const next = idx >= 0
    ? list.map(item => (item.id === session.id ? session : item))
    : [session, ...list];
  next.sort((a, b) => b.updatedAt - a.updatedAt);
  saveWatchSessions(next);
  return next;
}

export function deleteWatchSession(id: string): WatchSession[] {
  const next = loadWatchSessions().filter(item => item.id !== id);
  saveWatchSessions(next);
  return next;
}
