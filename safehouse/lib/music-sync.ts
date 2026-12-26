// lib/music-sync.ts
// Music-owned persisted sync summary (local tracks + Netease playlists).
// Extracted from lib/chat-engine.ts so Chat never imports music-storage or music-service.

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { isNeteaseConfigured } from "./music-service";

const MUSIC_SYNC_KEY = "ai_phone_music_sync_v1";
registerKvMigration(MUSIC_SYNC_KEY);

export type MusicSyncData = {
    loggedIn: boolean;
    playlistSummary: string;
    localSummary: string;
    syncedAt: string; // ISO date
};

function loadMusicSyncData(): MusicSyncData | null {
    try {
        const raw = typeof window !== "undefined" ? kvGet(MUSIC_SYNC_KEY) : null;
        return raw ? (JSON.parse(raw) as MusicSyncData) : null;
    } catch {
        return null;
    }
}

function saveMusicSyncData(data: MusicSyncData): void {
    try {
        kvSet(MUSIC_SYNC_KEY, JSON.stringify(data));
    } catch { /* ignore */ }
}

export function clearMusicCloudSyncData(): void {
    const prev = loadMusicSyncData();
    saveMusicSyncData({
        loggedIn: false,
        playlistSummary: "",
        localSummary: prev?.localSummary ?? "",
        syncedAt: new Date().toISOString(),
    });
}

/** Read-only synchronous getter for local music summary. */
export function getMusicLocalSummary(): string {
    return loadMusicSyncData()?.localSummary ?? "";
}

/** Read-only synchronous getter for Netease playlist summary. */
export function getMusicCloudSummary(): string {
    return loadMusicSyncData()?.playlistSummary ?? "";
}

/** Read-only online search hint when Netease backend is configured. */
export function getMusicOnlineHint(): string {
    return isNeteaseConfigured()
        ? "- 你可以推荐任何歌曲，系统会在线搜索并播放。不局限于用户本地音乐库。\n"
        : "\n";
}
