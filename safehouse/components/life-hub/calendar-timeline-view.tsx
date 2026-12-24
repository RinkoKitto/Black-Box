"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Clock,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Avatar } from "@/components/ui/primitives";
import type { CalendarOwnerType, CalendarScheduleItem } from "@/lib/calendar-types";
import {
  addMoodEntry,
  addTodoItem,
  deleteTodoItem,
  isCalendarProgressiveRevealEnabled,
  LIFE_HUB_UPDATED_EVENT,
  loadMoodEntries,
  loadTodos,
  nowHHMM,
  setCalendarProgressiveRevealEnabled,
  todayIsoDate,
  toggleTodoItem,
} from "@/lib/life-hub/storage";
import { MOOD_OPTIONS, type MoodEntry, type MoodKind, type TodoItem } from "@/lib/life-hub/types";

const CARD_PASTELS: Record<string, string> = {
  blue: "bg-sky-50/90 border-sky-200/70",
  green: "bg-emerald-50/90 border-emerald-200/70",
  amber: "bg-amber-50/90 border-amber-200/70",
  rose: "bg-rose-50/90 border-rose-200/70",
  violet: "bg-violet-50/90 border-violet-200/70",
  teal: "bg-teal-50/90 border-teal-200/70",
  slate: "bg-slate-50/90 border-slate-200/70",
  lilac: "bg-purple-50/90 border-purple-200/70",
};

const DOT_COLORS: Record<string, string> = {
  blue: "bg-sky-400",
  green: "bg-emerald-400",
  amber: "bg-amber-400",
  rose: "bg-rose-400",
  violet: "bg-violet-400",
  teal: "bg-teal-400",
  slate: "bg-slate-400",
  lilac: "bg-purple-400",
};

