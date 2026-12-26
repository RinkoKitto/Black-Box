"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarAccess } from "@/features/calendar/calendar-access";
import { CalendarDays, ChevronLeft, User } from "lucide-react";
import type { CalendarScheduleItem } from "@/lib/calendar-types";
import {
  deleteCalendarScheduleItem,
  loadOwnerCalendarPlans,
  upsertCalendarScheduleItem,
} from "@/lib/calendar-storage";
import {
  generateDayCalendarSchedule,
  generateWeeklyCalendarSchedule,
} from "@/lib/calendar-engine";
import { getWeekStartIso, getWeekdayLabel, parseIsoDate, formatIsoDate } from "@/lib/calendar-utils";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { LIFE_HUB_UPDATED_EVENT, loadTodos, todayIsoDate } from "@/lib/life-hub/storage";
import type { TodoItem } from "@/lib/life-hub/types";
import { CalendarMonthIos } from "./calendar-month-ios";
import { CalendarTimelineIos } from "./calendar-timeline-ios";
import { CalendarGenSheet } from "./calendar-gen-sheet";
import "./ios-calendar.css";

type CalendarTab = "month" | "user" | "character";

function buildItemsMap(ownerType: "user" | "character", ownerId: string): Map<string, CalendarScheduleItem[]> {
  const map = new Map<string, CalendarScheduleItem[]>();
  if (!ownerId) return map;
  const plans = loadOwnerCalendarPlans(ownerType, ownerId);
  for (const plan of plans) {
    for (const item of plan.items) {
      const list = map.get(item.date) || [];
      list.push(item);
      map.set(item.date, list);
    }
  }
  return map;
}

