"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Footprints, Moon, Scale } from "lucide-react";
import type { Character } from "@/lib/character-types";
import { buildMenstrualDayMap, loadMenstrualConfig, loadMenstrualRecords } from "@/lib/menstrual-storage";
import { formatDurationZh, todayIsoDate, updateHealthConfig } from "@/lib/life-hub/storage";
import { MOOD_OPTIONS, type HealthState, type MoodEntry } from "@/lib/life-hub/types";

const WEEK_HEAD = ["日", "一", "二", "三", "四", "五", "六"];

export function HealthCalendarTab({
  health,
  moods,
  characters,
  buddy,
  onOpenQuickAdd,
}: {
  health: HealthState;
  moods: MoodEntry[];
  characters: Character[];
  buddy: Character | null;
  onOpenQuickAdd: (kind: "weight" | "sleep" | "mood" | "symptom", date?: string) => void;
}) {
  const today = todayIsoDate();
  const [monthOffset, setMonthOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState(today);

  const monthMeta = useMemo(() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + monthOffset);
    const year = d.getFullYear();
    const month = d.getMonth(); // 0-indexed
    const ym = `${year}-${String(month + 1).padStart(2, "0")}`;
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const dates: Array<string | null> = [];
    for (let i = 0; i < firstWeekday; i += 1) dates.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      dates.push(`${ym}-${String(day).padStart(2, "0")}`);
    }
    return { year, month: month + 1, ym, daysInMonth, dates, label: `${year} · ${month + 1}月` };
  }, [monthOffset]);

  const menstrualMap = useMemo(() => {
    const cfg = loadMenstrualConfig();
    const recs = loadMenstrualRecords();
    const start = `${monthMeta.ym}-01`;
    const end = `${monthMeta.ym}-${String(monthMeta.daysInMonth).padStart(2, "0")}`;
    return buildMenstrualDayMap(start, end, recs, cfg);
  }, [monthMeta]);

  const sleepByDate = useMemo(() => new Map(health.sleepRecords.map(r => [r.date, r])), [health.sleepRecords]);
  const vitalsByDate = useMemo(() => new Map(health.dailyVitals.map(v => [v.date, v])), [health.dailyVitals]);
  const moodDates = useMemo(() => new Set(moods.map(m => m.date)), [moods]);

  // Selected day details
  const selectedVitals = vitalsByDate.get(selectedDate);
  const selectedSleep = sleepByDate.get(selectedDate);
  const selectedKcal = useMemo(
    () => health.meals.filter(m => m.date === selectedDate).reduce((s, m) => s + m.kcal, 0),
    [health.meals, selectedDate],
  );

  // Month steps stats
  const stepBars = useMemo(() => {
    const arr: number[] = [];
    let sum = 0;
    let count = 0;
    let reached = 0;
    for (let day = 1; day <= monthMeta.daysInMonth; day += 1) {
      const iso = `${monthMeta.ym}-${String(day).padStart(2, "0")}`;
      const st = vitalsByDate.get(iso)?.steps || 0;
      arr.push(st);
      if (st > 0) {
        sum += st;
        count += 1;
        if (st >= health.goals.steps) reached += 1;
      }
    }
    const maxVal = Math.max(health.goals.steps * 1.2, ...arr, 1000);
    return {
      bars: arr,
      maxVal,
      avgText: count > 0 ? `${(sum / count / 1000).toFixed(1)}k` : "0",
      reached,
    };
  }, [monthMeta, vitalsByDate, health.goals.steps]);

  // Month sleep stats
  const sleepBars = useMemo(() => {
    const arr: number[] = [];
    let sumMin = 0;
    let count = 0;
    let reached = 0;
    for (let day = 1; day <= monthMeta.daysInMonth; day += 1) {
      const iso = `${monthMeta.ym}-${String(day).padStart(2, "0")}`;
      const mins = sleepByDate.get(iso)?.durationMinutes || 0;
      arr.push(mins);
      if (mins > 0) {
        sumMin += mins;
        count += 1;
        if (mins >= health.goals.sleepHours * 60) reached += 1;
      }
    }
    const maxMin = Math.max(health.goals.sleepHours * 60 * 1.25, ...arr, 480);
    return {
      bars: arr,
      maxMin,
      avgText: count > 0 ? `${(sumMin / count / 60).toFixed(1)}h` : "--",
      reached,
    };
  }, [monthMeta, sleepByDate, health.goals.sleepHours]);

  // Weight stats
  const weightStats = useMemo(() => {
    const sorted = [...health.weightRecords].sort((a, b) => a.date.localeCompare(b.date));
    const latest = sorted[sorted.length - 1] || null;
    const first = sorted[0] || null;
    const heightM = (health.goals.heightCm || 165) / 100;
    const bmi = latest ? (latest.weightKg / (heightM * heightM)).toFixed(1) : null;
    const bmiLabel = bmi
      ? Number(bmi) < 18.5
        ? "偏轻"
        : Number(bmi) < 24
          ? "标准"
          : "偏重"
      : "";
    const totalDiff = latest && first && sorted.length > 1 ? +(latest.weightKg - first.weightKg).toFixed(1) : 0;
    const recent = sorted.slice(-10);
    return { latest, bmi, bmiLabel, totalDiff, recent };
  }, [health.weightRecords, health.goals.heightCm]);

  // Month symptoms count
  const monthSymptoms = useMemo(() => {
    const counts = new Map<string, number>();
    for (const log of health.symptomLogs) {
      if (!log.date.startsWith(monthMeta.ym)) continue;
      for (const s of log.symptoms) {
        counts.set(s, (counts.get(s) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [health.symptomLogs, monthMeta.ym]);

  // Month mood jar balls
  const monthMoods = useMemo(
    () => moods.filter(m => m.date.startsWith(monthMeta.ym)).slice(0, 36),
    [moods, monthMeta.ym],
  );

  const selectedShort = `${Number(selectedDate.slice(5, 7))}/${Number(selectedDate.slice(8, 10))}`;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-baseline gap-2">
          <span className="sh-health-title">日历</span>
          <span className="text-[12px] text-[#747784]">月度概览</span>
        </div>
        <div className="sh-glass-pill inline-flex items-center gap-2 px-3 py-1 text-[12.5px] font-semibold text-[#007aff]">
          <button type="button" onClick={() => setMonthOffset(v => v - 1)}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span>{monthMeta.label}</span>
          <button type="button" onClick={() => setMonthOffset(v => Math.min(0, v + 1))}>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Monthly Calendar Grid (ONLY Month View) */}
      <div className="sh-glass-card p-3.5 space-y-2.5">
        <div className="grid grid-cols-7 text-center text-[11px] font-medium text-[#747784]">
          {WEEK_HEAD.map(w => (
            <div key={w}>{w}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-1.5 text-center">
          {monthMeta.dates.map((iso, idx) => {
            if (!iso) return <div key={`empty_${idx}`} />;
            const dayNum = Number(iso.slice(8, 10));
            const isSelected = iso === selectedDate;
            const isToday = iso === today;
            const dayType = menstrualMap.get(iso)?.type;
            const isPeriod = dayType === "period" || dayType === "predicted_period";
            const hasSleep = sleepByDate.has(iso);
            const hasSteps = Boolean(vitalsByDate.get(iso)?.steps);
            const hasMood = moodDates.has(iso);

            return (
              <button
                key={iso}
                type="button"
                onClick={() => setSelectedDate(iso)}
                className={`py-1.5 rounded-[14px] flex flex-col items-center gap-1 transition ${
                  isSelected
                    ? "ring-1.5 ring-[#007aff] bg-[#007aff]/10"
                    : "hover:bg-white/50"
                }`}
              >
                <span
                  className={`sh-num w-6 h-6 rounded-full text-[12px] font-semibold flex items-center justify-center ${
                    isToday
                      ? "bg-[#007aff] text-white"
                      : "text-[#17171b]"
                  }`}
                >
                  {dayNum}
                </span>
                <div className="flex items-center justify-center gap-0.5 h-2">
                  {isPeriod && <span className="w-1.5 h-1.5 rounded-full bg-[#ff2d55]" />}
                  {hasSleep && <span className="w-1.5 h-1.5 rounded-full bg-[#5856d6]" />}
                  {hasSteps && <span className="w-1.5 h-1.5 rounded-full bg-[#ff9500]" />}
                  {hasMood && <span className="w-1.5 h-1.5 rounded-full bg-[#34c759]" />}
                </div>
              </button>
            );
          })}
        </div>

        {/* Legend */}
        <div className="flex items-center gap-3 pt-2 border-t border-[rgba(80,90,120,0.12)] text-[11px] text-[#626572]">
          <span className="inline-flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-[#ff2d55] inline-block" />经期</span>
          <span className="inline-flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-[#5856d6] inline-block" />睡眠</span>
          <span className="inline-flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-[#ff9500] inline-block" />步数</span>
          <span className="inline-flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-[#34c759] inline-block" />心情</span>
        </div>
      </div>

      {/* Selected Day Detail Card */}
      <div className="sh-glass-card p-4 space-y-2">
        <div className="sh-num text-[14px] font-bold text-[#17171b]">{selectedShort}</div>
        <div className="divide-y divide-[rgba(80,90,120,0.1)] text-[13px]">
          <div className="py-2 flex justify-between">
            <span className="text-[#17171b] font-medium">步数</span>
            <span className="sh-num text-[#626572]">{selectedVitals?.steps ? `${selectedVitals.steps} 步` : "还没记录"}</span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-[#17171b] font-medium">睡眠</span>
            <span className="sh-num text-[#626572]">
              {selectedSleep ? `${formatDurationZh(selectedSleep.durationMinutes)}（${selectedSleep.bedTime}-${selectedSleep.wakeTime}）` : "还没记录"}
            </span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-[#17171b] font-medium">喝水</span>
            <span className="sh-num text-[#626572]">{selectedVitals?.waterMl ? `${selectedVitals.waterMl} ml` : "还没记录"}</span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-[#17171b] font-medium">热量</span>
            <span className="sh-num text-[#626572]">{selectedKcal > 0 ? `${selectedKcal} kcal` : "还没记录"}</span>
          </div>
        </div>
      </div>

      {/* ── 统计区 ── */}
      <div className="text-[14px] font-semibold text-[#626572] px-1">统计</div>

      {/* 1. 步数柱状图 */}
      <div className="sh-glass-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#17171b]">
            <Footprints className="w-4 h-4 text-[#ff9500]" />
            步数
          </span>
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#ff9500]/12 text-[#d97700]">
            目标 {(health.goals.steps / 1000).toFixed(0)}k
          </span>
        </div>
        <div className="relative h-24 flex items-end gap-[3px] pt-2">
          <div
            className="absolute left-0 right-0 border-t border-dashed border-[#ff9500]/45 pointer-events-none"
            style={{ bottom: `${Math.min(92, (health.goals.steps / stepBars.maxVal) * 100)}%` }}
          />
          {stepBars.bars.map((val, i) => {
            const pct = val > 0 ? Math.max(8, Math.round((val / stepBars.maxVal) * 100)) : 4;
            const hit = val >= health.goals.steps;
            return (
              <div
                key={i}
                className="flex-1 rounded-t-sm transition-all"
                style={{
                  height: `${pct}%`,
                  background: hit
                    ? "linear-gradient(180deg, #ffc36a, #ff9500)"
                    : val > 0
                      ? "rgba(255, 149, 0, 0.28)"
                      : "rgba(80, 90, 120, 0.08)",
                }}
              />
            );
          })}
        </div>
        <div className="sh-num text-center text-[11.5px] text-[#747784]">
          日均 {stepBars.avgText} · 达标 {stepBars.reached} 天
        </div>
      </div>

      {/* 2. 体重卡片 */}
      <div className="sh-glass-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#17171b]">
            <Scale className="w-4 h-4 text-[#007aff]" />
            体重
          </span>
          <span className="sh-num text-[11px] text-[#747784]">{weightStats.latest?.date || "未记录"}</span>
        </div>

        <div className="flex items-end justify-between">
          <div className="sh-num text-[30px] font-bold text-[#17171b] leading-none">
            {weightStats.latest ? weightStats.latest.weightKg : "--"}
            <span className="text-[13px] font-normal text-[#626572] ml-1">kg</span>
          </div>
          <div className="text-right">
            {weightStats.bmi && (
              <span className="sh-num inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#34c759]/12 text-[#16883e]">
                BMI {weightStats.bmi} · {weightStats.bmiLabel}
              </span>
            )}
            {weightStats.latest?.bodyFatPct !== undefined && (
              <div className="sh-num text-[11px] text-[#747784] mt-0.5">体脂率 {weightStats.latest.bodyFatPct}%</div>
            )}
          </div>
        </div>

        {weightStats.recent.length >= 2 && (
          <svg viewBox="0 0 260 60" className="w-full h-14">
            {(() => {
              const vals = weightStats.recent.map(r => r.weightKg);
              const min = Math.min(...vals) - 0.5;
              const max = Math.max(...vals) + 0.5;
              const pts = vals.map((v, i) => {
                const x = (i / (vals.length - 1)) * 246 + 7;
                const y = 52 - ((v - min) / Math.max(0.1, max - min)) * 42;
                return `${x},${y}`;
              });
              return (
                <>
                  <polyline fill="none" stroke="#007aff" strokeWidth="2.2" points={pts.join(" ")} />
                  {pts.map((p, i) => {
                    const [cx, cy] = p.split(",");
                    return <circle key={i} cx={cx} cy={cy} r="3" fill="#fff" stroke="#007aff" strokeWidth="1.8" />;
                  })}
                </>
              );
            })()}
          </svg>
        )}

        <button
          type="button"
          onClick={() => onOpenQuickAdd("weight", selectedDate)}
          className="w-full py-2 rounded-full bg-[#007aff] text-white text-[13px] font-semibold shadow-sm"
        >
          记录体重
        </button>

        {characters.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-2 text-[12px]">
              <span className="text-[#626572] shrink-0">体重管家</span>
              <select
                value={health.config.buddyCharacterId || characters[0]?.id || ""}
                onChange={e => updateHealthConfig({ buddyCharacterId: e.target.value })}
                className="flex-1 rounded-xl border border-white/80 bg-white/70 px-2.5 py-1.5 text-[12.5px] text-[#17171b]"
              >
                {characters.map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="sh-glass-pill px-3 py-2.5 text-[12px] text-[#17171b] leading-relaxed">
              <div className="font-semibold text-[#007aff] mb-0.5">✨ {buddy?.name || "健康搭子"} 说</div>
              {weightStats.latest
                ? `体重小幅波动多半只是水分变化，别盯着那几两数字吓自己。今天记得喝够 ${health.goals.waterMl}ml 水，三餐按时吃。`
                : "还没记过体重呢，想记录的时候随时点上面按钮，我帮你盯着趋势。"}
            </div>
          </div>
        )}
      </div>

      {/* 3. 睡眠柱状图 */}
      <div className="sh-glass-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#17171b]">
            <Moon className="w-4 h-4 text-[#5856d6]" />
            睡眠
          </span>
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#5856d6]/12 text-[#5856d6]">
            目标 {health.goals.sleepHours}h
          </span>
        </div>
        <div className="relative h-24 flex items-end gap-[3px] pt-2">
          <div
            className="absolute left-0 right-0 border-t border-dashed border-[#5856d6]/45 pointer-events-none"
            style={{ bottom: `${Math.min(92, ((health.goals.sleepHours * 60) / sleepBars.maxMin) * 100)}%` }}
          />
          {sleepBars.bars.map((mins, i) => {
            const pct = mins > 0 ? Math.max(8, Math.round((mins / sleepBars.maxMin) * 100)) : 4;
            const hit = mins >= health.goals.sleepHours * 60;
            return (
              <div
                key={i}
                className="flex-1 rounded-t-sm transition-all"
                style={{
                  height: `${pct}%`,
                  background: hit
                    ? "linear-gradient(180deg, #a49aff, #5856d6)"
                    : mins > 0
                      ? "rgba(88, 86, 214, 0.28)"
                      : "rgba(80, 90, 120, 0.08)",
                }}
              />
            );
          })}
        </div>
        <div className="sh-num text-center text-[11.5px] text-[#747784]">
          日均 {sleepBars.avgText} · 达标 {sleepBars.reached} 天
        </div>
      </div>

      {/* 4. 本月症状 */}
      <div className="sh-glass-card p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-semibold text-[#17171b]">本月症状</span>
          <button
            type="button"
            onClick={() => onOpenQuickAdd("symptom", selectedDate)}
            className="text-[12px] font-semibold text-[#007aff]"
          >
            + 记症状
          </button>
        </div>
        {monthSymptoms.length === 0 ? (
          <div className="text-[12px] text-[#747784] py-2">本月暂无不适症状记录，保持舒适～</div>
        ) : (
          <div className="space-y-2">
            {monthSymptoms.map(([sym, count]) => (
              <div key={sym} className="space-y-1">
                <div className="flex justify-between text-[12.5px]">
                  <span className="font-medium text-[#17171b]">{sym}</span>
                  <span className="sh-num text-[#ff2d55] font-semibold">{count} 天</span>
                </div>
                <div className="h-2 rounded-full bg-[#ff2d55]/12 overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.min(100, count * 22)}%`,
                      background: "linear-gradient(90deg, #ff7598, #ff2d55)",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5. 本月心情罐子 */}
      <div className="sh-glass-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-semibold text-[#17171b]">本月心情</span>
          <button
            type="button"
            onClick={() => onOpenQuickAdd("mood", selectedDate)}
            className="text-[12px] font-semibold text-[#007aff]"
          >
            + 存一颗心情
          </button>
        </div>
        <div className="flex flex-col items-center py-2">
          <div className="w-16 h-2.5 rounded-full bg-gradient-to-r from-[#8ed5ff] to-[#007aff]" />
          <div className="w-12 h-2 bg-white/75" />
          <div className="w-32 min-h-[112px] rounded-2xl bg-white/60 border border-white/95 shadow-inner p-2.5 flex flex-wrap-reverse content-start items-end justify-center gap-1.5">
            {monthMoods.length === 0 ? (
              <span className="text-[11px] text-[#747784] my-auto">罐子还是空的</span>
            ) : (
              monthMoods.map(m => {
                const color = MOOD_OPTIONS.find(o => o.kind === m.mood)?.color || "#d4d4d8";
                return (
                  <span
                    key={m.id}
                    title={`${m.date} ${m.time} ${m.label}${m.note ? `: ${m.note}` : ""}`}
                    className="w-5 h-5 rounded-full flex items-center justify-center text-[11px] shadow-xs"
                    style={{ backgroundColor: color }}
                  >
                    {m.emoji}
                  </span>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
