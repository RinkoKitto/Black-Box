"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Avatar } from "@/components/ui/primitives";
import type { CalendarScheduleItem } from "@/lib/calendar-types";
import { BUSY_LEVEL_META, USER_BUSY_LEVEL_DESC } from "@/lib/life-hub/calendar-ext";
import {
  addTodoItem,
  deleteTodoItem,
  isCalendarProgressiveRevealEnabled,
  nowHHMM,
  setCalendarProgressiveRevealEnabled,
  todayIsoDate,
  toggleTodoItem,
} from "@/lib/life-hub/storage";
import type { TodoItem } from "@/lib/life-hub/types";

export function CalendarTimelineIos({
  mode,
  ownerId,
  ownerName,
  ownerAvatar,
  selectedDate,
  weekdayLabel,
  dayTheme,
  items,
  todos,
  generating,
  onChangeDate,
  onOpenGenSheet,
  onSaveItem,
  onDeleteItem,
  onAddNewItem,
}: {
  mode: "user" | "character";
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string | null;
  selectedDate: string;
  weekdayLabel: string;
  dayTheme?: string;
  items: CalendarScheduleItem[];
  todos: TodoItem[];
  generating: boolean;
  onChangeDate: (deltaDays: number) => void;
  onOpenGenSheet: () => void;
  onSaveItem: (item: CalendarScheduleItem) => void;
  onDeleteItem: (itemId: string) => void;
  onAddNewItem: () => void;
}) {
  const [progressiveReveal, setProgressiveReveal] = useState(() => isCalendarProgressiveRevealEnabled());
  const [clockText, setClockText] = useState(() => nowHHMM());
  const [todoExpanded, setTodoExpanded] = useState(false);
  const [todoInput, setTodoInput] = useState("");
  const [editingItem, setEditingItem] = useState<CalendarScheduleItem | null>(null);

  const isToday = selectedDate === todayIsoDate();

  useEffect(() => {
    const timer = setInterval(() => setClockText(nowHHMM()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const normTime = (t: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec((t || "").trim());
    if (!m) return t || "00:00";
    return `${m[1].padStart(2, "0")}:${m[2]}`;
  };

  const sortedItems = useMemo(
    () => [...items].sort((a, b) => normTime(a.startTime).localeCompare(normTime(b.startTime))),
    [items],
  );

  const shouldGate = mode === "character" && isToday && progressiveReveal;
  const revealedItems = useMemo(
    () => (shouldGate ? sortedItems.filter(it => normTime(it.startTime) <= clockText) : sortedItems),
    [sortedItems, shouldGate, clockText],
  );
  const lockedItems = useMemo(
    () => (shouldGate ? sortedItems.filter(it => normTime(it.startTime) > clockText) : []),
    [sortedItems, shouldGate, clockText],
  );

  const ownerTodos = useMemo(() => {
    if (mode === "user") return todos.filter(t => t.ownerType === "user");
    return todos.filter(t => t.ownerType === "character" && t.ownerId === ownerId);
  }, [todos, mode, ownerId]);

  const toggleReveal = () => {
    const next = !progressiveReveal;
    setProgressiveReveal(next);
    setCalendarProgressiveRevealEnabled(next);
  };

  const handleAddTodo = () => {
    if (!todoInput.trim()) return;
    addTodoItem({
      ownerType: mode,
      ownerId: mode === "user" ? "self" : ownerId,
      text: todoInput,
      dueDate: selectedDate,
      createdBy: "user",
    });
    setTodoInput("");
  };

  const dateTitle = `${Number(selectedDate.slice(5, 7))}月${Number(selectedDate.slice(8, 10))}日（${weekdayLabel}）`;

  return (
    <div className="px-4 space-y-4">
      {/* Top Character / User Banner Card */}
      <div className="sh-cal-card p-4 flex items-center gap-3.5">
        <Avatar src={ownerAvatar || undefined} name={ownerName} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="text-[16px] font-bold text-[#141824] truncate">{ownerName}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#007aff]/10 text-[#0063d1] truncate max-w-[170px]">
              {dayTheme || (mode === "character" ? `今日行程 ${sortedItems.length} 项` : `今日行程 ${sortedItems.length} · 待办 ${ownerTodos.filter(t => !t.done).length}`)}
            </span>
            {mode === "character" && isToday && (
              <button
                type="button"
                onClick={toggleReveal}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                  progressiveReveal
                    ? "bg-[#34c759]/12 text-[#16883e]"
                    : "bg-[#ff9500]/12 text-[#d97700]"
                }`}
              >
                {progressiveReveal ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                {progressiveReveal ? "到点解锁中" : "已预览全天"}
              </button>
            )}
          </div>
        </div>
        {mode === "character" ? (
          <button
            type="button"
            disabled={generating}
            onClick={onOpenGenSheet}
            className="w-10 h-10 rounded-full bg-[#007aff] text-white flex items-center justify-center shrink-0 shadow-sm active:scale-95 disabled:opacity-50"
            title="生成角色行程与设置"
          >
            <Sparkles className={`w-4 h-4 ${generating ? "animate-spin" : ""}`} />
          </button>
        ) : (
          <button
            type="button"
            onClick={onAddNewItem}
            className="w-10 h-10 rounded-full bg-[#007aff] text-white flex items-center justify-center shrink-0 shadow-sm active:scale-95"
            title="新增我的日程"
          >
            <Plus className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Date Navigation Row */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#007aff]" />
          <span className="text-[15px] font-bold text-[#141824]">{dateTitle}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChangeDate(-1)}
            className="p-1.5 rounded-full bg-white/80 border border-white/95 text-[#007aff]"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onChangeDate(1)}
            className="p-1.5 rounded-full bg-white/80 border border-white/95 text-[#007aff]"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onAddNewItem}
            className="ml-1 px-2.5 py-1 rounded-full text-[11.5px] font-semibold bg-white/85 border border-white/95 text-[#007aff]"
          >
            + 记一条
          </button>
        </div>
      </div>

      {/* Vertical Timeline */}
      {sortedItems.length === 0 ? (
        <div className="sh-cal-card p-8 text-center space-y-2.5">
          <div className="text-[14px] font-semibold text-[#141824]">这一天还没有安排</div>
          <p className="text-[12px] text-[#6b7489]">
            {mode === "character"
              ? "点右上角 ✨ 配置并生成 TA 的一天轨迹，到时间会慢慢解锁放出。"
              : "点右上角 + 记一条你的日程安排吧。"}
          </p>
          {mode === "character" && (
            <button
              type="button"
              onClick={onOpenGenSheet}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#007aff] text-white text-[12.5px] font-semibold"
            >
              <Sparkles className="w-3.5 h-3.5" />
              生成今日行程
            </button>
          )}
        </div>
      ) : (
        <div className="relative space-y-3">
          {/* Pixel-aligned vertical rail centered inside the 20px axis column (left = 44px time + 10px center = 54px) */}
          <div className="pointer-events-none absolute left-[53px] top-4 bottom-4 w-[2px] bg-[#b8d8ff]" />

          {revealedItems.map(item => {
            const isNow = isToday && normTime(item.startTime) <= clockText && clockText < normTime(item.endTime);
            const isSudden = item.title.includes("⚡") || item.emoji === "⚡";
            const busy = BUSY_LEVEL_META[((item.busyLevel ?? 0) as 0 | 1 | 2 | 3)];

            return (
              <div key={item.id} className="relative flex items-start">
                {/* Left Time Column (44px) */}
                <div className="w-[44px] pr-1 pt-2.5 text-right shrink-0">
                  <div className="sh-cal-num text-[11.5px] font-bold text-[#3d4a5c] leading-tight">
                    {normTime(item.startTime)}
                  </div>
                </div>

                {/* Center Dot Column (20px, dead-center on the 54px rail) */}
                <div className="w-[20px] pt-3 flex justify-center shrink-0 relative z-10">
                  <div
                    className={`w-3 h-3 rounded-full border-2 border-white shadow-xs ${
                      isNow ? "bg-[#34c759] ring-4 ring-[#34c759]/25" : "bg-[#007aff]"
                    }`}
                  />
                </div>

                {/* Right Speech-Bubble Card with Left Pointer */}
                <div className="relative flex-1 min-w-0 pl-1.5">
                  <div
                    className="pointer-events-none absolute left-0 top-3.5 w-2 h-2 rotate-45 border-l border-b"
                    style={{
                      backgroundColor: isSudden ? "rgba(240, 247, 255, 0.9)" : "rgba(255, 255, 255, 0.82)",
                      borderColor: isSudden ? "rgba(90, 160, 255, 0.55)" : "rgba(138, 190, 255, 0.48)",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setEditingItem({ ...item })}
                    className={`w-full text-left p-3.5 transition active:scale-[0.99] ${
                      isSudden ? "sh-cal-bubble-sudden" : "sh-cal-bubble"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-[14.5px] font-bold text-[#3d4a5c]">
                        {item.emoji && !item.title.startsWith(item.emoji) ? `${item.emoji} ` : ""}
                        {item.title}
                      </div>
                      {isNow && (
                        <span className="text-[11px] font-semibold text-[#16883e] shrink-0">
                          ● 当前正在经历
                        </span>
                      )}
                    </div>
                    {item.location && (
                      <div className="text-[12px] text-[#6b7a8f] mt-0.5">{item.location}</div>
                    )}
                    <div className="mt-1.5 flex items-center gap-2 text-[11.5px] text-[#6b7a8f]">
                      <span className="sh-cal-num">{normTime(item.startTime)} – {normTime(item.endTime)}</span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: busy.color }}>
                        <i className="w-1.5 h-1.5 rounded-full inline-block" style={{ backgroundColor: busy.color }} />
                        {busy.label}
                      </span>
                    </div>
                    {(item.note || item.mood) && (
                      <div className="mt-2 pt-2 border-t border-[#8abeff]/25 text-[11.5px] text-[#5e6e85] text-right">
                        {item.note || item.mood}
                      </div>
                    )}
                  </button>
                </div>
              </div>
            );
          })}

          {/* Current time marker pill */}
          {isToday && (
            <div className="relative flex items-center">
              <div className="w-[44px] shrink-0" />
              <div className="w-[20px] flex justify-center shrink-0 relative z-10">
                <div className="w-2.5 h-2.5 rounded-full bg-[#ff3b30] border-2 border-white" />
              </div>
              <span className="sh-cal-num ml-1.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#007aff]/12 text-[#007aff]">
                此刻 {clockText}
              </span>
            </div>
          )}

          {/* Progressive Reveal Footer ("后续轨迹仍在推进中...") */}
          {lockedItems.length > 0 && (
            <div className="relative flex items-start">
              <div className="w-[44px] pr-1 pt-3 text-right shrink-0">
                <div className="sh-cal-num text-[11px] text-[#8a9bb3]">{normTime(lockedItems[0].startTime)}</div>
              </div>
              <div className="w-[20px] pt-3.5 flex justify-center shrink-0 relative z-10">
                <div className="w-2.5 h-2.5 rounded-full border-2 border-white bg-[#9fb5d6]" />
              </div>
              <div className="flex-1 min-w-0 pl-1.5">
                <div className="sh-cal-card p-3.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-[#007aff]/10 text-[#007aff] flex items-center justify-center shrink-0">
                      <Lock className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[#354056]">后续轨迹仍在推进中...</div>
                      <div className="sh-cal-num text-[11px] text-[#7b849b] flex items-center gap-1 mt-0.5">
                        <Clock className="w-3 h-3" />
                        下一段将在 {normTime(lockedItems[0].startTime)} 解锁（共 {lockedItems.length} 项）
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={toggleReveal}
                    className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#007aff]/12 text-[#007aff] shrink-0"
                  >
                    预览全天
                  </button>
                </div>
              </div>
            </div>
          )}

          {lockedItems.length === 0 && revealedItems.length > 0 && (
            <div className="relative flex items-center pt-1">
              <div className="w-[44px] shrink-0" />
              <div className="w-[20px] flex justify-center shrink-0 relative z-10">
                <div className="w-2.5 h-2.5 rounded-full border-2 border-white bg-[#007aff]/45" />
              </div>
              <span className="ml-1.5 inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-medium bg-white/80 text-[#7a8aa0]">
                {shouldGate
                  ? `✓ 今日已安排时段均已早于现在（${clockText}），全部到点解锁`
                  : "💤 一日结束"}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Bottom Todo Drawer (Matches user P1) */}
      <div className="sh-cal-card overflow-hidden">
        <button
          type="button"
          onClick={() => setTodoExpanded(v => !v)}
          className="w-full px-4 py-3 flex items-center justify-between"
        >
          <span className="text-[13.5px] font-bold text-[#141824]">
            📝 {mode === "user" ? "我的待办清单" : `${ownerName} 的待办清单`}
            <span className="sh-cal-num ml-1.5 text-[11.5px] font-normal text-[#7b849b]">
              ({ownerTodos.filter(t => !t.done).length})
            </span>
          </span>
          {todoExpanded ? (
            <ChevronDown className="w-4 h-4 text-[#7b849b]" />
          ) : (
            <ChevronUp className="w-4 h-4 text-[#7b849b]" />
          )}
        </button>

        {todoExpanded && (
          <div className="px-4 pb-4 pt-1 border-t border-black/5 space-y-2.5">
            <div className="flex gap-2">
              <input
                type="text"
                value={todoInput}
                onChange={e => setTodoInput(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") handleAddTodo(); }}
                placeholder={mode === "user" ? "记一条待办（聊天里说也能帮记/打勾）" : `给 ${ownerName} 加一条待办`}
                className="flex-1 rounded-xl border border-[#007aff]/15 bg-white/90 px-3 py-1.5 text-[12.5px] outline-none"
              />
              <button
                type="button"
                onClick={handleAddTodo}
                className="px-3.5 py-1.5 rounded-xl bg-[#007aff] text-white text-[12px] font-semibold shrink-0"
              >
                添加
              </button>
            </div>

            {ownerTodos.length === 0 ? (
              <div className="text-[12px] text-[#8a93a8] text-center py-3">暂无待办事项</div>
            ) : (
              <div className="space-y-1.5">
                {ownerTodos.map(item => (
                  <div
                    key={item.id}
                    className="sh-cal-todo-item px-3 py-2 flex items-center gap-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => toggleTodoItem(item.id, "user")}
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                        item.done ? "bg-[#007aff] border-[#007aff] text-white" : "border-[#b8c4d9] bg-white"
                      }`}
                    >
                      {item.done && <Check className="w-3 h-3" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className={`text-[13px] ${item.done ? "line-through text-[#8a93a8]" : "text-[#141824] font-medium"}`}>
                        {item.text}
                      </div>
                      {(item.createdBy === "character" || item.doneBy === "character") && (
                        <div className="text-[10.5px] text-[#007aff]">
                          {item.createdBy === "character" ? `由 ${item.createdByName || "TA"} 记录` : ""}
                          {item.createdBy === "character" && item.doneBy === "character" ? " · " : ""}
                          {item.doneBy === "character" ? `已由 ${item.doneByName || "TA"} 打勾` : ""}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteTodoItem(item.id)}
                      className="p-1 text-[#b0bac9] hover:text-[#ff2d55]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Edit Schedule Modal with 4-Level Busy Selector (Matches user P3) */}
      {editingItem && (
        <div
          className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setEditingItem(null)}
        >
          <div
            className="w-full max-w-[380px] rounded-[28px] bg-[#f8fbff] border border-white p-5 space-y-3.5 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="text-[16px] font-bold text-[#141824]">编辑日程</div>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="p-1.5 rounded-full bg-black/5 text-[#5e677c]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="text-[11.5px] font-semibold text-[#5e677c] mb-1">标题</div>
                <input
                  type="text"
                  value={editingItem.title}
                  onChange={e => setEditingItem({ ...editingItem, title: e.target.value })}
                  className="w-full rounded-2xl border border-black/10 bg-white px-3.5 py-2 text-[13.5px] outline-none"
                />
              </div>
              <div>
                <div className="text-[11.5px] font-semibold text-[#5e677c] mb-1">地点</div>
                <input
                  type="text"
                  value={editingItem.location}
                  onChange={e => setEditingItem({ ...editingItem, location: e.target.value })}
                  placeholder="添加地点"
                  className="w-full rounded-2xl border border-black/10 bg-white px-3.5 py-2 text-[13.5px] outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="text-[11.5px] font-semibold text-[#5e677c] mb-1">开始时间</div>
                  <input
                    type="time"
                    value={editingItem.startTime}
                    onChange={e => setEditingItem({ ...editingItem, startTime: e.target.value })}
                    className="w-full rounded-2xl border border-black/10 bg-white px-3 py-2 text-[13px] outline-none"
                  />
                </div>
                <div>
                  <div className="text-[11.5px] font-semibold text-[#5e677c] mb-1">结束时间</div>
                  <input
                    type="time"
                    value={editingItem.endTime}
                    onChange={e => setEditingItem({ ...editingItem, endTime: e.target.value })}
                    className="w-full rounded-2xl border border-black/10 bg-white px-3 py-2 text-[13px] outline-none"
                  />
                </div>
              </div>
              <div>
                <div className="text-[11.5px] font-semibold text-[#5e677c] mb-1">备注</div>
                <textarea
                  rows={2}
                  value={editingItem.note || ""}
                  onChange={e => setEditingItem({ ...editingItem, note: e.target.value })}
                  placeholder="简短记录..."
                  className="w-full rounded-2xl border border-black/10 bg-white px-3.5 py-2 text-[13px] outline-none resize-none"
                />
              </div>

              {/* 此时段忙碌等级 (4 levels) */}
              <div className="rounded-2xl bg-[#eef4ff] p-3 space-y-2">
                <div className="text-[12px] font-bold text-[#141824] flex items-center gap-1.5">
                  <span className="w-1 h-3.5 rounded-full bg-[#007aff]" />
                  此时段忙碌等级
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {([0, 1, 2, 3] as const).map(lvl => {
                    const meta = BUSY_LEVEL_META[lvl];
                    const active = (editingItem.busyLevel ?? 0) === lvl;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setEditingItem({ ...editingItem, busyLevel: lvl })}
                        className={`py-2 rounded-xl flex flex-col items-center gap-1 border transition ${
                          active ? "bg-white shadow-xs" : "bg-white/55 border-transparent"
                        }`}
                        style={{ borderColor: active ? meta.color : undefined }}
                      >
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: meta.color }} />
                        <span className="text-[11.5px] font-semibold text-[#141824]">{meta.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="text-[11px] text-[#5e677c] bg-white/75 rounded-xl px-2.5 py-2 leading-relaxed">
                  {mode === "user"
                    ? USER_BUSY_LEVEL_DESC[((editingItem.busyLevel ?? 0) as 0 | 1 | 2 | 3)]
                    : BUSY_LEVEL_META[((editingItem.busyLevel ?? 0) as 0 | 1 | 2 | 3)].desc}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  onDeleteItem(editingItem.id);
                  setEditingItem(null);
                }}
                className="py-2.5 rounded-full bg-[#ff2d55]/10 text-[#ff2d55] text-[13px] font-semibold"
              >
                删除
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveItem(editingItem);
                  setEditingItem(null);
                }}
                className="col-span-2 py-2.5 rounded-full bg-[#007aff] text-white text-[13.5px] font-semibold shadow-sm"
              >
                保存修改
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