export function PhoneCalendarIos({
  onClose,
  onNotice,
}: {
  onClose: () => void;
  onNotice?: (text: string) => void;
}) {
  const [tab, setTab] = useState<CalendarTab>("month");
  const [selectedDate, setSelectedDate] = useState(() => todayIsoDate());
  const [characters, setCharacters] = useState<Character[]>([]);
  const [selectedCharId, setSelectedCharId] = useState<string>("");
  const [todos, setTodos] = useState<TodoItem[]>(() => loadTodos());
  const [refreshTick, setRefreshTick] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [showGenSheet, setShowGenSheet] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; edge: "left" | "right" } | null>(null);

  const userIdentity = useMemo(
    () => resolveUserIdentity(undefined, "calendar") ?? resolveUserIdentity() ?? null,
    [],
  );

  useEffect(() => {
    const chars = loadCharacters();
    setCharacters(chars);
    if (chars.length > 0) setSelectedCharId(prev => prev || chars[0].id);

    const onUpdate = () => {
      setTodos(loadTodos());
      setRefreshTick(t => t + 1);
    };
    window.addEventListener(LIFE_HUB_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(LIFE_HUB_UPDATED_EVENT, onUpdate);
  }, []);

  const selectedChar = useMemo(
    () => characters.find(c => c.id === selectedCharId) || characters[0] || null,
    [characters, selectedCharId],
  );

  const userItemsByDate = useMemo(
    () => buildItemsMap("user", "self"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refreshTick],
  );

  const charItemsByDate = useMemo(
    () => buildItemsMap("character", selectedChar?.id || ""),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedChar?.id, refreshTick],
  );

  const shiftDate = (deltaDays: number) => {
    const d = parseIsoDate(selectedDate);
    d.setDate(d.getDate() + deltaDays);
    setSelectedDate(formatIsoDate(d));
  };

  const handleSaveItem = (ownerType: "user" | "character", ownerId: string, item: CalendarScheduleItem) => {
    const weekStart = getWeekStartIso(parseIsoDate(item.date));
    upsertCalendarScheduleItem(ownerType, ownerId, weekStart, {
      ...item,
      weekday: getWeekdayLabel(item.date),
      updatedAt: new Date().toISOString(),
    });
    setRefreshTick(t => t + 1);
  };

  const handleDeleteItem = (ownerType: "user" | "character", ownerId: string, itemId: string) => {
    const weekStart = getWeekStartIso(parseIsoDate(selectedDate));
    deleteCalendarScheduleItem(ownerType, ownerId, weekStart, itemId);
    setRefreshTick(t => t + 1);
  };

  const handleAddQuickItem = (ownerType: "user" | "character", ownerId: string, date: string) => {
    const now = new Date().toISOString();
    const item: CalendarScheduleItem = {
      id: `cal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date,
      weekday: getWeekdayLabel(date),
      startTime: "10:00",
      endTime: "11:00",
      location: "",
      title: ownerType === "user" ? "新的安排" : "日常活动",
      colorKey: "blue",
      source: "manual",
      busyLevel: 0,
      createdAt: now,
      updatedAt: now,
    };
    handleSaveItem(ownerType, ownerId, item);
    onNotice?.("已添加一条新日程，点卡片可修改时间与忙碌等级");
  };

  const handleStartGenerate = async (duration: "day" | "week", extraPrompt: string) => {
    if (!selectedChar || generating) return;
    setGenerating(true);
    const weekStart = getWeekStartIso(parseIsoDate(selectedDate));
    try {
      const result = duration === "day"
        ? await generateDayCalendarSchedule("character", selectedChar.id, weekStart, selectedDate, extraPrompt || undefined)
        : await generateWeeklyCalendarSchedule("character", selectedChar.id, weekStart, extraPrompt ? { feedback: extraPrompt } : undefined);
      if (!result.success) {
        onNotice?.(result.error || "生成失败，请检查 API 配置");
      } else {
        onNotice?.(duration === "day" ? `已生成 ${selectedChar.name} 的当日轨迹` : `已生成 ${selectedChar.name} 本周行程`);
      }
      setRefreshTick(t => t + 1);
    } finally {
      setGenerating(false);
    }
  };

  // Edge swipe-back gesture
  const onEdgeStart = (clientX: number, clientY: number) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const relX = clientX - rect.left;
    if (relX <= 28) swipeStartRef.current = { x: clientX, y: clientY, edge: "left" };
    else if (rect.width - relX <= 28) swipeStartRef.current = { x: clientX, y: clientY, edge: "right" };
    else swipeStartRef.current = null;
  };

  const onEdgeEnd = (clientX: number, clientY: number) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;
    const dx = clientX - start.x;
    const dy = Math.abs(clientY - start.y);
    if (Math.abs(dx) < 60 || Math.abs(dx) < dy * 1.4) return;
    if ((start.edge === "left" && dx > 60) || (start.edge === "right" && dx < -60)) {
      if (showGenSheet) setShowGenSheet(false);
      else if (tab !== "month") setTab("month");
      else onClose();
    }
  };

  return (
    <div
      ref={rootRef}
      onTouchStart={e => { const t = e.touches[0]; if (t) onEdgeStart(t.clientX, t.clientY); }}
      onTouchEnd={e => { const t = e.changedTouches[0]; if (t) onEdgeEnd(t.clientX, t.clientY); }}
      onPointerDown={e => { if (e.pointerType === "mouse") onEdgeStart(e.clientX, e.clientY); }}
      onPointerUp={e => { if (e.pointerType === "mouse") onEdgeEnd(e.clientX, e.clientY); }}
      className="sh-cal-root relative flex flex-col w-full h-full overflow-hidden"
    >
      {/* Safe-area spacer + crisp back button */}
      <div className="page-header-safe-area shrink-0" />
      <div className="relative z-20 shrink-0 px-4 pt-1 pb-1 flex items-center justify-between">
        <button
          type="button"
          onClick={() => (tab === "month" ? onClose() : setTab("month"))}
          className="sh-cal-pill w-9 h-9 flex items-center justify-center text-[#007aff] active:scale-95 transition"
          aria-label="返回"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <CalendarAccess />
      </div>

      {/* Main Scroll Area */}
      <div
        className="flex-1 overflow-y-auto pt-1"
        style={{ paddingBottom: "calc(96px + env(safe-area-inset-bottom, 0px))" }}
      >
        {tab === "month" && (
          <CalendarMonthIos
            selectedChar={selectedChar}
            characters={characters}
            onSelectChar={setSelectedCharId}
            userItemsByDate={userItemsByDate}
            charItemsByDate={charItemsByDate}
            todos={todos}
            onJumpToDate={(date, target) => {
              setSelectedDate(date);
              setTab(target);
            }}
            onQuickAddSchedule={date => {
              setSelectedDate(date);
              handleAddQuickItem("user", "self", date);
              setTab("user");
            }}
          />
        )}

        {tab === "user" && (
          <CalendarTimelineIos
            mode="user"
            ownerId="self"
            ownerName={userIdentity?.name?.trim() || "我"}
            ownerAvatar={userIdentity?.avatarUrl || null}
            selectedDate={selectedDate}
            weekdayLabel={getWeekdayLabel(selectedDate)}
            items={userItemsByDate.get(selectedDate) || []}
            todos={todos}
            generating={false}
            onChangeDate={shiftDate}
            onOpenGenSheet={() => {}}
            onSaveItem={item => handleSaveItem("user", "self", item)}
            onDeleteItem={id => handleDeleteItem("user", "self", id)}
            onAddNewItem={() => handleAddQuickItem("user", "self", selectedDate)}
          />
        )}

        {tab === "character" && (
          <CalendarTimelineIos
            mode="character"
            ownerId={selectedChar?.id || ""}
            ownerName={selectedChar?.name || "角色"}
            ownerAvatar={selectedChar?.avatar || null}
            selectedDate={selectedDate}
            weekdayLabel={getWeekdayLabel(selectedDate)}
            items={charItemsByDate.get(selectedDate) || []}
            todos={todos}
            generating={generating}
            onChangeDate={shiftDate}
            onOpenGenSheet={() => setShowGenSheet(true)}
            onSaveItem={item => selectedChar && handleSaveItem("character", selectedChar.id, item)}
            onDeleteItem={id => selectedChar && handleDeleteItem("character", selectedChar.id, id)}
            onAddNewItem={() => selectedChar && handleAddQuickItem("character", selectedChar.id, selectedDate)}
          />
        )}
      </div>

      {/* Bottom Floating Nav — Exact P1 Layout: Left「月历」pill + Right 2-icon pill (我的日程 | TA 的日程) */}
      <div
        className="shrink-0 absolute left-4 right-4 bottom-3 flex items-center justify-between pointer-events-none"
        style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <button
          type="button"
          onClick={() => setTab("month")}
          className={`sh-cal-pill pointer-events-auto px-5 py-2.5 text-[13.5px] font-semibold transition active:scale-95 ${
            tab === "month" ? "text-[#007aff] ring-1 ring-[#007aff]/30" : "text-[#3a4256]"
          }`}
        >
          月历
        </button>

        <div className="sh-cal-pill pointer-events-auto px-1.5 py-1.5 flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab("user")}
            title="我的日程"
            aria-label="我的日程"
            className={`w-11 h-9 rounded-full flex items-center justify-center transition ${
              tab === "user" ? "bg-[#007aff]/12 text-[#007aff]" : "text-[#3a4256]"
            }`}
          >
            <User className="w-[19px] h-[19px]" />
          </button>
          <button
            type="button"
            onClick={() => setTab("character")}
            title={`${selectedChar?.name || "TA"} 的日程`}
            aria-label="TA 的日程"
            className={`w-11 h-9 rounded-full flex items-center justify-center transition ${
              tab === "character" ? "bg-[#007aff]/12 text-[#007aff]" : "text-[#3a4256]"
            }`}
          >
            <CalendarDays className="w-[19px] h-[19px]" />
          </button>
        </div>
      </div>

      {showGenSheet && selectedChar && (
        <CalendarGenSheet
          characterId={selectedChar.id}
          characterName={selectedChar.name}
          generating={generating}
          onClose={() => setShowGenSheet(false)}
          onStartGenerate={handleStartGenerate}
        />
      )}
    </div>
  );
}
