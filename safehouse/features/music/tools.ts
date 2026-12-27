import { loadChatSettings } from "@/features/chat-settings/store";
import { loadListenTogetherSession } from "@/lib/listen-together";
// features/music/tools.ts
// Music AI tools (status, overview, playlist tracks, search, play, queue, switch).
// Owned by features/music/ and registered via lib/core/tool-registry so
// lib/tool-executor.ts has zero imports from music-*.

import { registerToolHandler, type RegisteredToolEntry, type ToolEffectKind } from "@/lib/core/tool-registry";
import { MUSIC_CONTROL_CAPABILITY_ID, getInternalCapability } from "@/lib/internal-capability-storage";
import { getMusicControlBridge } from "@/lib/music-control-bridge";
import { loadAllTracks, type MusicTrack } from "@/lib/music-storage";
import {
    checkLoginStatus,
    getNeteaseLyrics,
    getNeteaseSongDetail,
    getPlaylistTracks,
    getUserPlaylists,
    getUserRecord,
    isNeteaseConfigured,
    loadMusicApiConfig,
    unifiedSearch,
    type NeteaseSearchResult,
} from "@/lib/music-service";
import {
    clampToolInteger,
    cleanToolString,
    truncate,
    type ToolCall,
    type ToolExecutionContext,
    type ToolResult,
} from "@/lib/tools/tool-shared";

const MUSIC_REGISTERED_TOOLS_META: ReadonlyArray<{ name: string; effect: ToolEffectKind }> = [
    { name: "查看音乐状态", effect: "read" },
    { name: "查看音乐库概览", effect: "read" },
    { name: "查看歌单歌曲", effect: "read" },
    { name: "搜索音乐", effect: "read" },
    { name: "播放音乐", effect: "write" },
    { name: "加入播放列表", effect: "write" },
    { name: "切换音乐", effect: "write" },
];

function musicToolSuccess(
    name: string,
    data: unknown,
    options?: { continueConversation?: boolean; userNotice?: string; persistToHistory?: boolean },
): ToolResult {
    return {
        name,
        success: true,
        data: truncate(typeof data === "string" ? data : JSON.stringify(data, null, 2)),
        continueConversation: options?.continueConversation ?? true,
        persistToHistory: options?.persistToHistory ?? true,
        ...(options?.userNotice ? { userNotice: options.userNotice } : {}),
    };
}

function getMusicBridgeResult(toolName: string) {
    const bridge = getMusicControlBridge();
    if (!bridge) {
        return {
            result: {
                name: toolName,
                success: false,
                error: "音乐播放器未就绪",
                continueConversation: false,
                persistToHistory: false,
                userNotice: "音乐播放器未就绪",
            } as ToolResult,
            bridge: null,
        };
    }
    return { result: null, bridge };
}

function formatMusicTrackForTool(track: MusicTrack): Record<string, unknown> {
    return {
        source: track.id.startsWith("netease_") ? "netease" : "local",
        songId: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        duration: Math.round(track.duration || 0),
        liked: track.liked,
    };
}

function formatNeteaseTrackForTool(track: NeteaseSearchResult): Record<string, unknown> {
    return {
        source: "netease",
        songId: track.id,
        title: track.name,
        artist: track.artists,
        album: track.album,
        duration: Math.round((track.duration || 0) / 1000),
    };
}

function neteaseResultToTrack(result: NeteaseSearchResult): MusicTrack {
    return {
        id: `netease_${result.id}`,
        title: result.name,
        artist: result.artists || "未知歌手",
        album: result.album,
        duration: result.duration / 1000,
        coverUrl: result.coverUrl,
        liked: false,
        addedAt: new Date().toISOString(),
    };
}

async function getMusicLoginSummary(): Promise<{ configured: boolean; loggedIn: boolean; nickname?: string }> {
    const configured = isNeteaseConfigured();
    if (!configured) return { configured: false, loggedIn: false };
    const cfg = loadMusicApiConfig();
    const status: { loggedIn: boolean; nickname?: string } = await checkLoginStatus(cfg.baseUrl).catch(() => ({ loggedIn: false }));
    return { configured: true, loggedIn: status.loggedIn, ...(status.nickname ? { nickname: status.nickname } : {}) };
}

