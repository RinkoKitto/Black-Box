// components/music/music-float.tsx — Dynamic Island (灵动岛) & Desktop Lyrics floating music widget
"use client";

import { useEffect, useMemo, useState } from "react";
import { Pause, Play, SkipBack, SkipForward, X, Maximize2 } from "lucide-react";
import { useMusicPlayerOptional } from "@/lib/music-context";
import { loadCharacters } from "@/lib/character-storage";
import {
  getMusicWidgetStyle,
  LISTEN_TOGETHER_EVENT,
  loadListenTogetherSession,
  MUSIC_WIDGET_STYLE_EVENT,
  saveNowPlayingSnapshot,
  type MusicWidgetStyle,
} from "@/lib/listen-together";
import "@/styles/music.css";

type LrcLine = { time: number; text: string };

function parseLrcLines(lrc?: string): LrcLine[] {
  if (!lrc) return [];
  const lines: LrcLine[] = [];
  for (const raw of lrc.split("\n")) {
    const matches = [...raw.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    if (!matches.length) continue;
    const text = raw.replace(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g, "").trim();
    if (!text) continue;
    for (const m of matches) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const ms = m[3] ? parseInt(m[3].padEnd(3, "0"), 10) : 0;
      lines.push({ time: min * 60 + sec + ms / 1000, text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

export default function MusicFloat({ hidden }: { hidden?: boolean }) {
  const player = useMusicPlayerOptional();
  const [widgetStyle, setWidgetStyle] = useState<MusicWidgetStyle>(() => getMusicWidgetStyle());
  const [expanded, setExpanded] = useState(false);
  const [companionId, setCompanionId] = useState<string | null>(() => loadListenTogetherSession()?.characterId ?? null);

  useEffect(() => {
    const onStyle = () => setWidgetStyle(getMusicWidgetStyle());
    const onTogether = () => setCompanionId(loadListenTogetherSession()?.characterId ?? null);
    window.addEventListener(MUSIC_WIDGET_STYLE_EVENT, onStyle);
    window.addEventListener(LISTEN_TOGETHER_EVENT, onTogether);
    return () => {
      window.removeEventListener(MUSIC_WIDGET_STYLE_EVENT, onStyle);
      window.removeEventListener(LISTEN_TOGETHER_EVENT, onTogether);
    };
  }, []);

  const track = player?.currentTrack ?? null;
  const parsedLyrics = useMemo(() => parseLrcLines(track?.lyrics), [track?.lyrics]);

  const activeLyricIdx = useMemo(() => {
    if (!player || parsedLyrics.length === 0) return -1;
    const t = player.currentTime || 0;
    let idx = -1;
    for (let i = 0; i < parsedLyrics.length; i += 1) {
      if (parsedLyrics[i].time <= t + 0.25) idx = i;
      else break;
    }
    return idx;
  }, [parsedLyrics, player?.currentTime]);

  const activeLyricText = activeLyricIdx >= 0 ? parsedLyrics[activeLyricIdx]?.text || "" : "";

  const companionChar = useMemo(() => {
    if (!companionId) return null;
    return loadCharacters().find(c => c.id === companionId) ?? null;
  }, [companionId]);

  // 即使退出全屏播放器，也保持把实时歌名/歌词快照同步给聊天引擎
  const timeBucket = Math.floor((player?.currentTime || 0) / 5);
  useEffect(() => {
    if (!player || !track) return;
    const nearby = parsedLyrics
      .slice(Math.max(0, activeLyricIdx - 2), Math.min(parsedLyrics.length, activeLyricIdx + 4))
      .map(l => l.text)
      .filter(Boolean)
      .join("\n");
    saveNowPlayingSnapshot({
      trackId: track.id,
      title: track.title,
      artist: track.artist || "未知歌手",
      album: track.album,
      isPlaying: player.isPlaying,
      currentTimeSec: Math.floor(player.currentTime || 0),
      durationSec: Math.floor(player.duration || 0),
      currentLyric: activeLyricText,
      lyricsContext: nearby,
      updatedAt: Date.now(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, player?.isPlaying, activeLyricIdx, timeBucket, player?.duration]);

  if (!player || !track || hidden || player.floatDismissed || widgetStyle === "off") {
    return null;
  }

  const titleLabel = `${track.title}${track.artist ? ` - ${track.artist}` : ""}`;
  const displayLine =
    widgetStyle === "island_lyrics" && activeLyricText
      ? activeLyricText
      : titleLabel;

  // ── 桌面歌词（纯文本）模式 ──
  if (widgetStyle === "desktop_lyrics") {
    return (
      <div
        className="absolute left-1/2 -translate-x-1/2 z-[70] max-w-[88%] pointer-events-auto"
        style={{ top: "calc(10px + env(safe-area-inset-top, 0px))" }}
      >
        <button
          type="button"
          onClick={() => player.openFullPlayer()}
          className="px-3.5 py-1.5 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-[12.5px] font-medium text-white shadow-lg truncate max-w-full block"
          style={{ textShadow: "0 1px 6px rgba(0,0,0,0.65)" }}
        >
          {activeLyricText || titleLabel}
        </button>
      </div>
    );
  }

  // ── 灵动岛模式（默认：带歌词 / 歌名） ──
  return (
    <div
      className="absolute left-1/2 -translate-x-1/2 z-[75] pointer-events-auto"
      style={{ top: "calc(6px + env(safe-area-inset-top, 0px))" }}
    >
      {!expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex items-center gap-2.5 h-[32px] px-2.5 rounded-full bg-[#09090b] text-white shadow-[0_6px_22px_rgba(0,0,0,0.48)] border border-white/10 max-w-[260px] active:scale-[0.98] transition-all"
        >
          {/* 左侧迷你旋转封面（或一起听双小圆头像） */}
          <div className="relative flex items-center shrink-0">
            <div
              className="w-[22px] h-[22px] rounded-full overflow-hidden bg-neutral-800 border border-white/15 shrink-0"
              style={
                player.isPlaying
                  ? { animation: "safehouseIslandSpin 10s linear infinite" }
                  : undefined
              }
            >
              {track.coverUrl ? (
                <img src={track.coverUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[10px] text-white/70">♪</div>
              )}
            </div>
            {companionChar?.avatar && (
              <img
                src={companionChar.avatar}
                alt={companionChar.name}
                className="w-[15px] h-[15px] rounded-full object-cover -ml-1.5 ring-1 ring-rose-400/90 shrink-0"
              />
            )}
          </div>

          {/* 中间歌名或实时歌词 */}
          <span className="text-[12px] font-medium text-white/95 truncate min-w-0 flex-1 text-left">
            {displayLine}
          </span>

          {/* 右侧动态红粉声波柱（对齐 NJJ 灵动岛图1） */}
          <div className="flex items-end gap-[2px] h-[12px] shrink-0 pr-0.5">
            {[0, 1, 2, 3].map(i => (
              <span
                key={i}
                className="w-[2.2px] rounded-full bg-gradient-to-t from-[#FE3A3B] to-[#FF9A9E]"
                style={{
                  height: player.isPlaying ? "100%" : "35%",
                  transformOrigin: "bottom",
                  animation: player.isPlaying
                    ? `safehouseIslandEq ${0.55 + i * 0.14}s ease-in-out infinite alternate`
                    : "none",
                  animationDelay: `${i * 0.11}s`,
                }}
              />
            ))}
          </div>
        </button>
      ) : (
        /* 展开态灵动岛卡片 */
        <div className="w-[300px] rounded-[26px] bg-[#0b0b0e]/95 backdrop-blur-xl text-white border border-white/12 shadow-[0_14px_38px_rgba(0,0,0,0.65)] p-3.5 space-y-2.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                player.openFullPlayer();
              }}
              className="w-11 h-11 rounded-xl overflow-hidden bg-neutral-800 shrink-0 border border-white/10"
            >
              {track.coverUrl ? (
                <img src={track.coverUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-white/60">♪</div>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                player.openFullPlayer();
              }}
              className="min-w-0 flex-1 text-left"
            >
              <div className="text-[13.5px] font-semibold text-white truncate">{track.title}</div>
              <div className="text-[11px] text-white/60 truncate">
                {track.artist || "未知歌手"}
                {companionChar ? ` · 与 ${companionChar.name} 一起听` : ""}
              </div>
              {activeLyricText && (
                <div className="text-[11px] text-rose-300/90 truncate mt-0.5">{activeLyricText}</div>
              )}
            </button>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="p-1.5 rounded-full text-white/50 hover:text-white hover:bg-white/10 shrink-0"
              aria-label="收起灵动岛"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between pt-0.5">
            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                player.dismissFloat();
              }}
              className="text-[11px] text-white/45 hover:text-white/80 px-2 py-1"
            >
              隐藏
            </button>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => player.prev()}
                className="p-1.5 text-white/85 hover:text-white"
                aria-label="上一首"
              >
                <SkipBack className="w-4 h-4 fill-current" />
              </button>
              <button
                type="button"
                onClick={() => player.togglePlay()}
                className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center"
                aria-label={player.isPlaying ? "暂停" : "播放"}
              >
                {player.isPlaying ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => player.next()}
                className="p-1.5 text-white/85 hover:text-white"
                aria-label="下一首"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                player.openFullPlayer();
              }}
              className="inline-flex items-center gap-1 text-[11px] text-rose-300 hover:text-rose-200 px-2 py-1"
            >
              <Maximize2 className="w-3 h-3" />
              展开
            </button>
          </div>
        </div>
      )}

      <style>{`
        @keyframes safehouseIslandSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes safehouseIslandEq {
          0% { transform: scaleY(0.28); }
          100% { transform: scaleY(1); }
        }
      `}</style>
    </div>
  );
}
