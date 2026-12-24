"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, Home, Plus, Settings, Target } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import {
  LIFE_HUB_UPDATED_EVENT,
  loadHealthState,
  loadMoodEntries,
  recordEyeCareMinute,
  todayIsoDate,
} from "@/lib/life-hub/storage";
import type { HealthState, MealSlot, MoodEntry } from "@/lib/life-hub/types";
import { HealthTodayTab } from "./health/health-today-tab";
import { HealthCalendarTab } from "./health/health-calendar-tab";
import { HealthGoalsTab } from "./health/health-goals-tab";
import { HealthSettingsTab } from "./health/health-settings-tab";
import { AppStyleInjector } from "@/components/ui/app-style-drawer";
import { HealthQuickAddSheet, type QuickAddKind } from "./health/health-quick-add-sheet";
import "./health/apple-health-glass.css";

type BottomTab = "today" | "calendar" | "goals" | "settings";

export function PhoneHealthApp({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<BottomTab>("today");
  const [health, setHealth] = useState<HealthState>(() => loadHealthState());
  const [moods, setMoods] = useState<MoodEntry[]>(() => loadMoodEntries());
  const [characters, setCharacters] = useState<Character[]>([]);

  const [quickAdd, setQuickAdd] = useState<{
    kind: QuickAddKind;
    mealSlot?: MealSlot;
    date?: string;
  } | null>(null);

  useEffect(() => {
    setCharacters(loadCharacters());
    const reload = () => {
      setHealth(loadHealthState());
      setMoods(loadMoodEntries());
    };
    window.addEventListener(LIFE_HUB_UPDATED_EVENT, reload);

    const eyeTimer = setInterval(() => {
      if (document.visibilityState === "visible") {
        recordEyeCareMinute(1);
      }
    }, 60_000);

    return () => {
      window.removeEventListener(LIFE_HUB_UPDATED_EVENT, reload);
      clearInterval(eyeTimer);
    };
  }, []);

  const buddy = useMemo(() => {
    if (characters.length === 0) return null;
    return characters.find(c => c.id === health.config.buddyCharacterId) || characters[0];
  }, [characters, health.config.buddyCharacterId]);

  const swipeStartRef = useRef<{ x: number; y: number; edge: "left" | "right" } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const handleEdgeStart = (clientX: number, clientY: number) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const relX = clientX - rect.left;
    if (relX <= 30) {
      swipeStartRef.current = { x: clientX, y: clientY, edge: "left" };
    } else if (rect.width - relX <= 30) {
      swipeStartRef.current = { x: clientX, y: clientY, edge: "right" };
    } else {
      swipeStartRef.current = null;
    }
  };

  const handleEdgeEnd = (clientX: number, clientY: number) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;
    const dx = clientX - start.x;
    const dy = Math.abs(clientY - start.y);
    if (Math.abs(dx) < 60 || Math.abs(dx) < dy * 1.4) return;
    if ((start.edge === "left" && dx > 60) || (start.edge === "right" && dx < -60)) {
      if (quickAdd) setQuickAdd(null);
      else if (tab !== "today") setTab("today");
      else onClose();
    }
  };

  return (
    <div
      ref={rootRef}
      onTouchStart={e => {
        const t = e.touches[0];
        if (t) handleEdgeStart(t.clientX, t.clientY);
      }}
      onTouchEnd={e => {
        const t = e.changedTouches[0];
        if (t) handleEdgeEnd(t.clientX, t.clientY);
      }}
      onPointerDown={e => {
        if (e.pointerType === "mouse") handleEdgeStart(e.clientX, e.clientY);
      }}
      onPointerUp={e => {
        if (e.pointerType === "mouse") handleEdgeEnd(e.clientX, e.clientY);
      }}
      data-app-style="health"
      className="sh-health-root relative flex flex-col w-full h-full overflow-hidden"
    >
      <AppStyleInjector appId="health" />
      {/* Safe-area spacer so phone status bar never blocks clicks on the back button */}
      <div className="page-header-safe-area shrink-0" />
      <div className="relative z-20 shrink-0 px-4 pt-1.5 pb-1 flex items-center justify-between">
        <button
          type="button"
          onClick={onClose}
          className="sh-glass-back w-9 h-9 flex items-center justify-center active:scale-95 transition cursor-pointer"
          aria-label="返回桌面"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
      </div>

      {/* Scrollable Content */}
      <div
        className="flex-1 overflow-y-auto px-4 pt-1"
        style={{ paddingBottom: "calc(100px + env(safe-area-inset-bottom, 0px))" }}
      >
        {tab === "today" && (
          <HealthTodayTab
            health={health}
            buddy={buddy}
            onOpenQuickAdd={(kind, mealSlot) =>
              setQuickAdd({ kind, mealSlot, date: todayIsoDate() })
            }
          />
        )}
        {tab === "calendar" && (
          <HealthCalendarTab
            health={health}
            moods={moods}
            characters={characters}
            buddy={buddy}
            onOpenQuickAdd={(kind, date) => setQuickAdd({ kind, date: date || todayIsoDate() })}
          />
        )}
        {tab === "goals" && <HealthGoalsTab health={health} />}
        {tab === "settings" && <HealthSettingsTab health={health} characters={characters} />}
      </div>

      {/* Apple Health Liquid Glass Floating Bottom Nav */}
      <div
        className="sh-glass-nav shrink-0 absolute left-3 right-3 bottom-3 px-2 py-1.5 flex items-center justify-around"
        style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <NavButton
          active={tab === "today"}
          icon={<Home className="w-[18px] h-[18px]" />}
          label="今天"
          onClick={() => setTab("today")}
        />
        <NavButton
          active={tab === "calendar"}
          icon={<CalendarDays className="w-[18px] h-[18px]" />}
          label="日历"
          onClick={() => setTab("calendar")}
        />

        {/* Glossy Blue Apple Liquid Glass '+' FAB */}
        <button
          type="button"
          onClick={() => setQuickAdd({ kind: "sleep", date: todayIsoDate() })}
          className="sh-glass-fab w-12 h-12 -my-3 flex items-center justify-center active:scale-95 transition"
          aria-label="快速记录健康"
        >
          <Plus className="w-6 h-6 stroke-[2.4]" />
        </button>

        <NavButton
          active={tab === "goals"}
          icon={<Target className="w-[18px] h-[18px]" />}
          label="目标"
          onClick={() => setTab("goals")}
        />
        <NavButton
          active={tab === "settings"}
          icon={<Settings className="w-[18px] h-[18px]" />}
          label="设置"
          onClick={() => setTab("settings")}
        />
      </div>

      {quickAdd && (
        <HealthQuickAddSheet
          initialKind={quickAdd.kind}
          initialMealSlot={quickAdd.mealSlot}
          date={quickAdd.date}
          onClose={() => setQuickAdd(null)}
        />
      )}
    </div>
  );
}

function NavButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-center gap-0.5 px-3.5 py-1.5 rounded-3xl transition ${
        active ? "bg-[#007aff]/[0.11] text-[#007aff]" : "text-[#626572]"
      }`}
    >
      {icon}
      <span className="text-[10px] font-semibold">{label}</span>
    </button>
  );
}