export function CalendarTimelineView({
  ownerType,
  ownerId,
  ownerName,
  ownerAvatar,
  selectedDate,
  weekdayLabel,
  dayTheme,
  items,
  generating,
  onGenerateDay,
  onAddManual,
  onEditItem,
  onClearDay,
}: {
  ownerType: CalendarOwnerType;
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string | null;
  selectedDate: string;
  weekdayLabel: string;
  dayTheme?: string;
  items: CalendarScheduleItem[];
  generating: boolean;
  onGenerateDay: () => void;
  onAddManual: () => void;
  onEditItem: (item: CalendarScheduleItem) => void;
  onClearDay?: () => void;
}) {
  const [progressiveReveal, setProgressiveReveal] = useState(() => isCalendarProgressiveRevealEnabled());
  const [clockText, setClockText] = useState(() => nowHHMM());
  const [todos, setTodos] = useState<TodoItem[]>(() => loadTodos());
  const [moods, setMoods] = useState<MoodEntry[]>(() => loadMoodEntries());
  const [todoTab, setTodoTab] = useState<"user" | "character">(ownerType === "character" ? "character" : "user");
  const [todoInput, setTodoInput] = useState("");
  const [quickMoodNote, setQuickMoodNote] = useState("");
  const [quickMoodKind, setQuickMoodKind] = useState<MoodKind>("calm");

  const isToday = selectedDate === todayIsoDate();

  useEffect(() => {
    const timer = setInterval(() => setClockText(nowHHMM()), 30_000);
    const onUpdate = () => {
      setTodos(loadTodos());
      setMoods(loadMoodEntries());
    };
    window.addEventListener(LIFE_HUB_UPDATED_EVENT, onUpdate);
    return () => {
      clearInterval(timer);
      window.removeEventListener(LIFE_HUB_UPDATED_EVENT, onUpdate);
    };
  }, []);

  const sortedItems = useMemo(
    () => [...items].sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [items],
  );

  // Progressive reveal: when enabled on today for a character, reveal items with startTime <= now
  const shouldGate = progressiveReveal && isToday && ownerType === "character";
  const revealedItems = useMemo(
    () => (shouldGate ? sortedItems.filter(item => item.startTime <= clockText) : sortedItems),
    [sortedItems, shouldGate, clockText],
  );
  const lockedItems = useMemo(
    () => (shouldGate ? sortedItems.filter(item => item.startTime > clockText) : []),
    [sortedItems, shouldGate, clockText],
  );

  const toggleReveal = () => {
    const next = !progressiveReveal;
    setProgressiveReveal(next);
    setCalendarProgressiveRevealEnabled(next);
  };

  const visibleTodos = useMemo(() => {
    if (todoTab === "user") return todos.filter(t => t.ownerType === "user");
    return todos.filter(t => t.ownerType === "character" && t.ownerId === ownerId);
  }, [todos, todoTab, ownerId]);

  const todayMoods = useMemo(
    () => moods.filter(m => m.date === selectedDate),
    [moods, selectedDate],
  );

  const handleAddTodo = () => {
    if (!todoInput.trim()) return;
    addTodoItem({
      ownerType: todoTab,
      ownerId: todoTab === "user" ? "self" : ownerId,
      text: todoInput,
      dueDate: selectedDate,
      createdBy: "user",
    });
    setTodoInput("");
  };

  const handleQuickMood = () => {
    addMoodEntry(quickMoodKind, quickMoodNote);
    setQuickMoodNote("");
  };

  const displayDateLabel = (() => {
    const [, m, d] = selectedDate.split("-");
    return `${Number(m)}月${Number(d)}日（${weekdayLabel}）`;
  })();

  return (
    <div className="px-4 pb-8 space-y-4">
      {/* Top Character / Owner Header Card (NJJ-inspired) */}
      <div className="rounded-3xl bg-white/90 backdrop-blur-md border border-black/5 p-4 shadow-sm flex items-center gap-3.5">
        <div className="shrink-0">
          <Avatar
            src={ownerAvatar || undefined}
            name={ownerName}
            size="lg"
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[16px] font-bold text-neutral-900 truncate">{ownerName}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-neutral-100 text-neutral-700 truncate max-w-[180px]">
              {dayTheme || (ownerType === "character" ? "今日行程已待命" : "我的今日计划")}
            </span>
            {ownerType === "character" && isToday && (
              <button
                type="button"
                onClick={toggleReveal}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${
                  progressiveReveal
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-amber-50 text-amber-700 border-amber-200"
                }`}
              >
                {progressiveReveal ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                {progressiveReveal ? "到点解锁中" : "已预览全天"}
              </button>
            )}
          </div>
        </div>
        <button
          type="button"
          disabled={generating}
          onClick={onGenerateDay}
          title="提前生成这一天的计划"
          className="w-10 h-10 rounded-full bg-rose-50 text-rose-500 border border-rose-200/70 flex items-center justify-center shrink-0 active:scale-95 disabled:opacity-50"
        >
          <Sparkles className={`w-4 h-4 ${generating ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Date row + Actions */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-rose-400" />
          <span className="text-[15px] font-bold text-neutral-900">{displayDateLabel}</span>
          {isToday && (
            <span className="text-[11px] font-mono text-neutral-400">现在 {clockText}</span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onAddManual}
            className="px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-white border border-black/10 text-neutral-700 inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            记一条
          </button>
          {onClearDay && items.length > 0 && (
            <button
              type="button"
              onClick={onClearDay}
              className="p-1.5 rounded-full bg-rose-50 text-rose-500"
              aria-label="清空当日日程"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Vertical Timeline */}
      {sortedItems.length === 0 ? (
        <div className="rounded-2xl bg-white/80 border border-black/5 p-8 text-center space-y-2.5">
          <div className="text-[14px] font-semibold text-neutral-700">这一天还没有安排</div>
          <p className="text-[12px] text-neutral-500">
            点右上角 ✨ 可以提前生成一整天的计划；开启「到点解锁」后，未到时间的日程会自动隐藏，到了点慢慢放出来！
          </p>
          <button
            type="button"
            disabled={generating}
            onClick={onGenerateDay}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-500 text-white text-[12.5px] font-semibold"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {generating ? "正在生成全天计划..." : "提前生成今日计划"}
          </button>
        </div>
      ) : (
        <div className="relative pl-14 space-y-3">
          {/* Vertical rail */}
          <div className="absolute left-[46px] top-3 bottom-3 w-[1.5px] bg-neutral-200/90" />

          {revealedItems.map(item => {
            const isNow = isToday && item.startTime <= clockText && clockText < item.endTime;
            const pastel = CARD_PASTELS[item.colorKey] || CARD_PASTELS.blue;
            const dot = DOT_COLORS[item.colorKey] || DOT_COLORS.blue;
            return (
              <div key={item.id} className="relative">
                {/* Left time & dot */}
                <div className="absolute -left-14 top-3 w-11 text-right">
                  <div className="text-[11px] font-mono font-semibold text-neutral-600">{item.startTime}</div>
                </div>
                <div
                  className={`absolute -left-[12px] top-4 w-2.5 h-2.5 rounded-full border-2 border-white ${
                    isNow ? "bg-emerald-500 ring-4 ring-emerald-200" : "bg-rose-400"
                  }`}
                />

                {/* Card */}
                <button
                  type="button"
                  onClick={() => onEditItem(item)}
                  className={`w-full text-left rounded-2xl border p-3.5 shadow-sm transition active:scale-[0.99] ${pastel}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[14.5px] font-bold text-neutral-900">
                      {item.emoji ? `${item.emoji} ` : ""}{item.title}
                    </div>
                    {isNow && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500 text-white shrink-0 animate-pulse">
                        此刻正在做
                      </span>
                    )}
                  </div>
                  {item.location && (
                    <div className="text-[12px] text-neutral-500 mt-0.5">{item.location}</div>
                  )}
                  <div className="mt-2 flex items-center gap-1.5 text-[11.5px] font-mono text-neutral-500">
                    <span>{item.startTime} – {item.endTime}</span>
                    <span className={`w-2 h-2 rounded-full ${dot}`} />
                  </div>
                  {(item.note || item.mood) && (
                    <div className="mt-2.5 pt-2 border-t border-black/5 text-[11.5px] text-neutral-600 flex items-center justify-between gap-2">
                      <span className="truncate">{item.note || item.mood}</span>
                    </div>
                  )}
                </button>
              </div>
            );
          })}

          {/* Locked future items banner */}
          {lockedItems.length > 0 && (
            <div className="relative">
              <div className="absolute -left-14 top-3 w-11 text-right">
                <div className="text-[11px] font-mono text-neutral-400">{lockedItems[0].startTime}</div>
              </div>
              <div className="absolute -left-[12px] top-4 w-2.5 h-2.5 rounded-full border-2 border-white bg-neutral-300" />
              <div className="rounded-2xl border border-dashed border-neutral-300 bg-white/70 backdrop-blur-sm p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-neutral-100 text-neutral-500 flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-neutral-700">
                      还有 {lockedItems.length} 项后续计划待解锁
                    </div>
                    <div className="text-[11px] text-neutral-500 flex items-center gap-1 mt-0.5">
                      <Clock className="w-3 h-3" />
                      下一项将在 {lockedItems[0].startTime} 自动放出来
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={toggleReveal}
                  className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-neutral-900 text-white shrink-0"
                >
                  偷看全天
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Dual Todos Strip (我的待办 / TA 的待办) */}
      <div className="rounded-2xl bg-white/85 backdrop-blur-md border border-black/5 p-4 space-y-2.5 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="text-[13.5px] font-bold text-neutral-900">双向待办清单</div>
          <div className="flex gap-1 bg-neutral-100 rounded-full p-0.5">
            <button
              type="button"
              onClick={() => setTodoTab("user")}
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                todoTab === "user" ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500"
              }`}
            >
              我的
            </button>
            {ownerType === "character" && (
              <button
                type="button"
                onClick={() => setTodoTab("character")}
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                  todoTab === "character" ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500"
                }`}
              >
                {ownerName} 的
              </button>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={todoInput}
            onChange={e => setTodoInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") handleAddTodo(); }}
            placeholder={todoTab === "user" ? "记一条我的待办（聊天里说也能自动记）" : `给 ${ownerName} 加一条待办`}
            className="flex-1 rounded-xl border border-black/10 bg-neutral-50/70 px-3 py-1.5 text-[12.5px] outline-none"
          />
          <button
            type="button"
            onClick={handleAddTodo}
            className="px-3 py-1.5 rounded-xl bg-[#007AFF] text-white text-[12px] font-semibold shrink-0"
          >
            添加
          </button>
        </div>
        {visibleTodos.length > 0 && (
          <div className="space-y-1.5 pt-1">
            {visibleTodos.slice(0, 8).map(item => (
              <div key={item.id} className="flex items-center gap-2 text-[12.5px]">
                <button
                  type="button"
                  onClick={() => toggleTodoItem(item.id, "user")}
                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                    item.done ? "bg-emerald-500 border-emerald-500 text-white" : "border-neutral-300"
                  }`}
                >
                  {item.done && <Check className="w-3 h-3" />}
                </button>
                <span className={`flex-1 truncate ${item.done ? "line-through text-neutral-400" : "text-neutral-800"}`}>
                  {item.text}
                </span>
                <button
                  type="button"
                  onClick={() => deleteTodoItem(item.id)}
                  className="text-neutral-300 hover:text-red-500 p-0.5"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Quick Daily Mood Logger */}
      <div className="rounded-2xl bg-white/85 backdrop-blur-md border border-black/5 p-4 space-y-2.5 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="text-[13.5px] font-bold text-neutral-900">今日心情</div>
          <span className="text-[11px] text-neutral-400">
            {todayMoods.length > 0 ? `已记 ${todayMoods.length} 条` : "随时记一笔"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-1">
          {MOOD_OPTIONS.map(opt => (
            <button
              key={opt.kind}
              type="button"
              onClick={() => setQuickMoodKind(opt.kind)}
              title={opt.label}
              className={`flex-1 py-1.5 rounded-xl text-[16px] transition ${
                quickMoodKind === opt.kind ? "bg-blue-50 ring-1 ring-[#007AFF] scale-105" : "bg-neutral-50"
              }`}
            >
              {opt.emoji}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={quickMoodNote}
            onChange={e => setQuickMoodNote(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") handleQuickMood(); }}
            placeholder="此刻在想什么？（可选）"
            className="flex-1 rounded-xl border border-black/10 bg-neutral-50/70 px-3 py-1.5 text-[12.5px] outline-none"
          />
          <button
            type="button"
            onClick={handleQuickMood}
            className="px-3 py-1.5 rounded-xl bg-neutral-900 text-white text-[12px] font-semibold shrink-0"
          >
            记录
          </button>
        </div>
        {todayMoods.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {todayMoods.slice(0, 6).map(m => (
              <span
                key={m.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-neutral-100 text-neutral-700"
              >
                {m.emoji} {m.time} {m.note ? `· ${m.note}` : m.label}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
