"use client";

import { useMemo, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Droplet,
  Eye,
  Footprints,
  Moon,
  Pill,
  Plus,
  Target,
  Utensils,
} from "lucide-react";
import { Avatar } from "@/components/ui/primitives";
import { Toggle } from "@/components/ui/form";
import type { Character } from "@/lib/character-types";
import {
  getMenstrualSummary,
  loadMenstrualConfig,
  loadMenstrualRecords,
} from "@/lib/menstrual-storage";
import {
  formatDurationZh,
  nowHHMM,
  recordEyeCareRest,
  todayIsoDate,
  toggleEyeFeeling,
  toggleMedicationTaken,
  updateHealthConfig,
} from "@/lib/life-hub/storage";
import { EYE_FEELING_OPTIONS, type HealthState, type MealSlot } from "@/lib/life-hub/types";

const MEAL_SLOTS: Array<{ key: MealSlot; label: string }> = [
  { key: "breakfast", label: "早餐" },
  { key: "lunch", label: "午餐" },
  { key: "dinner", label: "晚餐" },
  { key: "snack", label: "加餐" },
];

const WEEKDAYS_SHORT = ["日", "一", "二", "三", "四", "五", "六"];

export function HealthTodayTab({
  health,
  buddy,
  onOpenQuickAdd,
}: {
  health: HealthState;
  buddy: Character | null;
  onOpenQuickAdd: (kind: "meal" | "med" | "sleep" | "symptom" | "mood", mealSlot?: MealSlot) => void;
}) {
  const today = todayIsoDate();
  const currentTime = nowHHMM();
  const [overviewMonthOffset, setOverviewMonthOffset] = useState(0);
  const [restingSeconds, setRestingSeconds] = useState<number | null>(null);

  // Menstrual ring data from existing menstrual-storage
  const menstrualInfo = useMemo(() => {
    const cfg = loadMenstrualConfig();
    const records = loadMenstrualRecords();
    const summary = getMenstrualSummary(records, cfg, today);
    const cycleLen = cfg.cycleLength || 28;
    const nextDate = summary.nextPredicted || "";
    let daysUntil = Math.max(0, cycleLen - 15);
    if (nextDate) {
      const diffMs = new Date(`${nextDate}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime();
      if (Number.isFinite(diffMs)) daysUntil = Math.max(0, Math.round(diffMs / 86_400_000));
    }
    const nextShort = nextDate ? `${Number(nextDate.slice(5, 7))}/${Number(nextDate.slice(8, 10))}` : "--";
    const activePeriodDays = cfg.periodLength || 5;
    return {
      cycleLen,
      daysUntil,
      nextShort,
      inPeriod: summary.isPeriodActive,
      activePeriodDays,
    };
  }, [today]);

  // Today's meals
  const todayMeals = useMemo(() => health.meals.filter(m => m.date === today), [health.meals, today]);
  const todayKcal = useMemo(() => todayMeals.reduce((sum, m) => sum + m.kcal, 0), [todayMeals]);
  const kcalPct = Math.min(100, Math.round((todayKcal / Math.max(1, health.goals.caloriesKcal)) * 100));

  // Today's medications
  const todayMedSlots = useMemo(() => {
    const rows: Array<{
      medId: string;
      medName: string;
      dosage?: string;
      timeSlot: string;
      taken: boolean;
      overdue: boolean;
    }> = [];
    for (const med of health.medications) {
      if (!med.enabled) continue;
      for (const slot of med.times) {
        const log = health.medicationLogs.find(
          l => l.date === today && l.medId === med.id && l.timeSlot === slot,
        );
        const taken = Boolean(log?.taken);
        rows.push({
          medId: med.id,
          medName: med.name,
          dosage: med.dosage,
          timeSlot: slot,
          taken,
          overdue: !taken && slot < currentTime,
        });
      }
    }
    return rows.sort((a, b) => a.timeSlot.localeCompare(b.timeSlot));
  }, [health.medications, health.medicationLogs, today, currentTime]);

  // Eye care 7-day bars
  const eyeCare7Days = useMemo(() => {
    const base = new Date();
    const out: Array<{ date: string; weekday: string; minutes: number }> = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      const iso = todayIsoDate(d);
      const found = health.eyeCareDays.find(e => e.date === iso);
      out.push({ date: iso, weekday: WEEKDAYS_SHORT[d.getDay()], minutes: found?.minutes || 0 });
    }
    return out;
  }, [health.eyeCareDays]);
  const todayEye = health.eyeCareDays.find(e => e.date === today);

  // Overview month stats
  const overviewMonth = useMemo(() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + overviewMonthOffset);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const label = `${d.getFullYear()} · ${d.getMonth() + 1}月`;

    const monthSleep = health.sleepRecords.filter(r => r.date.startsWith(ym));
    const avgSleepH = monthSleep.length
      ? (monthSleep.reduce((s, r) => s + r.durationMinutes, 0) / monthSleep.length / 60).toFixed(1)
      : "--";

    const monthVitals = health.dailyVitals.filter(v => v.date.startsWith(ym));
    const stepsRows = monthVitals.filter(v => typeof v.steps === "number" && v.steps > 0);
    const avgSteps = stepsRows.length
      ? `${(stepsRows.reduce((s, v) => s + (v.steps || 0), 0) / stepsRows.length / 1000).toFixed(1)}k`
      : "--";
    const stressRows = monthVitals.filter(v => typeof v.stressLevel === "number");
    const avgStress = stressRows.length
      ? String(Math.round(stressRows.reduce((s, v) => s + (v.stressLevel || 0), 0) / stressRows.length))
      : "—";

    return { ym, label, avgSleepH, avgSteps, avgStress };
  }, [health.sleepRecords, health.dailyVitals, overviewMonthOffset]);

  const startEyeRest = () => {
    if (restingSeconds !== null) return;
    setRestingSeconds(20);
    const timer = setInterval(() => {
      setRestingSeconds(prev => {
        if (prev === null || prev <= 1) {
          clearInterval(timer);
          recordEyeCareRest(today);
          return null;
        }
        return prev - 1;
      });
    }, 1000);
  };

  // Segmented 28-dash ring SVG
  const segments = Math.min(35, Math.max(21, menstrualInfo.cycleLen));
  const currentDayIdx = Math.max(0, segments - Math.min(segments, menstrualInfo.daysUntil));

  return (
    <div className="space-y-4">
      <div className="sh-health-title px-1">今天</div>

      {/* 1. Liquid Glass Stage: 经期圆环 + 健康搭子 */}
      <div className="sh-glass-card sh-glass-stage p-5 flex flex-col items-center">
        <div className="relative w-48 h-48 flex items-center justify-center">
          <svg viewBox="0 0 220 220" className="w-full h-full">
            {Array.from({ length: segments }).map((_, i) => {
              const angle = (i / segments) * 360 - 90;
              const rad = (angle * Math.PI) / 180;
              const r = 88;
              const x = 110 + r * Math.cos(rad);
              const y = 110 + r * Math.sin(rad);
              const isPeriodArc = i < menstrualInfo.activePeriodDays;
              const isCurrent = i === currentDayIdx % segments;
              const fill = isPeriodArc
                ? "#ff2d55"
                : i < menstrualInfo.activePeriodDays + 4
                  ? "#ff9eb5"
                  : "rgba(116, 119, 132, 0.24)";
              return (
                <g key={i} transform={`translate(${x},${y}) rotate(${angle + 90})`}>
                  <rect x={-4.5} y={-3} width={9} height={6} rx={3} fill={fill} />
                  {isCurrent && (
                    <circle cx={0} cy={14} r={4.5} fill="#007aff" stroke="#fff" strokeWidth={2} />
                  )}
                </g>
              );
            })}
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-24 h-24 rounded-full bg-white/90 border-2 border-white shadow-md flex items-center justify-center overflow-hidden">
              {buddy ? (
                <Avatar src={buddy.avatar || undefined} name={buddy.name} size="lg" />
              ) : (
                <span className="text-[30px]">🫧</span>
              )}
            </div>
          </div>
        </div>

        <div className="mt-1 flex items-baseline gap-1.5 text-[#17171b]">
          <span className="text-[13px] text-[#626572]">
            {menstrualInfo.inPeriod ? "经期进行中" : "距下次"}
          </span>
          <span className="sh-num text-[34px] font-bold tracking-tight">
            {menstrualInfo.daysUntil}
          </span>
          <span className="text-[15px] font-semibold">天</span>
        </div>

        {/* Apple Glass status bubble */}
        <div className="sh-glass-pill mt-2.5 w-full px-4 py-3 text-center">
          <div className="text-[13px] font-semibold text-[#17171b]">
            {todayMeals.length === 0 && !health.sleepRecords.some(r => r.date === today)
              ? "今天还没记录，随手记一笔吧"
              : "今日状态已记录，继续保持好节奏"}
          </div>
          <div className="text-[11px] text-[#626572] mt-0.5">
            健康搭子 · {buddy?.name || "未选择（前往设置）"}
          </div>
        </div>

        <div className="mt-2.5 w-full grid grid-cols-2 gap-2.5">
          <div className="sh-glass-pill py-2 text-center text-[12px] font-medium text-[#626572]">
            平均周期 <span className="sh-num text-[#17171b] font-semibold">{menstrualInfo.cycleLen}</span> 天
          </div>
          <div className="sh-glass-pill py-2 text-center text-[12px] font-medium text-[#626572]">
            预测下次 <span className="sh-num text-[#ff2d55] font-semibold">{menstrualInfo.nextShort}</span>
          </div>
        </div>
      </div>

      {/* 2. 饮食记录 */}
      <div className="sh-glass-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[14px] font-semibold text-[#17171b]">
            <Utensils className="w-4 h-4 text-[#ff2d55]" />
            饮食记录
          </div>
          <button
            type="button"
            onClick={() => onOpenQuickAdd("meal", "lunch")}
            className="sh-num text-[13px] font-semibold text-[#17171b] inline-flex items-center gap-0.5"
          >
            <span>{todayKcal}</span>
            <span className="text-[#747784] font-normal">/ {health.goals.caloriesKcal} kcal</span>
            <ChevronRight className="w-3.5 h-3.5 text-[#747784]" />
          </button>
        </div>
        <div className="h-1.5 w-full rounded-full bg-[rgba(80,90,120,0.13)] overflow-hidden">
          <div
            className="h-full rounded-full transition-all"
            style={{ width: `${kcalPct}%`, background: "linear-gradient(90deg, #ff7598, #ff2d55)" }}
          />
        </div>
        <div className="grid grid-cols-4 gap-2">
          {MEAL_SLOTS.map(slot => {
            const slotKcal = todayMeals
              .filter(m => m.slot === slot.key)
              .reduce((sum, m) => sum + m.kcal, 0);
            return (
              <button
                key={slot.key}
                type="button"
                onClick={() => onOpenQuickAdd("meal", slot.key)}
                className={`rounded-2xl py-2.5 px-1 text-center transition active:scale-95 border ${
                  slotKcal > 0
                    ? "bg-[#ff2d55]/10 border-[#ff2d55]/25"
                    : "bg-white/60 border-white/80"
                }`}
              >
                <div className="text-[12.5px] font-semibold text-[#17171b]">{slot.label}</div>
                <div className={`sh-num text-[11px] mt-0.5 ${slotKcal > 0 ? "text-[#ff2d55] font-semibold" : "text-[#747784]"}`}>
                  {slotKcal > 0 ? `${slotKcal} kcal` : "未记"}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. 用药 */}
      <div className="space-y-2">
        <div className="text-[13px] font-semibold text-[#626572] px-1">用药</div>
        <div className="sh-glass-card p-3.5 space-y-2.5">
          {todayMedSlots.length === 0 ? (
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#007aff]/10 text-[#007aff] flex items-center justify-center shrink-0">
                <Pill className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-[#17171b]">设置你的药物</div>
                <div className="text-[11.5px] text-[#747784]">记下要吃的药和时间，到点提醒你，吃了点一下就好</div>
              </div>
              <button
                type="button"
                onClick={() => onOpenQuickAdd("med")}
                className="w-8 h-8 rounded-full bg-[#007aff] text-white flex items-center justify-center shrink-0 shadow-sm"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[#626572]">今日服药打卡</span>
                <button
                  type="button"
                  onClick={() => onOpenQuickAdd("med")}
                  className="w-6 h-6 rounded-full bg-[#007aff] text-white flex items-center justify-center"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-1.5">
                {todayMedSlots.map(slot => (
                  <button
                    key={`${slot.medId}_${slot.timeSlot}`}
                    type="button"
                    onClick={() => toggleMedicationTaken(slot.medId, slot.timeSlot, today, "user")}
                    className={`w-full rounded-2xl px-3 py-2 flex items-center gap-2.5 text-left border ${
                      slot.taken
                        ? "bg-[#34c759]/12 border-[#34c759]/30"
                        : slot.overdue
                          ? "bg-[#ff2d55]/10 border-[#ff2d55]/30"
                          : "bg-white/60 border-white/80"
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                        slot.taken ? "bg-[#34c759] border-[#34c759] text-white" : "border-neutral-300 bg-white"
                      }`}
                    >
                      {slot.taken && <Check className="w-3 h-3" />}
                    </span>
                    <span className="sh-num text-[12px] font-semibold text-[#626572]">{slot.timeSlot}</span>
                    <span className={`text-[13px] font-semibold flex-1 truncate ${slot.taken ? "line-through text-[#747784]" : "text-[#17171b]"}`}>
                      {slot.medName} {slot.dosage || ""}
                    </span>
                    {slot.overdue && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#ff2d55]/15 text-[#ff2d55]">
                        待服
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* 4. 护眼 */}
      <div className="sh-glass-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[14px] font-semibold text-[#17171b]">
            <Eye className="w-4 h-4 text-[#007aff]" />
            护眼
          </div>
          <button
            type="button"
            onClick={startEyeRest}
            className="px-3 py-1 rounded-full text-[11.5px] font-semibold bg-[#007aff]/11 text-[#007aff]"
          >
            {restingSeconds !== null ? `闭眼休息 ${restingSeconds}s` : "现在休息一下"}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <div className="sh-num text-[16px] font-bold text-[#17171b]">
              {formatDurationZh(todayEye?.minutes || 0)}
            </div>
            <div className="text-[11px] text-[#747784]">今天用眼</div>
          </div>
          <div>
            <div className="sh-num text-[16px] font-bold text-[#17171b]">
              {formatDurationZh(todayEye?.maxContinuousMinutes || 0)}
            </div>
            <div className="text-[11px] text-[#747784]">最长连续</div>
          </div>
          <div>
            <div className="sh-num text-[16px] font-bold text-[#17171b]">{todayEye?.restCount || 0}</div>
            <div className="text-[11px] text-[#747784]">休息次数</div>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-2 items-end h-20 pt-2">
          {eyeCare7Days.map(day => {
            const pct = Math.min(100, Math.max(12, Math.round((day.minutes / 180) * 100)));
            return (
              <div key={day.date} className="flex flex-col items-center gap-1 h-full justify-end">
                <div className="w-3.5 h-14 rounded-full bg-[#007aff]/12 overflow-hidden flex items-end">
                  <div
                    className="w-full rounded-full transition-all"
                    style={{
                      height: `${day.minutes > 0 ? pct : 10}%`,
                      background: "linear-gradient(180deg, #64b5ff, #007aff)",
                    }}
                  />
                </div>
                <span className="text-[10.5px] text-[#747784]">{day.weekday}</span>
              </div>
            );
          })}
        </div>

        <div>
          <div className="text-[12px] font-semibold text-[#626572] mb-1.5">今天眼睛感觉</div>
          <div className="flex flex-wrap gap-1.5">
            {EYE_FEELING_OPTIONS.map(feel => {
              const active = todayEye?.feelings.includes(feel);
              return (
                <button
                  key={feel}
                  type="button"
                  onClick={() => toggleEyeFeeling(feel, today)}
                  className={`px-3 py-1 rounded-full text-[11.5px] font-medium border transition ${
                    active
                      ? "bg-[#007aff]/12 text-[#007aff] border-[#007aff]"
                      : "bg-white/65 text-[#626572] border-white/90"
                  }`}
                >
                  {feel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2 border-t border-[rgba(80,90,120,0.12)] flex items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-semibold text-[#17171b]">护眼提醒</div>
            <div className="text-[11px] text-[#747784]">连续看屏幕过久时温柔提醒你歇一会儿</div>
          </div>
          <Toggle
            checked={health.config.eyeCareReminder}
            onChange={v => updateHealthConfig({ eyeCareReminder: v })}
          />
        </div>
      </div>

      {/* 5. 本月概览 */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <span className="text-[14px] font-semibold text-[#17171b]">本月概览</span>
          <div className="sh-glass-pill inline-flex items-center gap-1.5 px-3 py-1 text-[12px] font-semibold text-[#007aff]">
            <button type="button" onClick={() => setOverviewMonthOffset(v => v - 1)}>
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span>{overviewMonth.label}</span>
            <button type="button" onClick={() => setOverviewMonthOffset(v => Math.min(0, v + 1))}>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="sh-glass-card p-3.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#ff2d55]">
              <Droplet className="w-3.5 h-3.5" />
              经期天数
            </div>
            <div className="text-[11px] text-[#747784] mt-1">距下次约 {menstrualInfo.daysUntil} 天</div>
            <div className="sh-num text-[24px] font-bold text-[#17171b] mt-0.5">
              {menstrualInfo.activePeriodDays}<span className="text-[12px] font-normal ml-0.5">天</span>
            </div>
          </div>

          <div className="sh-glass-card p-3.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#5856d6]">
              <Moon className="w-3.5 h-3.5" />
              日均睡眠
            </div>
            <div className="sh-num text-[24px] font-bold text-[#17171b] mt-2">
              {overviewMonth.avgSleepH}<span className="text-[12px] font-normal ml-0.5">h</span>
            </div>
            <div className="text-[11px] text-[#747784] mt-1">目标 {health.goals.sleepHours}h</div>
          </div>

          <div className="sh-glass-card p-3.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#d97700]">
              <Footprints className="w-3.5 h-3.5" />
              日均步数
            </div>
            <div className="sh-num text-[24px] font-bold text-[#17171b] mt-2">{overviewMonth.avgSteps}</div>
            <div className="text-[11px] text-[#747784] mt-1">散步吹吹晚风</div>
          </div>

          <div className="sh-glass-card p-3.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#16883e]">
              <Target className="w-3.5 h-3.5" />
              日均压力
            </div>
            <div className="sh-num text-[24px] font-bold text-[#17171b] mt-2">{overviewMonth.avgStress}</div>
            <div className="text-[11px] text-[#747784] mt-1">深呼吸，放轻松</div>
          </div>
        </div>
      </div>
    </div>
  );
}
