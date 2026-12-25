// lib/music-sync.ts
// Music-owned persisted sync summary (local tracks + Netease playlists).
// Extracted from lib/chat-engine.ts so Chat never imports music-storage or music-service.

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { loadAllTracks } from "./music-storage";
import {
    isNeteaseConfigured,
    getUserPlaylists,
    getPlaylistTracks,
    checkLoginStatus,
    loadMusicApiConfig,
} from "./music-service";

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

/** Read-only: check persisted login status (no network). */
export async function isNeteaseLoggedIn(): Promise<boolean> {
    if (!isNeteaseConfigured()) return false;
    return loadMusicSyncData()?.loggedIn ?? false;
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

export async function buildMusicLocalMacro(): Promise<string> {
    return getMusicLocalSummary();
}

export async function buildMusicCloudMacro(): Promise<string> {
    return getMusicCloudSummary();
}

/**
 * Sync music data from all sources (local IndexedDB + Netease API).
 * Called by user via sync button. Persists results to KV store.
 */
export async function syncMusicData(): Promise<MusicSyncData> {
    let loggedIn = false;
    if (isNeteaseConfigured()) {
        try {
            const cfg = loadMusicApiConfig();
            const status = await checkLoginStatus(cfg.baseUrl);
            loggedIn = status.loggedIn;
        } catch { /* ignore */ }
    }

    let playlistSummary = "";
    if (loggedIn) {
        try {
            const playlists = await getUserPlaylists();
            const lines: string[] = [];
            const top = playlists.slice(0, 2);
            const trackResults = await Promise.all(top.map(pl => getPlaylistTracks(pl.id)));
            for (let i = 0; i < top.length; i++) {
                const songs = trackResults[i];
                if (songs.length > 0) {
                    lines.push(`歌单「${top[i].name}」：${songs.slice(0, 10).map(s => s.name).join("、")}`);
                }
            }
            playlistSummary = lines.join("\n");
        } catch { /* ignore */ }
    }

    let localSummary = "";
    try {
        const tracks = await loadAllTracks();
        if (tracks.length > 0) {
            localSummary = tracks.slice(0, 30).map(t => t.title).join("、");
        }
    } catch { /* ignore */ }

    const data: MusicSyncData = {
        loggedIn,
        playlistSummary,
        localSummary,
        syncedAt: new Date().toISOString(),
    };
    saveMusicSyncData(data);
    return data;
}