async function resolveMusicTrackById(source: string, songId: unknown): Promise<MusicTrack | null> {
    const rawId = String(songId).trim();
    if (!rawId) return null;
    const normalizedSource = source.toLowerCase();
    if (normalizedSource === "local" || rawId.startsWith("trk_")) {
        const tracks = await loadAllTracks();
        return tracks.find(track => track.id === rawId) || null;
    }
    const numericId = Number(String(rawId).replace(/^netease_/, ""));
    if (!Number.isFinite(numericId) || numericId <= 0) return null;
    const [detail, lyrics] = await Promise.all([
        getNeteaseSongDetail(numericId).catch(() => null),
        getNeteaseLyrics(numericId).catch(() => ""),
    ]);
    return {
        id: `netease_${numericId}`,
        title: detail?.name || `网易云歌曲 ${numericId}`,
        artist: detail?.artists || "未知歌手",
        duration: 0,
        coverUrl: detail?.coverUrl,
        lyrics,
        liked: false,
        addedAt: new Date().toISOString(),
    };
}

function executeMusicStatusTool(toolName: string): ToolResult {
    const { result, bridge } = getMusicBridgeResult(toolName);
    if (result || !bridge) return result!;
    const state = bridge.getState();
    return musicToolSuccess(toolName, {
        currentTrack: state.currentTrack ? formatMusicTrackForTool(state.currentTrack) : null,
        isPlaying: state.isPlaying,
        playMode: state.playMode,
        currentTime: Math.round(state.currentTime),
        duration: Math.round(state.duration),
        queue: state.queue.slice(0, 30).map(formatMusicTrackForTool),
        queueCount: state.queue.length,
    });
}

async function executeMusicOverviewTool(args: Record<string, unknown>): Promise<ToolResult> {
    const playlistLimit = clampToolInteger(args.playlistLimit ?? args.playlist_limit, 1, 30, 12);
    const localLimit = clampToolInteger(args.localLimit ?? args.local_limit, 1, 50, 20);
    const [localTracks, playlists, recentTracks, login] = await Promise.all([
        loadAllTracks().catch(() => []),
        isNeteaseConfigured() ? getUserPlaylists().catch(() => []) : Promise.resolve([]),
        isNeteaseConfigured() ? getUserRecord(1).catch(() => []) : Promise.resolve([]),
        getMusicLoginSummary(),
    ]);

    return musicToolSuccess("查看音乐库概览", {
        netease: login,
        localTracks: localTracks.slice(0, localLimit).map(formatMusicTrackForTool),
        localTrackCount: localTracks.length,
        playlists: playlists.slice(0, playlistLimit).map(playlist => ({
            playlistId: playlist.id,
            name: playlist.name,
            trackCount: playlist.trackCount,
            creator: playlist.creator,
        })),
        playlistCount: playlists.length,
        recentTracks: recentTracks.slice(0, 15).map(formatNeteaseTrackForTool),
    });
}

async function executeMusicPlaylistTracksTool(args: Record<string, unknown>): Promise<ToolResult> {
    const playlistId = Number(args.playlistId ?? args.playlist_id ?? args.id);
    if (!Number.isFinite(playlistId) || playlistId <= 0) {
        return { name: "查看歌单歌曲", success: false, error: "缺少有效 playlistId" };
    }
    const offset = clampToolInteger(args.offset, 0, 10000, 0);
    const limit = clampToolInteger(args.limit, 1, 50, 30);
    const tracks = await getPlaylistTracks(playlistId);
    return musicToolSuccess("查看歌单歌曲", {
        playlistId,
        offset,
        limit,
        total: tracks.length,
        tracks: tracks.slice(offset, offset + limit).map(formatNeteaseTrackForTool),
    });
}

async function executeMusicSearchTool(args: Record<string, unknown>): Promise<ToolResult> {
    const query = cleanToolString(args.query ?? args.keyword ?? args.q, 120);
    if (!query) return { name: "搜索音乐", success: false, error: "缺少搜索关键词 query" };
    const limit = clampToolInteger(args.limit, 1, 20, 10);
    const results = await unifiedSearch(query);
    return musicToolSuccess("搜索音乐", {
        query,
        results: results.slice(0, limit).map(result => ({
            source: result.source,
            songId: result.source === "local" ? result.localTrack?.id : result.neteaseResult?.id,
            title: result.title,
            artist: result.artist,
        })),
    });
}

