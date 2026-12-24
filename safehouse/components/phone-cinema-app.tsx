"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookmarkPlus,
  Camera,
  Check,
  ChevronLeft,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Play,
  RotateCw,
  Search,
  Send,
  Sparkles,
  Subtitles,
  Ticket,
  Trash2,
  Tv,
  Upload,
  X,
} from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { AppStyleInjector } from "@/components/ui/app-style-drawer";
import { loadCharacters } from "@/lib/character-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import type { Character } from "@/lib/character-types";
import {
  getCharacterWorldGroupId,
  loadCharacterWorldGroups,
  type CharacterWorldGroup,
} from "@/lib/character-world-storage";
import type { SubtitleCue, WatchChatMessage, WatchSession, WatchSourceType } from "@/lib/watch-together/types";
import {
  formatTimeSec,
  getRecentSubtitles,
  parseSubtitleText,
  parseVideoLink,
} from "@/lib/watch-together/parser";
import {
  deleteWatchSession,
  loadWatchSessions,
  upsertWatchSession,
} from "@/lib/watch-together/storage";
import { generateWatchMemoryCard, generateWatchReply } from "@/lib/watch-together/engine";
import { createPalaceMemory } from "@/lib/memory-palace/store";

type CinemaView = "list" | "create" | "room";
type AutoAskMode = "off" | "smart" | "3m" | "5m" | "10m" | "20m";

type DanmakuBubble = {
  id: string;
  author: string;
  text: string;
  lane: number;
};

