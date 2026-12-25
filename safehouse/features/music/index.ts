// features/music/index.ts
// Single pluggable registration entry for the Music feature (including Listen Together).
//
// How Music connects to Safehouse:
// 1. Desktop UI: registered via `registerApp` (appId: "music").
// 2. Chat Awareness (READ-ONLY): registered via `registerAppChatContext` so Chat
//    can read Listen Together status + local/cloud music summaries without importing
//    any Music files directly.
//
// To remove Music in the future: remove `registerMusicFeature()` from `lib/core/builtin-apps.ts`
// and delete the music files — Chat continues working cleanly.

import { lazy } from "react";
import { registerApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";
import { registerAppChatContext } from "@/lib/core/app-chat-context";
import { buildListenTogetherPromptHint, loadListenTogetherSession, loadNowPlayingSnapshot } from "@/lib/listen-together";
import { getMusicCloudSummary, getMusicLocalSummary, getMusicOnlineHint } from "@/lib/music-sync";
import { registerMusicTools } from "./tools";

let musicRegistered = false;

export function registerMusicFeature(): void {
    if (musicRegistered) return;
    musicRegistered = true;

    registerApp({
        id: "music",
        label: "音乐",
        Component: lazy(() => import("@/components/music/music-app")) as React.ComponentType<SafehouseAppHostProps>,
    });

    registerMusicTools();

    registerAppChatContext({
        appId: "music",
        label: "音乐",
        priority: 40,
        getSnapshot: (ctx) => {
            // Listen Together (一起听) applies to 1-on-1 chat with the active companion character.
            const promptBlock = !ctx.isGroup && ctx.characterId
                ? (buildListenTogetherPromptHint(ctx.characterId) ?? undefined)
                : undefined;

            let summary: string | undefined;
            if (!ctx.isGroup && ctx.characterId) {
                const lt = loadListenTogetherSession();
                const snap = loadNowPlayingSnapshot();
                if (lt && lt.characterId === ctx.characterId && snap) {
                    summary = `正在一起听：《${snap.title}》— ${snap.artist || "未知歌手"}`;
                }
            }

            return {
                summary,
                promptBlock,
                macros: {
                    musicLocal: getMusicLocalSummary(),
                    musicCloud: getMusicCloudSummary(),
                    musicOnlineHint: getMusicOnlineHint(),
                },
            };
        },
    });
}
