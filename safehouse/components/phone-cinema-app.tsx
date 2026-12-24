"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  Check,
  Film,
  FolderOpen,
  Link2,
  MessageCircle,
  Search,
  Send,
  Sparkles,
  Subtitles,
  Trash2,
  Tv,
  Upload,
  X,
} from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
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
    setRoomError(null);
    setView("room");
  };

  const openExistingSession = (session: WatchSession) => {
    setActiveSession(session);
    setCurrentTimeSec(session.lastPositionSec || 0);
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

  return (
    <PageShell title={titleText} onBack={handleBack}>
      <div
        className="min-h-full box-border"
        style={{ paddingBottom: "calc(24px + env(safe-area-inset-bottom, 0px))" }}
      >
        {/* ── VIEW 1: 放映厅首页 ── */}
        {view === "list" && (
          <div className="p-4 space-y-4">
            <div className="rounded-3xl bg-white/85 backdrop-blur-md border border-black/5 p-6 text-center shadow-sm space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-500 flex items-center justify-center mx-auto">
                <Film className="w-6 h-6" />
              </div>
              <p className="text-[13px] text-neutral-600 leading-relaxed max-w-[280px] mx-auto">
                选一部手机里的影片、贴一个视频链接（B站 / YouTube / 视频直链），和角色一起看。TA 会坐在旁边聊天、发弹幕。
              </p>
              <button
                type="button"
                onClick={() => {
                  resetCreateForm();
                  setView("create");
                }}
                className="inline-flex items-center gap-1.5 px-6 py-2.5 rounded-full bg-rose-500 text-white text-[14px] font-semibold shadow-sm active:scale-[0.98]"
              >
                新建放映
              </button>
            </div>

            {sessions.length > 0 && (
              <div className="space-y-2.5">
                {sessions.map(sess => {
                  const names = sess.characterIds
                    .map(id => charMap.get(id)?.name)
                    .filter(Boolean)
                    .join("、");
                  const firstChar = sess.characterIds.map(id => charMap.get(id)).find(Boolean);
                  return (
                    <div
                      key={sess.id}
                      className="rounded-2xl bg-white/85 backdrop-blur-md border border-black/5 p-3.5 shadow-sm flex items-center gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => openExistingSession(sess)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <div className="w-11 h-11 rounded-full bg-neutral-200 overflow-hidden shrink-0 flex items-center justify-center text-[15px] font-bold text-neutral-600">
                          {firstChar?.avatar ? (
                            <img src={firstChar.avatar} alt={firstChar.name} className="w-full h-full object-cover" />
                          ) : (
                            (firstChar?.name || "影").slice(0, 1)
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-[15px] font-semibold text-neutral-900 truncate">
                            {sess.title}
                          </div>
                          <div className="text-[12px] text-neutral-500 truncate mt-0.5">
                            和 {names || "角色"} 看到 {formatTimeSec(sess.lastPositionSec)} · {formatDateShort(sess.updatedAt)}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSessions(deleteWatchSession(sess.id))}
                        className="p-2 text-neutral-400 hover:text-red-500 shrink-0"
                        aria-label="删除观影记录"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── VIEW 2: 新建放映 ── */}
        {view === "create" && (
          <div className="p-4 space-y-4">
            {/* 双模式切换：本地影片 / 视频链接 */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-black/5">
              <button
                type="button"
                onClick={() => setSourceType("local")}
                className={`py-2 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition ${
                  sourceType === "local"
                    ? "bg-white text-rose-500 shadow-sm"
                    : "text-neutral-600"
                }`}
              >
                <FolderOpen className="w-4 h-4" />
                本地影片
              </button>
              <button
                type="button"
                onClick={() => setSourceType("link")}
                className={`py-2 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition ${
                  sourceType === "link"
                    ? "bg-white text-rose-500 shadow-sm"
                    : "text-neutral-600"
                }`}
              >
                <Link2 className="w-4 h-4" />
                视频链接
              </button>
            </div>

            {/* 片源输入 */}
            <div className="rounded-2xl bg-white/85 backdrop-blur-md border border-black/5 p-4 space-y-3 shadow-sm">
              {sourceType === "local" ? (
                <>
                  <div className="text-[13px] font-medium text-neutral-700">选择影片</div>
                  <label className="flex items-center gap-3 rounded-xl border border-black/10 bg-neutral-50 px-3 py-2.5 cursor-pointer">
                    <span className="px-3 py-1 rounded-lg bg-white border border-black/10 text-[12px] font-medium text-neutral-800 shrink-0">
                      选择文件
                    </span>
                    <span className="text-[12px] text-neutral-500 truncate">
                      {localFile ? localFile.name : "未选择文件（支持 mp4 / webm / mkv）"}
                    </span>
                    <input
                      type="file"
                      accept="video/*"
                      className="hidden"
                      onChange={e => handleSelectLocalVideo(e.target.files?.[0] || null)}
                    />
                  </label>
                  <p className="text-[11px] text-neutral-400">
                    影片只在这次打开时播放，不会存进 App 占空间；下次看重选即可接上进度。
                  </p>
                </>
              ) : (
                <>
                  <div className="text-[13px] font-medium text-neutral-700">粘贴链接</div>
                  <input
                    type="text"
                    value={sourceUrl}
                    onChange={e => setSourceUrl(e.target.value)}
                    placeholder="https://"
                    className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-[13px]"
                  />
                  <p className="text-[11px] text-neutral-500 leading-relaxed">
                    支持 B站（含 BV 号、整段分享文案）、YouTube 链接，或以 `.mp4` / `.webm` / `.m3u8` 结尾的视频直链。
                  </p>
                  {sourceUrl.trim() && parsedLink.kind !== "invalid" && (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                      <Check className="w-3.5 h-3.5" />
                      已识别：{parsedLink.label}
                    </div>
                  )}
                </>
              )}

              <div className="pt-1">
                <div className="text-[13px] font-medium text-neutral-700 mb-1">片名</div>
                <input
                  type="text"
                  value={movieTitle}
                  onChange={e => setMovieTitle(e.target.value)}
                  placeholder="例如：怪形 (1982) / 盗火线"
                  className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-[13px]"
                />
                <p className="text-[11px] text-neutral-400 mt-1">
                  写准确的片名，角色认得的作品会更有话聊（但没看过的不会剧透）。
                </p>
              </div>
            </div>

            {/* 和谁一起看（多选） */}
            <div className="rounded-2xl bg-white/85 backdrop-blur-md border border-black/5 p-4 space-y-2.5 shadow-sm">
              <div>
                <div className="text-[13px] font-semibold text-neutral-800">和谁一起看</div>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  可以多选，大家坐在一起边看边聊（多选也是每次 1 次 AI 调用）。
                </p>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={charSearch}
                  onChange={e => setCharSearch(e.target.value)}
                  placeholder="搜索角色"
                  className="w-full rounded-xl bg-neutral-100 pl-8 pr-3 py-2 text-[12px]"
                />
              </div>
              {worldGroups.length > 0 && (
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setCharWorldFilter("all")}
                    className={`px-2.5 py-1 rounded-full text-[11px] shrink-0 ${
                      charWorldFilter === "all"
                        ? "bg-neutral-800 text-white"
                        : "bg-neutral-100 text-neutral-600"
                    }`}
                  >
                    全部 {characters.length}
                  </button>
                  {worldGroups.map(g => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setCharWorldFilter(g.id)}
                      className={`px-2.5 py-1 rounded-full text-[11px] shrink-0 ${
                        charWorldFilter === g.id
                          ? "bg-neutral-800 text-white"
                          : "bg-neutral-100 text-neutral-600"
                      }`}
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="max-h-52 overflow-y-auto divide-y divide-black/5">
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
                      className="w-full flex items-center gap-3 py-2.5 text-left"
                    >
                      <div className="w-9 h-9 rounded-full bg-neutral-200 overflow-hidden shrink-0 flex items-center justify-center text-[13px] font-semibold text-neutral-600">
                        {ch.avatar ? (
                          <img src={ch.avatar} alt={ch.name} className="w-full h-full object-cover" />
                        ) : (
                          ch.name.slice(0, 1)
                        )}
                      </div>
                      <span className="text-[14px] font-medium text-neutral-800 flex-1 truncate">
                        {ch.name}
                      </span>
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center transition ${
                          checked
                            ? "bg-rose-500 border-rose-500 text-white"
                            : "border-neutral-300 bg-white"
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
            <label className="rounded-2xl bg-white/85 backdrop-blur-md border border-black/5 p-4 flex items-start justify-between gap-3 shadow-sm cursor-pointer">
              <div>
                <div className="text-[14px] font-semibold text-neutral-800">TA 看过这部</div>
                <p className="text-[11px] text-neutral-500 mt-0.5 leading-relaxed">
                  打开后 TA 可以聊「等下这段很好看」，但不会主动剧透大转折；关着就完全不剧透。
                </p>
              </div>
              <input
                type="checkbox"
                checked={hasWatched}
                onChange={e => setHasWatched(e.target.checked)}
                className="mt-1 w-4 h-4 accent-rose-500 shrink-0"
              />
            </label>

            <div className="rounded-xl bg-amber-50/90 border border-amber-200/80 px-3.5 py-2.5 text-[11px] text-amber-800 leading-relaxed">
              角色只在你发消息、按「问问 TA」或你自己打开自动陪看时开口，每次 1 次 AI 调用。本地影片会自动截取当前画面配合字幕（如有）一起发给模型。
            </div>

            {createError && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2 text-[12px] text-red-700">
                {createError}
              </div>
            )}

            <button
              type="button"
              onClick={handleStartScreening}
              className="w-full py-3 rounded-full bg-rose-500 text-white text-[15px] font-semibold shadow-sm flex items-center justify-center gap-2 active:scale-[0.99]"
            >
              <Film className="w-4 h-4" />
              开始放映
            </button>
          </div>
        )}

        {/* ── VIEW 3: 放映室播放与陪看聊天 ── */}
        {view === "room" && activeSession && (
          <div className="flex flex-col h-[calc(100vh-110px)]">
            {/* 视频区域 + 弹幕层 */}
            <div className="relative w-full aspect-video bg-black shrink-0 overflow-hidden">
              {activeSession.sourceType === "local" ? (
                localObjectUrl ? (
                  <video
                    ref={videoRef}
                    src={localObjectUrl}
                    controls
                    playsInline
                    onLoadedMetadata={() => {
                      if (videoRef.current && activeSession.lastPositionSec > 1) {
                        videoRef.current.currentTime = activeSession.lastPositionSec;
                      }
                    }}
                    onTimeUpdate={() => {
                      if (videoRef.current) {
                        setCurrentTimeSec(videoRef.current.currentTime);
                      }
                    }}
                    onPause={() => {
                      if (videoRef.current) {
                        const t = videoRef.current.currentTime;
                        updateActiveSession(prev => ({ ...prev, lastPositionSec: t, updatedAt: Date.now() }));
                      }
                    }}
                    className="w-full h-full object-contain bg-black"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-white/80 gap-2.5 p-4 text-center">
                    <Tv className="w-8 h-8 text-white/50" />
                    <div className="text-[13px]">
                      本地影片不会长期保存在 App 中（上次看到 {formatTimeSec(activeSession.lastPositionSec)}）
                    </div>
                    <button
                      type="button"
                      onClick={() => reselectLocalRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-rose-500 text-white text-[12px] font-semibold"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      重新选择「{activeSession.localFileName || activeSession.title}」
                    </button>
                    <input
                      ref={reselectLocalRef}
                      type="file"
                      accept="video/*"
                      className="hidden"
                      onChange={e => handleSelectLocalVideo(e.target.files?.[0] || null)}
                    />
                  </div>
                )
              ) : (() => {
                const parsed = parseVideoLink(activeSession.sourceUrl || "");
                if (parsed.kind === "direct") {
                  return (
                    <video
                      ref={videoRef}
                      src={parsed.url}
                      controls
                      playsInline
                      crossOrigin="anonymous"
                      onTimeUpdate={() => {
                        if (videoRef.current) setCurrentTimeSec(videoRef.current.currentTime);
                      }}
                      className="w-full h-full object-contain bg-black"
                    />
                  );
                }
                if (parsed.kind === "bilibili" || parsed.kind === "youtube" || parsed.kind === "iframe") {
                  return (
                    <iframe
                      src={parsed.embedUrl}
                      title={activeSession.title}
                      className="w-full h-full border-0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                      allowFullScreen
                    />
                  );
                }
                return (
                  <div className="w-full h-full flex items-center justify-center text-white/70 text-[12px]">
                    无效的视频链接
                  </div>
                );
              })()}

              {/* 飘过弹幕层 */}
              {showDanmaku && danmakus.length > 0 && (
                <div className="pointer-events-none absolute inset-x-0 top-2 h-24 overflow-hidden">
                  {danmakus.map(dm => (
                    <div
                      key={dm.id}
                      className="absolute whitespace-nowrap px-2.5 py-0.5 rounded-full bg-black/55 text-white text-[12px] font-medium shadow"
                      style={{
                        top: `${dm.lane * 28}px`,
                        animation: "cinemaDanmaku 6.2s linear forwards",
                      }}
                    >
                      <span className="text-rose-300 mr-1">{dm.author}:</span>
                      {dm.text}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 放映室工具栏 */}
            <div className="px-3 py-2 bg-white/90 border-b border-black/5 flex items-center gap-2 overflow-x-auto shrink-0">
              <button
                type="button"
                disabled={sending}
                onClick={() => void triggerAiResponse("ask")}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-rose-500 text-white text-[12px] font-semibold shrink-0 disabled:opacity-60"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {sending ? "思考中..." : "问问 TA"}
              </button>
              <button
                type="button"
                onClick={() => setAutoCompanion(v => !v)}
                className={`px-2.5 py-1.5 rounded-full text-[12px] font-medium shrink-0 border ${
                  autoCompanion
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-neutral-100 text-neutral-600 border-transparent"
                }`}
              >
                {autoCompanion ? "自动陪看：开" : "自动陪看：关"}
              </button>
              <button
                type="button"
                onClick={() => setShowDanmaku(v => !v)}
                className={`px-2.5 py-1.5 rounded-full text-[12px] font-medium shrink-0 ${
                  showDanmaku ? "bg-blue-50 text-[#007AFF]" : "bg-neutral-100 text-neutral-500"
                }`}
              >
                弹幕 {showDanmaku ? "开" : "关"}
              </button>
              <button
                type="button"
                onClick={() => subtitleInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-neutral-100 text-neutral-700 text-[12px] font-medium shrink-0"
              >
                <Subtitles className="w-3.5 h-3.5" />
                {subtitles.length > 0 ? `字幕 (${subtitles.length})` : "挂字幕"}
              </button>
              <button
                type="button"
                onClick={() => void openMemoryCardModal()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200/80 text-[12px] font-semibold shrink-0"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                存记忆卡
              </button>
              <input
                ref={subtitleInputRef}
                type="file"
                accept=".srt,.vtt,text/plain"
                className="hidden"
                onChange={e => void handleLoadSubtitleFile(e.target.files?.[0] || null)}
              />
            </div>

            {roomError && (
              <div className="mx-3 mt-2 rounded-xl bg-red-50 border border-red-200 px-3 py-1.5 text-[11px] text-red-700 shrink-0">
                {roomError}
              </div>
            )}

            {/* 陪看聊天记录 */}
            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
              {activeSession.messages.length === 0 ? (
                <div className="text-center py-8 text-[12px] text-neutral-400 space-y-1">
                  <MessageCircle className="w-6 h-6 mx-auto opacity-50" />
                  <div>放映已经开始～随时在下方吐槽，或点「问问 TA」听听看法</div>
                </div>
              ) : (
                activeSession.messages.map(m => {
                  const isUser = m.role === "user";
                  const ch = m.characterId ? charMap.get(m.characterId) : undefined;
                  return (
                    <div
                      key={m.id}
                      className={`flex items-end gap-2 ${isUser ? "justify-end" : "justify-start"}`}
                    >
                      {!isUser && (
                        <div className="w-7 h-7 rounded-full bg-neutral-200 overflow-hidden shrink-0 flex items-center justify-center text-[11px] font-semibold text-neutral-600">
                          {ch?.avatar ? (
                            <img src={ch.avatar} alt={ch.name} className="w-full h-full object-cover" />
                          ) : (
                            (m.characterName || "T").slice(0, 1)
                          )}
                        </div>
                      )}
                      <div className={`max-w-[78%] ${isUser ? "items-end" : "items-start"} flex flex-col`}>
                        {!isUser && (
                          <div className="text-[10px] text-neutral-400 mb-0.5 px-1">
                            {m.characterName} · {formatTimeSec(m.videoTimeSec)}
                          </div>
                        )}
                        <div
                          className={`px-3 py-2 rounded-2xl text-[13px] leading-relaxed ${
                            isUser
                              ? "bg-rose-500 text-white rounded-br-sm"
                              : "bg-white/95 border border-black/5 text-neutral-800 rounded-bl-sm shadow-sm"
                          }`}
                        >
                          {m.text}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            {/* 底部输入框 */}
            <form
              onSubmit={e => {
                e.preventDefault();
                if (chatInput.trim()) void triggerAiResponse("user_chat", chatInput);
              }}
              className="px-3 py-2 bg-white/95 border-t border-black/5 flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                placeholder="边看边聊一句..."
                className="flex-1 rounded-full bg-neutral-100 px-3.5 py-2 text-[13px] outline-none"
              />
              <button
                type="submit"
                disabled={sending || !chatInput.trim()}
                className="w-9 h-9 rounded-full bg-rose-500 text-white flex items-center justify-center shrink-0 disabled:opacity-40"
                aria-label="发送"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>

            {/* 观影记忆卡同步弹窗 */}
            {memoryCardOpen && (
              <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
                <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl space-y-3.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                        <BookmarkPlus className="w-4 h-4" />
                      </span>
                      <div>
                        <div className="text-[15px] font-bold text-neutral-900">观影记忆卡</div>
                        <div className="text-[11px] text-neutral-500">
                          《{activeSession.title}》 · 看到 {formatTimeSec(currentTimeSec || activeSession.lastPositionSec)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMemoryCardOpen(false)}
                      className="p-1.5 rounded-full text-neutral-400 hover:bg-neutral-100"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <textarea
                    rows={5}
                    value={memoryCardText}
                    onChange={e => setMemoryCardText(e.target.value)}
                    disabled={memoryCardBusy}
                    placeholder={memoryCardBusy ? "正在提炼本次一起看电影的记忆卡..." : "可自由修改后同步到黑匣子记忆宫殿"}
                    className="w-full rounded-2xl border border-black/10 bg-neutral-50 p-3 text-[13px] leading-relaxed text-neutral-800 outline-none"
                  />

                  {memoryCardSaved && (
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[12px] text-emerald-700 flex items-center gap-1.5">
                      <Check className="w-4 h-4 shrink-0" />
                      {memoryCardSaved}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMemoryCardOpen(false)}
                      className="flex-1 py-2.5 rounded-full bg-neutral-100 text-neutral-700 text-[13px] font-medium"
                    >
                      {memoryCardSaved ? "完成" : "取消"}
                    </button>
                    {!memoryCardSaved && (
                      <button
                        type="button"
                        disabled={memoryCardBusy || !memoryCardText.trim()}
                        onClick={() => void handleSaveMemoryCard()}
                        className="flex-1 py-2.5 rounded-full bg-rose-500 text-white text-[13px] font-semibold disabled:opacity-50"
                      >
                        {memoryCardBusy ? "处理中..." : "同步到黑匣子"}
                      </button>
                    )}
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
        )}
      </div>
    </PageShell>
  );
}