function formatDateShort(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function captureVideoFrame(video: HTMLVideoElement | null): string | null {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  try {
    const maxW = 512;
    const scale = Math.min(1, maxW / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.68);
  } catch {
    // Cross-origin video without CORS headers cannot be read via canvas
    return null;
  }
}

export function PhoneCinemaApp({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState<CinemaView>("list");
  const [sessions, setSessions] = useState<WatchSession[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [worldGroups, setWorldGroups] = useState<CharacterWorldGroup[]>([]);

  // Create form state
  const [sourceType, setSourceType] = useState<WatchSourceType>("local");
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [localObjectUrl, setLocalObjectUrl] = useState<string | null>(null);
  const [sourceUrl, setSourceUrl] = useState("");
  const [movieTitle, setMovieTitle] = useState("");
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);
  const [hasWatched, setHasWatched] = useState(false);
  const [charSearch, setCharSearch] = useState("");
  const [charWorldFilter, setCharWorldFilter] = useState("all");
  const [createError, setCreateError] = useState<string | null>(null);

  // Active room state
  const [activeSession, setActiveSession] = useState<WatchSession | null>(null);
  const [subtitles, setSubtitles] = useState<SubtitleCue[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [sending, setSending] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [showDanmaku, setShowDanmaku] = useState(true);
  const [autoCompanion, setAutoCompanion] = useState(false);
  const [danmakus, setDanmakus] = useState<DanmakuBubble[]>([]);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showRoomMenu, setShowRoomMenu] = useState(false);
  const [aiCallCount, setAiCallCount] = useState(0);
  const [autoAskMode, setAutoAskMode] = useState<AutoAskMode>("off");
  const [saveCardOnEnd, setSaveCardOnEnd] = useState(true);
  const lastSmartAskSecRef = useRef<number>(-999);
  const prevTimeSecRef = useRef<number>(0);

  const userIdentity = useMemo(
    () => (typeof window !== "undefined" ? resolveUserIdentity() : null),
    [],
  );

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const seekBy = (delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    const next = Math.max(0, Math.min(v.duration || 0, v.currentTime + delta));
    v.currentTime = next;
    setCurrentTimeSec(next);
  };

  const cycleSpeed = () => {
    const speeds = [1, 1.25, 1.5, 2];
    const next = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
    setPlaybackRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  // 观影记忆卡弹窗状态
  const [memoryCardOpen, setMemoryCardOpen] = useState(false);
  const [memoryCardText, setMemoryCardText] = useState("");
  const [memoryCardBusy, setMemoryCardBusy] = useState(false);
  const [memoryCardSaved, setMemoryCardSaved] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
  const reselectLocalRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSessions(loadWatchSessions());
    setCharacters(loadCharacters());
    setWorldGroups(loadCharacterWorldGroups());
  }, []);

  useEffect(() => {
    return () => {
      if (localObjectUrl) URL.revokeObjectURL(localObjectUrl);
    };
  }, [localObjectUrl]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeSession?.messages.length]);

  const charMap = useMemo(() => {
    const map = new Map<string, Character>();
    for (const c of characters) map.set(c.id, c);
    return map;
  }, [characters]);

  const filteredChars = useMemo(() => {
    const q = charSearch.trim().toLowerCase();
    return characters.filter(c => {
      if (charWorldFilter !== "all" && getCharacterWorldGroupId(c.id) !== charWorldFilter) {
        return false;
      }
      if (q && !c.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [characters, charSearch, charWorldFilter]);

  const parsedLink = useMemo(() => parseVideoLink(sourceUrl), [sourceUrl]);

  const pushDanmaku = (author: string, text: string) => {
    const id = `dm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const lane = Math.floor(Math.random() * 3);
    setDanmakus(prev => [...prev.slice(-8), { id, author, text, lane }]);
    setTimeout(() => {
      setDanmakus(prev => prev.filter(item => item.id !== id));
    }, 6500);
  };

  const resetCreateForm = () => {
    setSourceType("local");
    setLocalFile(null);
    setSourceUrl("");
    setMovieTitle("");
    setSelectedCharIds(characters.length > 0 ? [characters[0].id] : []);
    setHasWatched(false);
    setCharSearch("");
    setCharWorldFilter("all");
    setCreateError(null);
  };

  const handleSelectLocalVideo = (file: File | null) => {
    if (!file) return;
    if (localObjectUrl) URL.revokeObjectURL(localObjectUrl);
    const url = URL.createObjectURL(file);
    setLocalFile(file);
    setLocalObjectUrl(url);
    if (!movieTitle.trim()) {
      setMovieTitle(file.name.replace(/\.[^.]+$/, ""));
    }
  };

  const handleLoadSubtitleFile = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    const parsed = parseSubtitleText(text);
    setSubtitles(parsed);
  };

  const handleStartScreening = () => {
    setCreateError(null);
    if (sourceType === "local" && !localFile) {
      setCreateError("请先选择一部本地影片");
      return;
    }
    if (sourceType === "link" && parsedLink.kind === "invalid") {
      setCreateError(parsedLink.reason);
      return;
    }
    if (selectedCharIds.length === 0) {
      setCreateError("请至少选择一位陪看角色");
      return;
    }
    const title = movieTitle.trim() || (localFile ? localFile.name.replace(/\.[^.]+$/, "") : "未命名影片");
    const now = Date.now();
    const session: WatchSession = {
      id: `watch_${now}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      sourceType,
      sourceUrl: sourceType === "link" ? sourceUrl.trim() : undefined,
      localFileName: sourceType === "local" ? localFile?.name : undefined,
      characterIds: [...selectedCharIds],
      hasWatched,
      lastPositionSec: 0,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    const nextList = upsertWatchSession(session);
    setSessions(nextList);
    setActiveSession(session);
    setCurrentTimeSec(0);
    setAiCallCount(0);
    setAutoAskMode("off");
    lastSmartAskSecRef.current = -999;
    setRoomError(null);
    setView("room");
  };

  const openExistingSession = (session: WatchSession) => {
    setActiveSession(session);
    setCurrentTimeSec(session.lastPositionSec || 0);
    setAiCallCount(0);
    setAutoAskMode("off");
    lastSmartAskSecRef.current = -999;
    setSubtitles([]);
    setRoomError(null);
    setAutoCompanion(false);
    setView("room");
  };

  const updateActiveSession = (updater: (prev: WatchSession) => WatchSession) => {
    setActiveSession(prev => {
      if (!prev) return prev;
      const next = updater(prev);
      setSessions(upsertWatchSession(next));
      return next;
    });
  };

  const triggerAiResponse = async (mode: "user_chat" | "ask" | "auto", userText?: string) => {
    if (!activeSession || sending) return;
    const roomChars = activeSession.characterIds
      .map(id => charMap.get(id))
      .filter((c): c is Character => Boolean(c));
    if (roomChars.length === 0) {
      setRoomError("找不到陪看角色，请新建放映并重新选择角色");
      return;
    }

    const timeSec = videoRef.current ? videoRef.current.currentTime : currentTimeSec;
    setSending(true);
    setRoomError(null);

    let workingSession = activeSession;
    if (mode === "user_chat" && userText?.trim()) {
      const userMsg: WatchChatMessage = {
        id: `wm_${Date.now()}_u`,
        role: "user",
        text: userText.trim(),
        videoTimeSec: timeSec,
        createdAt: Date.now(),
      };
      workingSession = {
        ...activeSession,
        lastPositionSec: timeSec,
        messages: [...activeSession.messages, userMsg],
        updatedAt: Date.now(),
      };
      updateActiveSession(() => workingSession);
      setChatInput("");
    }

    try {
      setAiCallCount(c => c + 1);
      const frameDataUrl = captureVideoFrame(videoRef.current);
      const recentSubs = getRecentSubtitles(subtitles, timeSec, 90);
      const replies = await generateWatchReply({
        session: workingSession,
        characters: roomChars,
        userText: userText?.trim(),
        videoTimeSec: timeSec,
        recentSubtitles: recentSubs || undefined,
        frameDataUrl,
        mode,
      });

      const newMessages: WatchChatMessage[] = replies.map((r, idx) => ({
        id: `wm_${Date.now()}_c_${idx}`,
        role: "character",
        characterId: r.characterId,
        characterName: r.characterName,
        text: r.text,
        danmaku: r.danmaku,
        videoTimeSec: timeSec,
        createdAt: Date.now() + idx,
      }));

      updateActiveSession(prev => ({
        ...prev,
        lastPositionSec: timeSec,
        messages: [...prev.messages, ...newMessages],
        updatedAt: Date.now(),
      }));

      if (showDanmaku) {
        for (const r of replies) {
          pushDanmaku(r.characterName, r.danmaku || r.text.slice(0, 20));
        }
      }
    } catch (err) {
      setRoomError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  // Optional auto-companion timer (every 45s while playing)
  useEffect(() => {
    if (view !== "room" || !autoCompanion || !activeSession) return;
    const timer = setInterval(() => {
      if (sending) return;
      if (videoRef.current && videoRef.current.paused) return;
      void triggerAiResponse("auto");
    }, 45_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, autoCompanion, activeSession?.id, sending]);

  // 定时自动问（每 3 / 5 / 10 / 20 分钟）
  useEffect(() => {
    if (view !== "room" || !activeSession) return;
    const minsMap: Partial<Record<AutoAskMode, number>> = {
      "3m": 3,
      "5m": 5,
      "10m": 10,
      "20m": 20,
    };
    const mins = minsMap[autoAskMode];
    if (!mins) return;
    const timer = setInterval(() => {
      if (sending) return;
      if (videoRef.current && videoRef.current.paused) return;
      void triggerAiResponse("auto");
    }, mins * 60_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, autoAskMode, activeSession?.id, sending]);

  const handleSendUserOnly = () => {
    if (!activeSession || !chatInput.trim()) return;
    const timeSec = videoRef.current ? videoRef.current.currentTime : currentTimeSec;
    const userMsg: WatchChatMessage = {
      id: `wm_${Date.now()}_u`,
      role: "user",
      text: chatInput.trim(),
      videoTimeSec: timeSec,
      createdAt: Date.now(),
    };
    updateActiveSession(prev => ({
      ...prev,
      lastPositionSec: timeSec,
      messages: [...prev.messages, userMsg],
      updatedAt: Date.now(),
    }));
    setChatInput("");
  };

  const handleRegenerateLastReply = async () => {
    if (!activeSession || sending) return;
    const msgs = [...activeSession.messages];
    let removed = false;
    while (msgs.length > 0 && msgs[msgs.length - 1].role === "character") {
      msgs.pop();
      removed = true;
    }
    if (!removed) return;
    const trimmedSession: WatchSession = {
      ...activeSession,
      messages: msgs,
      updatedAt: Date.now(),
    };
    updateActiveSession(() => trimmedSession);

    const roomChars = trimmedSession.characterIds
      .map(id => charMap.get(id))
      .filter((c): c is Character => Boolean(c));
    if (roomChars.length === 0) return;

    const timeSec = videoRef.current ? videoRef.current.currentTime : currentTimeSec;
    setSending(true);
    setRoomError(null);
    try {
      setAiCallCount(c => c + 1);
      const frameDataUrl = captureVideoFrame(videoRef.current);
      const recentSubs = getRecentSubtitles(subtitles, timeSec, 90);
      const lastUser = [...msgs].reverse().find(m => m.role === "user");
      const replies = await generateWatchReply({
        session: trimmedSession,
        characters: roomChars,
        userText: lastUser?.text,
        videoTimeSec: timeSec,
        recentSubtitles: recentSubs || undefined,
        frameDataUrl,
        mode: lastUser ? "user_chat" : "ask",
      });
      const newMessages: WatchChatMessage[] = replies.map((r, idx) => ({
        id: `wm_${Date.now()}_c_${idx}`,
        role: "character",
        characterId: r.characterId,
        characterName: r.characterName,
        text: r.text,
        danmaku: r.danmaku,
        videoTimeSec: timeSec,
        createdAt: Date.now() + idx,
      }));
      updateActiveSession(prev => ({
        ...prev,
        lastPositionSec: timeSec,
        messages: [...prev.messages, ...newMessages],
        updatedAt: Date.now(),
      }));
    } catch (err) {
      setRoomError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleEndScreening = () => {
    if (saveCardOnEnd && activeSession && activeSession.messages.length > 0) {
      void openMemoryCardModal();
    } else {
      handleBack();
    }
  };

  const openMemoryCardModal = async () => {
    if (!activeSession) return;
    const timeSec = videoRef.current ? videoRef.current.currentTime : currentTimeSec;
    updateActiveSession(prev => ({ ...prev, lastPositionSec: timeSec, updatedAt: Date.now() }));
    setMemoryCardOpen(true);
    setMemoryCardSaved(null);
    setMemoryCardBusy(true);
    const roomChars = activeSession.characterIds
      .map(id => charMap.get(id))
      .filter((c): c is Character => Boolean(c));
    try {
      const draftText = await generateWatchMemoryCard({
        session: activeSession,
        characters: roomChars,
        videoTimeSec: timeSec,
      });
      setMemoryCardText(draftText);
    } finally {
      setMemoryCardBusy(false);
    }
  };

  const handleSaveMemoryCard = async () => {
    if (!activeSession || !memoryCardText.trim()) return;
    setMemoryCardBusy(true);
    try {
      const targetIds = activeSession.characterIds.filter(id => charMap.has(id));
      for (const charId of targetIds) {
        await createPalaceMemory({
          characterId: charId,
          content: memoryCardText.trim(),
          layer: "event",
          status: "active",
          note: `放映厅观影记忆卡 · 《${activeSession.title}》`,
        });
      }
      setMemoryCardSaved(`已写入 ${targetIds.length} 位角色的黑匣子记忆宫殿！`);
    } catch (err) {
      setRoomError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemoryCardBusy(false);
    }
  };

  const handleBack = () => {
    if (view === "room" || view === "create") {
      setAutoCompanion(false);
      setView("list");
    } else {
      onClose();
    }
  };

  const titleText =
    view === "create"
      ? "新建放映"
      : view === "room"
        ? activeSession?.title || "放映室"
        : "放映厅";

  const formatMsgClock = (ts: number) => {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };

  // ── VIEW 1: 电影院放映厅大厅（暗色影院风 + 电影票根）──
  if (view === "list") {
    return (
      <div
        data-app-style="cinema"
        className="w-full h-full flex flex-col overflow-hidden"
        style={{
          background:
            "radial-gradient(ellipse 120% 55% at 50% 0%, rgba(245, 196, 107, 0.16) 0%, transparent 60%), linear-gradient(180deg, #0d0f15 0%, #151822 100%)",
          color: "#f8fafc",
        }}
      >
        <AppStyleInjector appId="cinema" />
        <div className="page-header-safe-area shrink-0" />
        {/* Top bar */}
        <div className="px-4 pt-1 pb-3 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="返回桌面"
            className="w-9 h-9 rounded-full bg-white/10 backdrop-blur-md border border-white/10 flex items-center justify-center text-white active:scale-95 transition cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="text-center">
            <div className="text-[10px] tracking-[0.28em] uppercase text-[#f5c46b]/85 font-semibold">
              PRIVATE CINEMA
            </div>
            <div className="text-[16px] font-bold tracking-wide text-white">私人放映厅</div>
          </div>
          <div className="w-9" />
        </div>

        <div
          className="flex-1 overflow-y-auto px-4 space-y-5"
          style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}
        >
          {/* VIP Ticket Stub — Start New Screening */}
          <div
            className="relative rounded-[24px] overflow-hidden border border-[#f5c46b]/25 shadow-[0_18px_40px_rgba(0,0,0,0.45)]"
            style={{
              background:
                "linear-gradient(145deg, rgba(35, 29, 34, 0.95) 0%, rgba(20, 22, 31, 0.96) 100%)",
            }}
          >
            <div className="px-5 pt-5 pb-4 space-y-3">
              <div className="flex items-center justify-between text-[11px] tracking-[0.18em] text-[#f5c46b]/80 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <Ticket className="w-3.5 h-3.5" /> HALL 01 · NOW SHOWING
                </span>
                <span>VIP 情侣座</span>
              </div>
              <div className="text-[20px] font-bold text-white leading-snug">
                选一部影片，和 TA 熄灯开场
              </div>
              <p className="text-[12.5px] text-white/60 leading-relaxed">
                支持本地影片、B 站 / YouTube / 视频直链与外挂字幕。TA 会坐在你旁边看画面、聊剧情、发弹幕。
              </p>
            </div>

            {/* Perforated ticket divider */}
            <div className="relative flex items-center px-4">
              <span className="w-4 h-4 rounded-full bg-[#11131b] -ml-6 shrink-0" />
              <div className="flex-1 border-t border-dashed border-white/15 mx-2" />
              <span className="w-4 h-4 rounded-full bg-[#11131b] -mr-6 shrink-0" />
            </div>

            <div className="px-5 py-4 flex items-center justify-between gap-3">
              <div className="text-[11px] text-white/45 font-mono">
                ADMIT TWO · SAFEHOUSE
              </div>
              <button
                type="button"
                onClick={() => {
                  resetCreateForm();
                  setView("create");
                }}
                className="px-5 py-2.5 rounded-full text-[13.5px] font-semibold text-[#1a140c] shadow-[0_6px_18px_rgba(245,196,107,0.3)] active:scale-[0.97] transition cursor-pointer"
                style={{
                  background: "linear-gradient(135deg, #fde68a 0%, #f5c46b 100%)",
                }}
              >
                + 购票开场
              </button>
            </div>
          </div>

          {/* Existing screenings */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-[12px] font-semibold tracking-wider text-white/55 uppercase">
                正在热映 / 历史场次 ({sessions.length})
              </span>
            </div>

            {sessions.length === 0 ? (
              <div className="rounded-2xl border border-white/8 bg-white/[0.03] px-4 py-8 text-center text-[12.5px] text-white/45 space-y-1.5">
                <Film className="w-6 h-6 mx-auto opacity-45" />
                <div>影厅里还没有排片，点上方「购票开场」选一部吧</div>
              </div>
            ) : (
              sessions.map((sess, idx) => {
                const names = sess.characterIds
                  .map(id => charMap.get(id)?.name)
                  .filter(Boolean)
                  .join("、");
                const firstChar = sess.characterIds.map(id => charMap.get(id)).find(Boolean);
                return (
                  <div
                    key={sess.id}
                    className="rounded-2xl bg-white/[0.06] backdrop-blur-md border border-white/10 p-3.5 flex items-center gap-3.5 shadow-[0_8px_24px_rgba(0,0,0,0.28)]"
                  >
                    <button
                      type="button"
                      onClick={() => openExistingSession(sess)}
                      className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="relative w-12 h-14 rounded-xl bg-white/10 overflow-hidden shrink-0 flex items-center justify-center text-[15px] font-bold text-[#f5c46b] border border-white/10">
                        {firstChar?.avatar ? (
                          <img src={firstChar.avatar} alt={firstChar.name} className="w-full h-full object-cover" />
                        ) : (
                          (firstChar?.name || "影").slice(0, 1)
                        )}
                        <span className="absolute bottom-0 inset-x-0 bg-black/65 text-[9px] text-center text-[#f5c46b] py-0.5 font-mono">
                          #{String(idx + 1).padStart(2, "0")}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[15px] font-semibold text-white truncate">
                          {sess.title}
                        </div>
                        <div className="text-[12px] text-white/55 truncate mt-1">
                          与 {names || "角色"} · 看到 {formatTimeSec(sess.lastPositionSec)}
                        </div>
                        <div className="text-[10.5px] text-white/35 mt-0.5">
                          {formatDateShort(sess.updatedAt)} · {sess.messages.length} 条陪看记录
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSessions(deleteWatchSession(sess.id))}
                      className="p-2 text-white/35 hover:text-rose-400 shrink-0 cursor-pointer"
                      aria-label="删除观影记录"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── VIEW 3: 沉浸式放映室（暗色影院暖金风 + AI 调用计数 / 自动问模式 / 问问这段 / 重新回复）──
  if (view === "room" && activeSession) {
    const firstChar = activeSession.characterIds.map(id => charMap.get(id)).find(Boolean);
    const companionLabel =
      activeSession.characterIds
        .map(id => charMap.get(id)?.name)
        .filter(Boolean)
        .join("、") || "TA";
    const parsedLink = activeSession.sourceType !== "local" ? parseVideoLink(activeSession.sourceUrl || "") : null;
    const isNativeVideo =
      (activeSession.sourceType === "local" && Boolean(localObjectUrl)) ||
      parsedLink?.kind === "direct";
    const canSeeVideo = isNativeVideo;
    const lastMsg = activeSession.messages[activeSession.messages.length - 1];
    const hasAiReplyToRegen = Boolean(lastMsg && lastMsg.role === "character");

    return (
      <div
        data-app-style="cinema"
        className="w-full h-full flex flex-col overflow-hidden"
        style={{ background: "#0d0f15", color: "#f8fafc" }}
      >
        <AppStyleInjector appId="cinema" />
        <input
          ref={subtitleInputRef}
          type="file"
          accept=".srt,.vtt,text/plain"
          className="hidden"
          onChange={e => void handleLoadSubtitleFile(e.target.files?.[0] || null)}
        />
        <input
          ref={reselectLocalRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={e => handleSelectLocalVideo(e.target.files?.[0] || null)}
        />

        <div className="page-header-safe-area shrink-0" />

        {/* 1. 顶部栏：< 返回 + 角色头像片名胶囊 | 结束 */}
        <div className="px-3 pt-1 pb-2 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={handleBack}
              aria-label="返回放映厅"
              className="w-8 h-8 rounded-full bg-white/10 border border-white/10 flex items-center justify-center text-white shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 rounded-full bg-white/[0.08] border border-white/10 pl-1 pr-3 py-1 min-w-0">
              <div className="w-7 h-7 rounded-full bg-white/15 overflow-hidden shrink-0 flex items-center justify-center text-[11px] font-bold text-[#f5c46b]">
                {firstChar?.avatar ? (
                  <img src={firstChar.avatar} alt={companionLabel} className="w-full h-full object-cover" />
                ) : (
                  companionLabel.slice(0, 1)
                )}
              </div>
              <div className="min-w-0 leading-tight">
                <div className="text-[12.5px] font-semibold text-white truncate max-w-[145px]">
                  {activeSession.title}
                </div>
                <div className="text-[10px] text-white/55 truncate">
                  和 {companionLabel} 一起看
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleEndScreening}
            className="px-3.5 py-1.5 rounded-full text-[12px] font-semibold text-white shrink-0 cursor-pointer"
            style={{ background: "linear-gradient(135deg, #f43f5e 0%, #e11d48 100%)" }}
          >
            结束
          </button>
        </div>

        {/* 2. 状态与自动问条：可看画面 / 本次 AI 调用 X 次 | 自动问模式下拉 */}
        <div className="px-3 pb-2 flex items-center justify-between gap-2 shrink-0 text-[11px]">
          <div className="flex items-center gap-2 min-w-0 text-white/60">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.07] border border-white/10 text-white/75 shrink-0">
              {canSeeVideo ? <Eye className="w-3 h-3 text-[#f5c46b]" /> : <EyeOff className="w-3 h-3 text-white/45" />}
              {canSeeVideo ? "可看画面" : "看不到画面"}
            </span>
            <span className="truncate font-mono">
              本次 AI 调用 <strong className="text-[#f5c46b]">{aiCallCount}</strong> 次
            </span>
          </div>

          <select
            value={autoAskMode}
            onChange={e => setAutoAskMode(e.target.value as AutoAskMode)}
            aria-label="自动问频率"
            className="rounded-full bg-white/[0.1] border border-white/15 px-2.5 py-1 text-[11px] text-white outline-none cursor-pointer shrink-0"
            style={{ colorScheme: "dark" }}
          >
            <option value="off">不自动问</option>
            <option value="smart">智能：暂停/转场时</option>
            <option value="3m">每 3 分钟问一次</option>
            <option value="5m">每 5 分钟问一次</option>
            <option value="10m">每 10 分钟问一次</option>
            <option value="20m">每 20 分钟问一次</option>
          </select>
        </div>

        {/* 3. 视频播放区 + 弹幕层 */}
        <div className="relative w-full aspect-video bg-black shrink-0 overflow-hidden border-y border-white/10">
          {activeSession.sourceType === "local" ? (
            localObjectUrl ? (
              <video
                ref={videoRef}
                src={localObjectUrl}
                controls
                playsInline
                onPlay={() => setIsPlaying(true)}
                onPause={() => {
                  setIsPlaying(false);
                  if (videoRef.current) {
                    const t = videoRef.current.currentTime;
                    updateActiveSession(prev => ({ ...prev, lastPositionSec: t, updatedAt: Date.now() }));
                    if (autoAskMode === "smart" && !sending && Math.abs(t - lastSmartAskSecRef.current) >= 12) {
                      lastSmartAskSecRef.current = t;
                      void triggerAiResponse("auto");
                    }
                  }
                }}
                onLoadedMetadata={() => {
                  if (videoRef.current) {
                    setDurationSec(videoRef.current.duration || 0);
                    videoRef.current.playbackRate = playbackRate;
                    if (activeSession.lastPositionSec > 1) {
                      videoRef.current.currentTime = activeSession.lastPositionSec;
                    }
                  }
                }}
                onTimeUpdate={() => {
                  if (!videoRef.current) return;
                  const t = videoRef.current.currentTime;
                  if (autoAskMode === "smart" && !sending && Math.abs(t - prevTimeSecRef.current) >= 25 && Math.abs(t - lastSmartAskSecRef.current) >= 12) {
                    lastSmartAskSecRef.current = t;
                    void triggerAiResponse("auto");
                  }
                  prevTimeSecRef.current = t;
                  setCurrentTimeSec(t);
                }}
                className="w-full h-full object-contain bg-black"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center text-white/80 gap-2.5 p-4 text-center">
                <Tv className="w-7 h-7 text-white/45" />
                <div className="text-[12px]">
                  本地影片需重新载入（上次看到 {formatTimeSec(activeSession.lastPositionSec)}）
                </div>
                <button
                  type="button"
                  onClick={() => reselectLocalRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#f5c46b] text-[#1a140c] text-[12px] font-semibold cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  重新选择「{activeSession.localFileName || activeSession.title}」
                </button>
              </div>
            )
          ) : parsedLink?.kind === "direct" ? (
            <video
              ref={videoRef}
              src={parsedLink.url}
              controls
              playsInline
              crossOrigin="anonymous"
              onPlay={() => setIsPlaying(true)}
              onPause={() => {
                setIsPlaying(false);
                if (videoRef.current && autoAskMode === "smart" && !sending) {
                  const t = videoRef.current.currentTime;
                  if (Math.abs(t - lastSmartAskSecRef.current) >= 12) {
                    lastSmartAskSecRef.current = t;
                    void triggerAiResponse("auto");
                  }
                }
              }}
              onTimeUpdate={() => {
                if (videoRef.current) setCurrentTimeSec(videoRef.current.currentTime);
              }}
              className="w-full h-full object-contain bg-black"
            />
          ) : parsedLink && (parsedLink.kind === "bilibili" || parsedLink.kind === "youtube" || parsedLink.kind === "iframe") ? (
            <iframe
              src={parsedLink.embedUrl}
              title={activeSession.title}
              className="w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-white/60 text-[12px]">
              无效的视频链接
            </div>
          )}

          {showDanmaku && danmakus.length > 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-2 h-24 overflow-hidden z-10">
              {danmakus.map(dm => (
                <div
                  key={dm.id}
                  className="absolute whitespace-nowrap px-2.5 py-0.5 rounded-full bg-black/60 text-white text-[12px] font-medium shadow"
                  style={{
                    top: `${dm.lane * 28}px`,
                    animation: "cinemaDanmaku 6.2s linear forwards",
                  }}
                >
                  <span className="text-[#f5c46b] mr-1">{dm.author}:</span>
                  {dm.text}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 4. 快捷控制条 + 双大按钮（问问 TA 这段 | 载入字幕） */}
        <div className="px-3 pt-2 pb-2 space-y-2 shrink-0 border-b border-white/[0.06] bg-[#12151f]">
          {isNativeVideo && (
            <div className="flex items-center justify-between gap-1.5 text-[11px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="px-2.5 py-1 rounded-full bg-white/10 text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  {isPlaying ? "播放中" : "已暂停"}
                </button>
                <span className="px-2 py-1 rounded-full bg-white/[0.06] text-white/75 font-mono">
                  {formatTimeSec(currentTimeSec)}
                </span>
                <button
                  type="button"
                  onClick={() => seekBy(-10)}
                  className="px-2 py-1 rounded-full bg-white/[0.07] text-white/80 cursor-pointer"
                >
                  ↺ 10s
                </button>
                <button
                  type="button"
                  onClick={() => seekBy(10)}
                  className="px-2 py-1 rounded-full bg-white/[0.07] text-white/80 cursor-pointer"
                >
                  ↻ 10s
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={cycleSpeed}
                  className="px-2 py-1 rounded-full bg-white/[0.07] text-white/80 cursor-pointer"
                >
                  {playbackRate === 1 ? "倍速" : `${playbackRate}x`}
                </button>
                <button
                  type="button"
                  onClick={() => setShowDanmaku(v => !v)}
                  className={`px-2 py-1 rounded-full cursor-pointer ${
                    showDanmaku ? "bg-[#f5c46b]/20 text-[#f5c46b]" : "bg-white/[0.06] text-white/45"
                  }`}
                >
                  弹幕
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={sending}
              onClick={() => void triggerAiResponse("ask")}
              className="py-2 rounded-full bg-white/[0.09] hover:bg-white/[0.14] border border-white/10 text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Eye className="w-3.5 h-3.5 text-[#f5c46b]" />
              {sending ? "TA 正在看…" : `问问 ${companionLabel} 这段`}
            </button>
            <button
              type="button"
              onClick={() => subtitleInputRef.current?.click()}
              className="py-2 rounded-full bg-white/[0.09] hover:bg-white/[0.14] border border-white/10 text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Subtitles className="w-3.5 h-3.5 text-[#f5c46b]" />
              {subtitles.length > 0 ? `已载入字幕 (${subtitles.length})` : "载入字幕"}
            </button>
          </div>
        </div>

        {roomError && (
          <div className="mx-3 mt-2 rounded-xl bg-rose-500/15 border border-rose-400/30 px-3 py-1.5 text-[11px] text-rose-200 shrink-0">
            {roomError}
          </div>
        )}

        {/* 5. 陪看聊天气泡区（暗色影院暖金风 + 重新回复按钮） */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
          {activeSession.messages.length === 0 ? (
            <div className="text-center py-8 text-[12px] text-white/40 space-y-1">
              <MessageCircle className="w-6 h-6 mx-auto opacity-45" />
              <div>熄灯开场啦～随时点「问问这段」或在下方和 TA 聊聊</div>
            </div>
          ) : (
            activeSession.messages.map(m => {
              const isUser = m.role === "user";
              const speaker = isUser ? (userIdentity?.name || "我") : (m.characterName || companionLabel);
              return (
                <div key={m.id} className="flex flex-col items-start">
                  <div
                    className={`rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed border ${
                      isUser
                        ? "bg-white/[0.06] border-[#f5c46b]/30 text-white/95"
                        : "bg-[#1d1c26] border-white/[0.08] text-white/90 w-full"
                    }`}
                  >
                    <span className={isUser ? "font-semibold text-[#f5c46b] mr-1.5" : "font-semibold text-amber-200/90 mr-1.5"}>
                      {speaker}:
                    </span>
                    <span className="whitespace-pre-wrap">{m.text}</span>
                  </div>
                </div>
              );
            })
          )}

          {hasAiReplyToRegen && (
            <div className="pt-0.5">
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleRegenerateLastReply()}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 text-[11.5px] text-white/75 cursor-pointer disabled:opacity-45"
              >
                <RotateCw className={`w-3 h-3 ${sending ? "animate-spin" : ""}`} />
                重新回复
              </button>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* 6. 底部栏：结束后留观影卡勾选 + 输入框 + 发送 / ✨ 回复 */}
        <div
          className="px-3 pt-2 bg-[#12151f] border-t border-white/[0.07] space-y-2 shrink-0"
          style={{ paddingBottom: "calc(12px + env(safe-area-inset-bottom, 0px))" }}
        >
          <label className="flex items-center gap-2 text-[11.5px] text-white/65 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={saveCardOnEnd}
              onChange={e => setSaveCardOnEnd(e.target.checked)}
              className="w-3.5 h-3.5 accent-[#f5c46b]"
            />
            <span>结束后在和 {companionLabel} 的黑匣子里留一张观影卡</span>
          </label>

          <form
            onSubmit={e => {
              e.preventDefault();
              if (chatInput.trim()) void triggerAiResponse("user_chat", chatInput);
              else void triggerAiResponse("ask");
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={e => setChatInput(e.target.value)}
              placeholder={`和 ${companionLabel} 说点什么…`}
              className="flex-1 rounded-full bg-white/[0.08] border border-white/10 px-3.5 py-2 text-[13px] text-white placeholder:text-white/40 outline-none"
            />
            <button
              type="button"
              disabled={!chatInput.trim()}
              onClick={handleSendUserOnly}
              title="仅发送消息（暂不调用 AI）"
              aria-label="仅发送消息"
              className="w-9 h-9 rounded-full bg-white/[0.09] border border-white/10 text-white/80 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-35"
            >
              <Send className="w-4 h-4" />
            </button>
            <button
              type="submit"
              disabled={sending}
              className="px-3.5 h-9 rounded-full text-[12.5px] font-semibold text-[#1a140c] inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
              style={{ background: "linear-gradient(135deg, #fde68a 0%, #f5c46b 100%)" }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {sending ? "…" : "回复"}
            </button>
          </form>
        </div>

        {/* 观影记忆卡弹窗 */}
        {memoryCardOpen && (
          <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-[360px] rounded-3xl bg-[#191c27] border border-white/15 p-4 shadow-2xl space-y-3 text-white">
              <div className="flex items-center justify-between">
                <div className="text-[15px] font-bold">观影记忆卡</div>
                <button
                  type="button"
                  onClick={() => setMemoryCardOpen(false)}
                  className="p-1 text-white/50 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <textarea
                rows={5}
                value={memoryCardText}
                onChange={e => setMemoryCardText(e.target.value)}
                placeholder={memoryCardBusy ? "正在整理观影记忆..." : "在这里写下或修改要存入黑匣子的观影记忆"}
                className="w-full rounded-2xl border border-white/15 bg-black/30 p-3 text-[13px] text-white outline-none"
              />
              {memoryCardSaved && (
                <div className="text-[12px] text-emerald-400 font-medium">{memoryCardSaved}</div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMemoryCardOpen(false);
                    handleBack();
                  }}
                  className="px-4 py-2 rounded-full bg-white/10 text-white/80 text-[12.5px] cursor-pointer"
                >
                  直接退出
                </button>
                <button
                  type="button"
                  disabled={memoryCardBusy || !memoryCardText.trim()}
                  onClick={() => void handleSaveMemoryCard()}
                  className="px-4 py-2 rounded-full text-[#1a140c] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
                  style={{ background: "linear-gradient(135deg, #fde68a 0%, #f5c46b 100%)" }}
                >
                  存入黑匣子
                </button>
              </div>
            </div>
          </div>
        )}

        <style>{`
          @keyframes cinemaDanmaku {
            0% { transform: translateX(100vw); }
            100% { transform: translateX(-110%); }
          }
        `}</style>
      </div>
    );
  }

  // ── VIEW 2: 新建放映（统一暗色影院暖金风）──
  return (
    <div
      data-app-style="cinema"
      className="w-full h-full flex flex-col overflow-hidden"
      style={{
        background:
          "radial-gradient(ellipse 120% 45% at 50% 0%, rgba(245, 196, 107, 0.14) 0%, transparent 60%), linear-gradient(180deg, #0d0f15 0%, #151822 100%)",
        color: "#f8fafc",
      }}
    >
      <AppStyleInjector appId="cinema" />
      <div className="page-header-safe-area shrink-0" />
      <div className="px-4 pt-1 pb-3 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={handleBack}
          aria-label="返回放映厅"
          className="w-9 h-9 rounded-full bg-white/10 border border-white/10 flex items-center justify-center text-white cursor-pointer"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="text-[16px] font-bold text-white">新建放映</div>
        <div className="w-9" />
      </div>

      <div
        className="flex-1 overflow-y-auto px-4 space-y-4"
        style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}
      >
        {/* 双模式切换：本地影片 / 视频链接 */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white/[0.06] border border-white/10">
          <button
            type="button"
            onClick={() => setSourceType("local")}
            className={`py-2 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              sourceType === "local"
                ? "bg-[#f5c46b] text-[#1a140c] shadow-sm"
                : "text-white/65"
            }`}
          >
            <FolderOpen className="w-4 h-4" />
            本地影片
          </button>
          <button
            type="button"
            onClick={() => setSourceType("link")}
            className={`py-2 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              sourceType === "link"
                ? "bg-[#f5c46b] text-[#1a140c] shadow-sm"
                : "text-white/65"
            }`}
          >
            <Link2 className="w-4 h-4" />
            视频链接
          </button>
        </div>

        {/* 片源输入 */}
        <div className="rounded-2xl bg-white/[0.06] backdrop-blur-md border border-white/10 p-4 space-y-3">
          {sourceType === "local" ? (
            <>
              <div className="text-[13px] font-medium text-white/85">选择影片</div>
              <label className="flex items-center gap-3 rounded-xl border border-white/15 bg-black/30 px-3 py-2.5 cursor-pointer">
                <span className="px-3 py-1 rounded-lg bg-white/15 text-[12px] font-medium text-white shrink-0">
                  选择文件
                </span>
                <span className="text-[12px] text-white/55 truncate">
                  {localFile ? localFile.name : "未选择文件（支持 mp4 / webm / mkv）"}
                </span>
                <input
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={e => handleSelectLocalVideo(e.target.files?.[0] || null)}
                />
              </label>
              <p className="text-[11px] text-white/45">
                影片只在这次打开时播放，不会存进 App 占空间；下次看重选即可接上进度。
              </p>
            </>
          ) : (
            <>
              <div className="text-[13px] font-medium text-white/85">粘贴链接</div>
              <input
                type="text"
                value={sourceUrl}
                onChange={e => setSourceUrl(e.target.value)}
                placeholder="https://"
                className="w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2.5 text-[13px] text-white placeholder:text-white/35 outline-none"
              />
              <p className="text-[11px] text-white/45 leading-relaxed">
                支持 B站（含 BV 号、整段分享文案）、YouTube 链接，或以 `.mp4` / `.webm` / `.m3u8` 结尾的视频直链。
              </p>
              {sourceUrl.trim() && parsedLink.kind !== "invalid" && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-medium">
                  <Check className="w-3.5 h-3.5" />
                  已识别：{parsedLink.label}
                </div>
              )}
            </>
          )}

          <div className="pt-1">
            <div className="text-[13px] font-medium text-white/85 mb-1">片名</div>
            <input
              type="text"
              value={movieTitle}
              onChange={e => setMovieTitle(e.target.value)}
              placeholder="例如：怪形 (1982) / 盗火线"
              className="w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2.5 text-[13px] text-white placeholder:text-white/35 outline-none"
            />
            <p className="text-[11px] text-white/45 mt-1">
              写准确的片名，角色认得的作品会更有话聊（但没看过的不会剧透）。
            </p>
          </div>
        </div>

        {/* 和谁一起看（多选） */}
        <div className="rounded-2xl bg-white/[0.06] backdrop-blur-md border border-white/10 p-4 space-y-2.5">
          <div>
            <div className="text-[13px] font-semibold text-white">和谁一起看</div>
            <p className="text-[11px] text-white/50 mt-0.5">
              可以多选，大家坐在一起边看边聊（多选也是每次 1 次 AI 调用）。
            </p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={charSearch}
              onChange={e => setCharSearch(e.target.value)}
              placeholder="搜索角色"
              className="w-full rounded-xl bg-black/30 border border-white/10 pl-8 pr-3 py-2 text-[12px] text-white placeholder:text-white/35 outline-none"
            />
          </div>
          {worldGroups.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setCharWorldFilter("all")}
                className={`px-2.5 py-1 rounded-full text-[11px] shrink-0 cursor-pointer ${
                  charWorldFilter === "all"
                    ? "bg-[#f5c46b] text-[#1a140c] font-semibold"
                    : "bg-white/10 text-white/65"
                }`}
              >
                全部 {characters.length}
              </button>
              {worldGroups.map(g => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setCharWorldFilter(g.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] shrink-0 cursor-pointer ${
                    charWorldFilter === g.id
                      ? "bg-[#f5c46b] text-[#1a140c] font-semibold"
                      : "bg-white/10 text-white/65"
                  }`}
                >
                  {g.name}
                </button>
              ))}
            </div>
          )}

          <div className="max-h-52 overflow-y-auto divide-y divide-white/[0.08]">
            {filteredChars.map(ch => {
              const checked = selectedCharIds.includes(ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    setSelectedCharIds(prev =>
                      prev.includes(ch.id) ? prev.filter(id => id !== ch.id) : [...prev, ch.id],
                    );
                  }}
                  className="w-full flex items-center gap-3 py-2.5 text-left cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-full bg-white/15 overflow-hidden shrink-0 flex items-center justify-center text-[13px] font-semibold text-[#f5c46b]">
                    {ch.avatar ? (
                      <img src={ch.avatar} alt={ch.name} className="w-full h-full object-cover" />
                    ) : (
                      ch.name.slice(0, 1)
                    )}
                  </div>
                  <span className="text-[14px] font-medium text-white flex-1 truncate">
                    {ch.name}
                  </span>
                  <span
                    className={`w-5 h-5 rounded-full border flex items-center justify-center transition ${
                      checked
                        ? "bg-[#f5c46b] border-[#f5c46b] text-[#1a140c]"
                        : "border-white/30 bg-transparent"
                    }`}
                  >
                    {checked && <Check className="w-3 h-3" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* TA 看过这部 */}
        <label className="rounded-2xl bg-white/[0.06] backdrop-blur-md border border-white/10 p-4 flex items-start justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-[14px] font-semibold text-white">TA 看过这部</div>
            <p className="text-[11px] text-white/50 mt-0.5 leading-relaxed">
              打开后 TA 可以聊「等下这段很好看」，但不会主动剧透大转折；关着就完全不剧透。
            </p>
          </div>
          <input
            type="checkbox"
            checked={hasWatched}
            onChange={e => setHasWatched(e.target.checked)}
            className="mt-1 w-4 h-4 accent-[#f5c46b] shrink-0"
          />
        </label>

        <div className="rounded-xl bg-[#f5c46b]/10 border border-[#f5c46b]/25 px-3.5 py-2.5 text-[11px] text-[#f5c46b]/90 leading-relaxed">
          角色只在你发消息、按「问问这段」或你开启自动问时开口，每次 1 次 AI 调用。本地影片会自动截取当前画面配合字幕（如有）一起发给模型。
        </div>

        {createError && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-400/30 px-3.5 py-2 text-[12px] text-rose-200">
            {createError}
          </div>
        )}

        <button
          type="button"
          onClick={handleStartScreening}
          className="w-full py-3.5 rounded-full text-[14.5px] font-bold text-[#1a140c] inline-flex items-center justify-center gap-2 shadow-[0_10px_24px_rgba(245,196,107,0.28)] active:scale-[0.98] transition cursor-pointer"
          style={{ background: "linear-gradient(135deg, #fde68a 0%, #f5c46b 100%)" }}
        >
          <Film className="w-4 h-4" />
          开始放映
        </button>
      </div>
    </div>
  );
}
