// features/music/index.ts
// Single pluggable registration entry for the Music feature (including Listen Together)
// using the unified `defineApp` contract:
// 1. Desktop UI & Navigation (`Component`)
// 2. Chat Awareness (`chatContext` — read-only Listen Together & library summary)
// 3. AI Tools (`MUSIC_TOOLS` with explicit `effect: "read" | "write"`)
//
// To remove Music in the future: remove `musicApp.register()` from `lib/core/builtin-apps.ts`
// and delete `features/music/` — Desktop and Chat continue working cleanly.

import { lazy, type ComponentType } from "react";
import { defineApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";
import type { AppChatContextProvider } from "@/lib/core/app-chat-context";
import {
  buildListenTogetherPromptHint,
  loadListenTogetherSession,
  loadNowPlayingSnapshot,
} from "@/lib/listen-together";
import { getMusicCloudSummary, getMusicLocalSummary, getMusicOnlineHint } from "@/lib/music-sync";
import { MusicShellOverlays } from "./shell-overlays";
import { MUSIC_TOOLS } from "./tools";

export const MUSIC_CHAT_CONTEXT: AppChatContextProvider = {
  appId: "music",
  label: "音乐",
  priority: 40,
  getSnapshot: (ctx) => {
    const promptBlock =
      !ctx.isGroup && ctx.characterId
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
};

export const musicApp = defineApp({
  id: "music",
  label: "音乐",
  Component: lazy(() => import("@/components/music/music-app")) as ComponentType<SafehouseAppHostProps>,
  ShellOverlay: MusicShellOverlays,
  chatContext: MUSIC_CHAT_CONTEXT,
  tools: MUSIC_TOOLS,
});

let musicRegistered = false;

export function registerMusicFeature(): void {
  if (musicRegistered) return;
  musicRegistered = true;
  musicApp.register();
}

export { MUSIC_TOOLS } from "./tools";