async function executeMusicPlayTool(args: Record<string, unknown>): Promise<ToolResult> {
    const { result, bridge } = getMusicBridgeResult("播放音乐");
    if (result || !bridge) return result!;

    const source = cleanToolString(args.source, 20);
    const songId = args.songId ?? args.song_id ?? args.id;
    const query = cleanToolString(args.query ?? args.keyword ?? args.title, 160);

    if (songId !== undefined && songId !== null && String(songId).trim()) {
        const track = await resolveMusicTrackById(source, songId);
        if (!track) return { name: "播放音乐", success: false, error: "没有找到指定歌曲" };
        const played = await bridge.playTrack(track);
        if (!played.ok) return {name:"播放音乐",success:false,error:played.message};
        return musicToolSuccess("播放音乐", played, {
            continueConversation: false,
            persistToHistory: false,
            userNotice: played.message,
        });
    }

    if (!query) return { name: "播放音乐", success: false, error: "缺少 query 或 songId" };
    const played = await bridge.playByQuery(query);
    if (!played.ok) return {name:"播放音乐",success:false,error:played.message};
        return musicToolSuccess("播放音乐", played, {
        continueConversation: false,
        persistToHistory: false,
        userNotice: played.message,
    });
}

async function executeMusicQueueTool(args: Record<string, unknown>): Promise<ToolResult> {
    const { result, bridge } = getMusicBridgeResult("加入播放列表");
    if (result || !bridge) return result!;

    const limit = clampToolInteger(args.limit, 1, 50, 10);
    const replace = Boolean(args.replace);
    const playFirst = Boolean(args.playFirst ?? args.play_first);
    const playlistId = args.playlistId ?? args.playlist_id;
    const source = cleanToolString(args.source, 20);
    const songId = args.songId ?? args.song_id ?? args.id;
    const query = cleanToolString(args.query ?? args.keyword ?? args.title, 160);

    let tracks: MusicTrack[] = [];
    if (playlistId !== undefined && playlistId !== null && String(playlistId).trim()) {
        const pid = Number(playlistId);
        if (!Number.isFinite(pid) || pid <= 0) return { name: "加入播放列表", success: false, error: "playlistId 无效" };
        tracks = (await getPlaylistTracks(pid)).slice(0, limit).map(neteaseResultToTrack);
    } else if (songId !== undefined && songId !== null && String(songId).trim()) {
        const track = await resolveMusicTrackById(source, songId);
        if (track) tracks = [track];
    } else if (query) {
        const results = await unifiedSearch(query);
        tracks = results
            .slice(0, limit)
            .map(result => (result.source === "local" && result.localTrack ? result.localTrack : result.neteaseResult ? neteaseResultToTrack(result.neteaseResult) : null))
            .filter(Boolean) as MusicTrack[];
    }

    if (tracks.length === 0) return { name: "加入播放列表", success: false, error: "没有找到可加入播放列表的歌曲" };
    const queued = await bridge.addToQueue(tracks, { replace, playFirst });
    if (!queued.ok) return {name:"加入播放列表",success:false,error:queued.message};
    return musicToolSuccess("加入播放列表", {
        ...queued,
        queue: queued.queue.slice(0, 30).map(formatMusicTrackForTool),
        queueCount: queued.queue.length,
    }, {
        continueConversation: false,
        persistToHistory: false,
        userNotice: queued.message,
    });
}

