"use client";

import { LIFE_HUB_UPDATED_EVENT } from "@/lib/life-hub/storage";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Plus, RefreshCw, Send, Sparkles, Trash2, X } from "lucide-react";
import { Avatar } from "@/components/ui/primitives";
import type { CalendarScheduleItem } from "@/lib/calendar-types";
import type { Character } from "@/lib/character-types";
import {
  addDayMoodReply,
  BUSY_LEVEL_META,
  generateCharacterMoodComment,
  generateCharacterReplyToUserNote,
  loadAllDayMoods,
  loadQuickEmojiSlots,
  replaceQuickEmojiSlot,
  toggleDayEmojiSticker,
  upsertDayMood,
  type DayMoodRecord,
} from "@/lib/life-hub/calendar-ext";
import { nowHHMM, todayIsoDate } from "@/lib/life-hub/storage";
import type { TodoItem } from "@/lib/life-hub/types";

const WEEK_HEAD = ["一", "二", "三", "四", "五", "六", "日"];
const MONTH_CN = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];

export function CalendarMonthIos({
  selectedChar,
  characters,
  onSelectChar,
  userItemsByDate,
  charItemsByDate,
  todos,
  onJumpToDate,
  onQuickAddSchedule,
}: {
  selectedChar: Character | null;
  characters: Character[];
  onSelectChar: (charId: string) => void;
  userItemsByDate: Map<string, CalendarScheduleItem[]>;
  charItemsByDate: Map<string, CalendarScheduleItem[]>;
  todos: TodoItem[];
  onJumpToDate: (date: string, target: "user" | "character") => void;
  onQuickAddSchedule: (date: string) => void;
}) {
  const today = todayIsoDate();
  const clock = nowHHMM();
  const [monthOffset, setMonthOffset] = useState(0);
  const [showJumpPicker, setShowJumpPicker] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => new Date().getFullYear());
  const [moodMap, setMoodMap] = useState<Record<string, DayMoodRecord>>(() => loadAllDayMoods());
  useEffect(() => {
    const refresh = () => setMoodMap(loadAllDayMoods());
    window.addEventListener(LIFE_HUB_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(LIFE_HUB_UPDATED_EVENT, refresh);
  }, []);
  const [activeMoodDate, setActiveMoodDate] = useState<string | null>(null);
  const [customEmoji, setCustomEmoji] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [showCharPicker, setShowCharPicker] = useState(false);
  const [quickEmojis, setQuickEmojis] = useState<string[]>(() => loadQuickEmojiSlots());
  const [replacingSlotIdx, setReplacingSlotIdx] = useState<number | null>(null);
  const [replaceDraft, setReplaceDraft] = useState("");
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stickerSaved, setStickerSaved] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const [replyLoading, setReplyLoading] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [commentLoading, setCommentLoading] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  const monthMeta = useMemo(() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + monthOffset);
    const year = d.getFullYear();
    const month = d.getMonth();
    const ym = `${year}-${String(month + 1).padStart(2, "0")}`;
    // Monday-first grid (0=Mon..6=Sun)
    const firstDay = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<string | null> = [];
    for (let i = 0; i < firstDay; i += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push(`${ym}-${String(day).padStart(2, "0")}`);
    }
    return { year, month, ym, cells, monthTitle: MONTH_CN[month] };
  }, [monthOffset]);

  const openDayMood = (iso: string) => {
    const all = loadAllDayMoods();
    setMoodMap(all);
    setActiveMoodDate(iso);
    setNoteDraft(all[iso]?.userNote || "");
    setCustomEmoji("");
    setReplyDraft("");
  };

  const handleToggleEmoji = (emoji: string, fromCustomInput = false) => {
    if (!activeMoodDate || !emoji.trim()) return;
    toggleDayEmojiSticker(activeMoodDate, emoji.trim());
    setMoodMap(loadAllDayMoods());
    if (fromCustomInput) {
      setStickerSaved(true);
      setTimeout(() => setStickerSaved(false), 1500);
    }
  };

  const handleRequestReplyToUser = async () => {
    if (!activeMoodDate || !selectedChar || replyLoading) return;
    upsertDayMood(activeMoodDate, { userNote: noteDraft.trim() || undefined });
    setMoodMap(loadAllDayMoods());
    setReplyLoading(true);
    setReplyError(null);
    const res = await generateCharacterReplyToUserNote(selectedChar.id, activeMoodDate);
    setReplyLoading(false);
    if (!res.ok) setReplyError(res.error || "生成留言失败");
    else setMoodMap(loadAllDayMoods());
  };

  const handleDeleteReplyToUser = () => {
    if (!activeMoodDate) return;
    upsertDayMood(activeMoodDate, {
      charReplyToUser: undefined,
      charReplyEmoji: undefined,
      charReplyTime: undefined,
    });
    setMoodMap(loadAllDayMoods());
  };

  const handleRequestCharComment = async () => {
    if (!activeMoodDate || !selectedChar || commentLoading) return;
    upsertDayMood(activeMoodDate, { userNote: noteDraft.trim() || undefined });
    setMoodMap(loadAllDayMoods());
    setCommentLoading(true);
    setCommentError(null);
    const res = await generateCharacterMoodComment(selectedChar.id, activeMoodDate);
    setCommentLoading(false);
    if (!res.ok) {
      setCommentError(res.error || "生成心情失败");
    } else {
      setMoodMap(loadAllDayMoods());
    }
  };

  const handleDeleteCharComment = () => {
    if (!activeMoodDate) return;
    upsertDayMood(activeMoodDate, {
      charNote: undefined,
      charMoodEmoji: undefined,
      charNoteTime: undefined,
    });
    setMoodMap(loadAllDayMoods());
  };

  const jumpToYearMonth = (year: number, monthIndex: number) => {
    const now = new Date();
    const diff = (year - now.getFullYear()) * 12 + (monthIndex - now.getMonth());
    setMonthOffset(diff);
    setShowJumpPicker(false);
  };

  const handleSaveNote = () => {
    if (!activeMoodDate) return;
    upsertDayMood(activeMoodDate, { userNote: noteDraft.trim() || undefined });
    setMoodMap(loadAllDayMoods());
    setNoteSaved(true);
    setTimeout(() => setNoteSaved(false), 1600);
  };

  const handleSendReply = () => {
    if (!activeMoodDate || !replyDraft.trim()) return;
    addDayMoodReply(activeMoodDate, replyDraft);
    setReplyDraft("");
    setMoodMap(loadAllDayMoods());
  };

  // Today's dimension overlap summary
  const todayUserItems = userItemsByDate.get(today) || [];
  const todayCharItems = charItemsByDate.get(today) || [];
  const currentCharItem = todayCharItems.find(it => it.startTime <= clock && clock < it.endTime) || null;
  const currentBusy = currentCharItem
    ? BUSY_LEVEL_META[((currentCharItem.busyLevel ?? 0) as 0 | 1 | 2 | 3)]
    : BUSY_LEVEL_META[0];
  const pendingUserTodos = todos.filter(t => t.ownerType === "user" && !t.done);

  const activeMood = activeMoodDate ? moodMap[activeMoodDate] : null;

  return (
    <div className="px-4 space-y-4">
      {/* Header: Clickable Month-Year Jump Picker + Character avatar & '+' */}
      <div className="flex items-center justify-between pt-1">
        <button
          type="button"
          onClick={() => {
            setPickerYear(monthMeta.year);
            setShowJumpPicker(true);
          }}
          className="inline-flex items-baseline gap-1.5 text-left active:opacity-75 transition"
        >
          <h1 className="text-[30px] font-bold tracking-tight text-[#141824]">{monthMeta.monthTitle}</h1>
          <span className="sh-cal-num text-[13px] font-semibold text-[#007aff] inline-flex items-center gap-0.5">
            {monthMeta.year}年
            <ChevronDown className="w-3.5 h-3.5" />
          </span>
        </button>

        <div className="sh-cal-pill px-2 py-1 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowCharPicker(v => !v)}
            className="flex items-center gap-1 rounded-full"
            title="切换角色"
          >
            <Avatar src={selectedChar?.avatar || undefined} name={selectedChar?.name || "角色"} size="sm" />
          </button>
          <button
            type="button"
            onClick={() => onQuickAddSchedule(today)}
            className="w-7 h-7 rounded-full bg-[#007aff] text-white flex items-center justify-center active:scale-95"
            aria-label="新增日程"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Inline character switcher strip */}
      {showCharPicker && characters.length > 0 && (
        <div className="sh-cal-card p-2.5 flex gap-2 overflow-x-auto">
          {characters.map(c => {
            const active = selectedChar?.id === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onSelectChar(c.id);
                  setShowCharPicker(false);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold shrink-0 transition ${
                  active ? "bg-[#007aff] text-white" : "bg-white/75 text-[#3a4256]"
                }`}
              >
                <Avatar src={c.avatar || undefined} name={c.name} size="sm" />
                <span>{c.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* White-Blue iOS Monthly Calendar Grid with Emoji Stickers */}
      <div className="sh-cal-card p-3.5 space-y-2">
        <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-[#7b849b] pb-1">
          {WEEK_HEAD.map(w => (
            <div key={w}>{w}</div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-y-2 text-center">
          {monthMeta.cells.map((iso, idx) => {
            if (!iso) return <div key={`blank_${idx}`} />;
            const dayNum = Number(iso.slice(8, 10));
            const isToday = iso === today;
            const dayMood = moodMap[iso];
            const emojis = dayMood?.emojis || [];
            const hasEvents =
              (userItemsByDate.get(iso)?.length || 0) > 0 ||
              (charItemsByDate.get(iso)?.length || 0) > 0;

            return (
              <button
                key={iso}
                type="button"
                onClick={() => openDayMood(iso)}
                className="flex flex-col items-center py-1 rounded-2xl hover:bg-[#007aff]/[0.06] active:scale-95 transition min-h-[52px]"
              >
                <div className="relative">
                  <span
                    className={`sh-cal-num w-7 h-7 rounded-full text-[13px] font-semibold flex items-center justify-center ${
                      isToday ? "bg-[#007aff] text-white shadow-sm" : "text-[#141824]"
                    }`}
                  >
                    {dayNum}
                  </span>
                  {hasEvents && !isToday && (
                    <span className="absolute -top-0.5 -right-1 w-1.5 h-1.5 rounded-full bg-[#007aff]" />
                  )}
                </div>
                <div className="mt-0.5 h-4 flex items-center justify-center gap-0.5 text-[12px] leading-none">
                  {emojis.slice(0, 2).map((em, i) => (
                    <span key={`${iso}_e_${i}`}>{em}</span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
        <div className="text-center text-[11px] text-[#8a93a8] pt-1">
          点任意日期格子，即可贴 Emoji 心情贴纸与查看当天记录
        </div>
      </div>

      {/* 今日次元重叠 */}
      <div className="sh-cal-card p-4 space-y-2.5">
        <div className="flex items-center gap-1.5 text-[14px] font-bold text-[#141824]">
          <Sparkles className="w-4 h-4 text-[#007aff]" />
          今日次元重叠
        </div>

        <button
          type="button"
          onClick={() => onJumpToDate(today, "user")}
          className="sh-cal-dashed-item w-full text-left px-3.5 py-2.5"
        >
          <div className="text-[12px] font-semibold text-[#3d4a5c]">📌 我的行程</div>
          <div className="text-[12px] text-[#5e6b7e] mt-0.5 truncate">
            {todayUserItems.length > 0
              ? `${todayUserItems[0].startTime} – ${todayUserItems[0].endTime} ${todayUserItems[0].title}${todayUserItems.length > 1 ? ` 等 ${todayUserItems.length} 项` : ""}`
              : "今天暂无安排，点此去记一条"}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onJumpToDate(today, "character")}
          className="sh-cal-dashed-item w-full text-left px-3.5 py-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[#2d63b8]">
              ☁️ {selectedChar?.name || "TA"} 的此刻状态
            </span>
            <span
              className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold"
              style={{ color: currentBusy.color, backgroundColor: currentBusy.bg }}
            >
              {currentBusy.label}
            </span>
          </div>
          <div className="text-[12px] text-[#4b5b73] mt-0.5 truncate">
            {currentCharItem
              ? `${currentCharItem.startTime} – ${currentCharItem.endTime} ${currentCharItem.title}`
              : todayCharItems.length > 0
                ? "当前时段空闲中，点此查看时间轴"
                : "还没有生成今日轨迹，点此生成"}
          </div>
        </button>

        <div className="sh-cal-dashed-item px-3.5 py-2.5">
          <div className="text-[12px] font-semibold text-[#3d4a5c]">
            📝 待办事项 ({pendingUserTodos.length})
          </div>
          <div className="text-[12px] text-[#5e6b7e] mt-0.5 truncate">
            {pendingUserTodos.length > 0
              ? pendingUserTodos.slice(0, 2).map(t => t.text).join(" · ")
              : "今日没有待办事项"}
          </div>
        </div>
      </div>

      {/* Tap-Date Bottom Sheet: 「那天的心情」 */}
      {activeMoodDate && (
        <div
          className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[2px] flex items-end justify-center"
          onClick={() => setActiveMoodDate(null)}
        >
          <div
            className="sh-cal-sheet w-full max-w-[430px] p-5 space-y-4 max-h-[82vh] overflow-y-auto"
            style={{ paddingBottom: "calc(24px + env(safe-area-inset-bottom, 0px))" }}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[16px] font-bold text-[#141824]">那天的心情</div>
                <div className="sh-cal-num text-[12px] text-[#7b849b]">{activeMoodDate}</div>
              </div>
              <button
                type="button"
                onClick={() => setActiveMoodDate(null)}
                className="p-1.5 rounded-full bg-black/5 text-[#5e677c]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Emoji Sticker Picker */}
            <div className="space-y-2">
              <div className="text-[12px] font-semibold text-[#5e677c]">
                贴上 Emoji 心情贴纸（点选亮起，长按/右键格子可替换常用表情）
              </div>
              <div className="grid grid-cols-10 gap-1">
                {quickEmojis.map((em, idx) => {
                  const chosen = activeMood?.emojis.includes(em);
                  return (
                    <button
                      key={`${em}_${idx}`}
                      type="button"
                      onClick={() => handleToggleEmoji(em, false)}
                      onContextMenu={e => {
                        e.preventDefault();
                        setReplacingSlotIdx(idx);
                        setReplaceDraft(em);
                      }}
                      onTouchStart={() => {
                        if (longPressRef.current) clearTimeout(longPressRef.current);
                        longPressRef.current = setTimeout(() => {
                          setReplacingSlotIdx(idx);
                          setReplaceDraft(em);
                        }, 420);
                      }}
                      onTouchEnd={() => {
                        if (longPressRef.current) clearTimeout(longPressRef.current);
                      }}
                      onTouchMove={() => {
                        if (longPressRef.current) clearTimeout(longPressRef.current);
                      }}
                      className={`h-8 rounded-xl text-[17px] flex items-center justify-center transition ${
                        chosen ? "bg-[#007aff]/15 ring-1.5 ring-[#007aff] scale-105" : "bg-white/75"
                      }`}
                    >
                      {em}
                    </button>
                  );
                })}
              </div>
              {replacingSlotIdx !== null && (
                <div className="flex items-center gap-1.5 rounded-xl bg-[#edf5ff] px-2.5 py-1.5">
                  <span className="text-[11px] text-[#35558a] shrink-0">替换第 {replacingSlotIdx + 1} 格：</span>
                  <input
                    type="text"
                    value={replaceDraft}
                    onChange={e => setReplaceDraft(e.target.value)}
                    placeholder="输入新 Emoji"
                    className="w-20 rounded-lg border border-[#007aff]/25 bg-white px-2 py-0.5 text-[13px] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (replaceDraft.trim()) {
                        setQuickEmojis(replaceQuickEmojiSlot(replacingSlotIdx, replaceDraft.trim()));
                      }
                      setReplacingSlotIdx(null);
                    }}
                    className="px-2.5 py-0.5 rounded-lg bg-[#007aff] text-white text-[11px] font-semibold"
                  >
                    替换
                  </button>
                  <button
                    type="button"
                    onClick={() => setReplacingSlotIdx(null)}
                    className="text-[11px] text-[#7b849b] ml-auto"
                  >
                    取消
                  </button>
                </div>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customEmoji}
                  onChange={e => setCustomEmoji(e.target.value)}
                  placeholder="也可以输入任意自定义 Emoji..."
                  className="flex-1 rounded-xl border border-[#007aff]/15 bg-white/85 px-3 py-1.5 text-[12.5px] outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (customEmoji.trim()) {
                      handleToggleEmoji(customEmoji.trim(), true);
                      setCustomEmoji("");
                    }
                  }}
                  className={`px-3.5 py-1.5 rounded-xl text-white text-[12px] font-semibold shrink-0 inline-flex items-center gap-1 transition ${
                    stickerSaved ? "bg-[#34c759]" : "bg-[#007aff]"
                  }`}
                >
                  {stickerSaved ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      已贴上
                    </>
                  ) : (
                    "贴上去"
                  )}
                </button>
              </div>
            </div>

            {/* 1. User Mood Note + Character's reply to user's note */}
            <div className="rounded-2xl bg-white/90 border border-[#d6e6ff] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-bold text-[#141824]">我的当天心情笔记</span>
                <button
                  type="button"
                  onClick={handleSaveNote}
                  className={`px-3 py-1 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1 transition ${
                    noteSaved
                      ? "bg-[#34c759]/15 text-[#16883e]"
                      : "bg-[#007aff]/12 text-[#007aff]"
                  }`}
                >
                  {noteSaved ? (
                    <>
                      <Check className="w-3 h-3" />
                      已保存
                    </>
                  ) : (
                    "保存笔记"
                  )}
                </button>
              </div>
              <textarea
                rows={2}
                value={noteDraft}
                onChange={e => setNoteDraft(e.target.value)}
                onBlur={handleSaveNote}
                placeholder="记一句今天的心情或发生了什么..."
                className="w-full rounded-xl border border-black/10 bg-[#f8fbff] p-2.5 text-[13px] outline-none resize-none"
              />

              {/* TA's comment on MY mood note */}
              {selectedChar && (
                <div className="pt-2 border-t border-[#d6e6ff] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Avatar src={selectedChar.avatar || undefined} name={selectedChar.name} size="sm" />
                      <span className="text-[12px] font-semibold text-[#35558a] truncate">
                        {selectedChar.name} 给我的留言
                      </span>
                      {activeMood?.charReplyEmoji && <span className="text-[14px]">{activeMood.charReplyEmoji}</span>}
                      {activeMood?.charReplyTime && (
                        <span className="sh-cal-num text-[10.5px] text-[#8a93a8]">{activeMood.charReplyTime}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={replyLoading}
                        onClick={handleRequestReplyToUser}
                        className="px-2.5 py-1 rounded-full bg-[#007aff] text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3 h-3 ${replyLoading ? "animate-spin" : ""}`} />
                        {activeMood?.charReplyToUser ? "重试" : "让 TA 留言"}
                      </button>
                      {activeMood?.charReplyToUser && (
                        <button
                          type="button"
                          onClick={handleDeleteReplyToUser}
                          className="p-1 rounded-full bg-[#f0f5ff] text-[#7b849b] hover:text-[#ff2d55]"
                          title="删除这条留言"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  {replyError && (
                    <div className="text-[11.5px] text-[#ff2d55]">{replyError}</div>
                  )}
                  {activeMood?.charReplyToUser && (
                    <div className="text-[12.5px] text-[#354056] leading-relaxed pl-2.5 border-l-2 border-[#7eb4ff]">
                      {activeMood.charReplyToUser}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 2. Character's Own Mood Diary + User's reply to TA */}
            {selectedChar && (
              <div className="rounded-2xl bg-[#edf5ff] border border-[#b8d8ff] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar src={selectedChar.avatar || undefined} name={selectedChar.name} size="sm" />
                    <span className="text-[13px] font-bold text-[#141824] truncate">{selectedChar.name} 的当天心情</span>
                    {activeMood?.charMoodEmoji && (
                      <span className="text-[15px]">{activeMood.charMoodEmoji}</span>
                    )}
                    {activeMood?.charNoteTime && (
                      <span className="sh-cal-num text-[10.5px] text-[#7b849b]">{activeMood.charNoteTime}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={commentLoading}
                      onClick={handleRequestCharComment}
                      className="px-2.5 py-1 rounded-full bg-white text-[#007aff] border border-[#b8d8ff] text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3 h-3 ${commentLoading ? "animate-spin" : ""}`} />
                      {activeMood?.charNote ? "重写" : "记一条"}
                    </button>
                    {activeMood?.charNote && (
                      <button
                        type="button"
                        onClick={handleDeleteCharComment}
                        className="p-1 rounded-full bg-white/80 text-[#7b849b] hover:text-[#ff2d55]"
                        title="删除角色心情"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {commentError && (
                  <div className="text-[11.5px] text-[#ff2d55] bg-white/80 rounded-xl px-2.5 py-1.5">
                    {commentError}
                  </div>
                )}
                <div className="text-[13px] text-[#354056] leading-relaxed pl-2.5 border-l-2 border-[#7eb4ff]">
                  {activeMood?.charNote || `${selectedChar.name} 今天还没写心情日记，点右上角「记一条」可立即生成（日常也会随机记录）。`}
                </div>
                {(activeMood?.replies?.length || 0) > 0 && (
                  <div className="space-y-1 pt-1">
                    {activeMood!.replies.map(r => (
                      <div key={r.id} className="text-[12px] text-[#5e677c] bg-white/80 rounded-xl px-2.5 py-1.5">
                        <span className="sh-cal-num text-[10.5px] text-[#8a93a8] mr-1.5">{r.time}</span>
                        {r.text}
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    value={replyDraft}
                    onChange={e => setReplyDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") handleSendReply(); }}
                    placeholder="给 TA 留言..."
                    className="flex-1 rounded-full bg-white/90 border border-black/10 px-3.5 py-1.5 text-[12.5px] outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSendReply}
                    className="px-3.5 py-1.5 rounded-full bg-[#007aff] text-white text-[12px] font-semibold inline-flex items-center gap-1"
                  >
                    <Send className="w-3 h-3" />
                    发送
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  handleSaveNote();
                  const d = activeMoodDate;
                  setActiveMoodDate(null);
                  onJumpToDate(d, "user");
                }}
                className="py-2.5 rounded-full bg-white border border-[#007aff]/25 text-[#007aff] text-[13px] font-semibold"
              >
                看我的日程
              </button>
              <button
                type="button"
                onClick={() => {
                  handleSaveNote();
                  const d = activeMoodDate;
                  setActiveMoodDate(null);
                  onJumpToDate(d, "character");
                }}
                className="py-2.5 rounded-full bg-[#007aff] text-white text-[13px] font-semibold"
              >
                看 TA 的日程
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Month-Year Jump Picker Modal (Matches user screenshot, white-blue theme) */}
      {showJumpPicker && (
        <div
          className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-5"
          onClick={() => setShowJumpPicker(false)}
        >
          <div
            className="w-full max-w-[330px] rounded-[28px] bg-[#f4f8ff] border border-white p-5 space-y-4 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="sh-cal-num text-[14px] font-semibold text-[#5e6b7e]">
                {pickerYear}年 {monthMeta.month + 1}月
              </span>
              <button
                type="button"
                onClick={() => setShowJumpPicker(false)}
                className="w-7 h-7 rounded-full bg-white text-[#5e6b7e] flex items-center justify-center shadow-xs"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Year pill */}
            <div className="rounded-full bg-white py-2.5 px-4 flex items-center justify-between shadow-xs">
              <button
                type="button"
                onClick={() => setPickerYear(y => y - 1)}
                className="p-1 text-[#007aff]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="sh-cal-num text-[16px] font-bold text-[#141824]">{pickerYear}年</span>
              <button
                type="button"
                onClick={() => setPickerYear(y => y + 1)}
                className="p-1 text-[#007aff]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* 3x4 Months Grid */}
            <div className="grid grid-cols-3 gap-2.5">
              {Array.from({ length: 12 }).map((_, mIdx) => {
                const active = pickerYear === monthMeta.year && mIdx === monthMeta.month;
                return (
                  <button
                    key={mIdx}
                    type="button"
                    onClick={() => jumpToYearMonth(pickerYear, mIdx)}
                    className={`sh-cal-num py-2.5 rounded-2xl text-[14px] font-semibold transition ${
                      active
                        ? "bg-[#007aff] text-white shadow-[0_4px_14px_rgba(0,122,255,0.35)]"
                        : "bg-white text-[#3d4a5c] shadow-xs hover:bg-[#eaf3ff]"
                    }`}
                  >
                    {mIdx + 1}月
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                setMonthOffset(0);
                setShowJumpPicker(false);
              }}
              className="w-full py-2.5 rounded-2xl bg-white text-[#007aff] text-[13.5px] font-semibold shadow-xs"
            >
              回到今天
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