async function executeMusicSwitchTool(args: Record<string, unknown>): Promise<ToolResult> {
    const { result, bridge } = getMusicBridgeResult("切换音乐");
    if (result || !bridge) return result!;
    const action = cleanToolString(args.action ?? args.type, 20);
    const normalizedAction = action === "previous" ? "prev" : action === "play" ? "resume" : action;
    const labels: Record<string, string> = {
        next: "已切到下一首",
        prev: "已切到上一首",
        pause: "已暂停音乐",
        resume: "已继续播放",
        stop: "已停止播放",
    };
    switch (normalizedAction) {
        case "next":
            if (!await bridge.switchTrack(1)) throw new Error("无法切到下一首，请检查队列和音源");
            break;
        case "prev":
        case "previous":
            if (!await bridge.switchTrack(-1)) throw new Error("无法切到上一首，请检查队列和音源");
            break;
        case "pause":
            bridge.pause();
            break;
        case "resume":
        case "play":
            if (!await bridge.resumeChecked()) throw new Error("播放未开始");
            break;
        case "stop":
            bridge.stop();
            break;
        default:
            return { name: "切换音乐", success: false, error: "action 必须是 next、prev、pause、resume 或 stop" };
    }
    return musicToolSuccess("切换音乐", labels[normalizedAction] || "已执行网易云音乐操作", {
        continueConversation: false,
        persistToHistory: false,
        userNotice: labels[normalizedAction] || "已执行网易云音乐操作",
    });
}

async function executeMusicControlTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(MUSIC_CONTROL_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "网易云音乐能力未启用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "网易云音乐能力未启用",
        };
    }

    if (context?.appId !== "chat" && context?.appId !== "group_chat") {
        return {
            name: call.name,
            success: false,
            error: "当前场景暂不支持网易云音乐动作",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "当前场景暂不支持网易云音乐动作",
        };
    }

    try {
        switch (call.name) {
            case "查看音乐状态":
                return executeMusicStatusTool(call.name);
            case "查看音乐库概览":
                return await executeMusicOverviewTool(call.args);
            case "查看歌单歌曲":
                return await executeMusicPlaylistTracksTool(call.args);
            case "搜索音乐":
                return await executeMusicSearchTool(call.args);
            case "播放音乐":
                return await executeMusicPlayTool(call.args);
            case "加入播放列表":
                return await executeMusicQueueTool(call.args);
            case "切换音乐":
                return await executeMusicSwitchTool(call.args);
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${call.name}失败：${message}`,
        };
    }

    return {
        name: call.name,
        success: false,
        error: "未知网易云音乐动作",
        continueConversation: false,
        persistToHistory: false,
        userNotice: "未知网易云音乐动作",
    };
}

export const MUSIC_TOOLS: RegisteredToolEntry[] = MUSIC_REGISTERED_TOOLS_META.map(
    ({ name, effect }) => ({
        name,
        ownerFeature: "music",
        effect,
        handler: async (call, ctx) => {
            if(effect==="write") {
                const owner=loadListenTogetherSession();
                const settings=loadChatSettings(ctx.characterId);
                if(!ctx.characterId || !settings.allowCharChangeSong || (owner && owner.characterId!==ctx.characterId))
                    return {name,success:false,error:"当前角色未获换歌权限"};
                if(settings.charChangeSongScope==="playlist" && name!=="切换音乐"){
                    const args=call.arguments || {};
                    const query=String(args.query||args.keyword||args.title||"").trim().toLowerCase();
                    const id=String(args.songId||args.id||"");
                    const track=getMusicControlBridge()?.getState().queue.find(t=>id ? t.id===id || t.id==="netease_"+id : !!query && t.title.toLowerCase().includes(query));
                    if(!track || name!=="播放音乐") return {name,success:false,error:"仅限当前播放列表内点歌"};
                    call={...call,arguments:{songId:track.id.replace(/^netease_/,""),source:track.id.startsWith("netease_")?"netease":"local"}};
                }
            }
            const res = await executeMusicControlTool(
                { name: call.name, args: call.arguments },
                {
                    appId: ctx.isGroup ? "group_chat" : "chat",
                    characterId: ctx.characterId,
                    sessionId: ctx.sessionId,
                    requestId: ctx.requestId,
                    sourceEngine: ctx.isGroup ? "group_chat" : "chat",
                },
            );
            return {
                name: res.name,
                success: res.success,
                data: res.data,
                error: res.error,
                continueConversation: res.continueConversation,
                persistToHistory: res.persistToHistory,
                userNotice: res.userNotice,
            };
        },
    }),
);

let musicToolsRegistered = false;

export function registerMusicTools(): void {
    if (musicToolsRegistered) return;
    musicToolsRegistered = true;
    for (const entry of MUSIC_TOOLS) {
        registerToolHandler(entry);
    }
}
