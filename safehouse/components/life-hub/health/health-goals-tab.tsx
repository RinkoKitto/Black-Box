"use client";

import { useState } from "react";
import { Droplet, Flame, Footprints, GlassWater, Moon, Target } from "lucide-react";
import { Input } from "@/components/ui/form";
import { getMenstrualSummary, loadMenstrualConfig, loadMenstrualRecords, saveMenstrualConfig } from "@/lib/menstrual-storage";
import { todayIsoDate, updateHealthGoals } from "@/lib/life-hub/storage";
import type { HealthState } from "@/lib/life-hub/types";

export function HealthGoalsTab({ health }: { health: HealthState }) {
  const today = todayIsoDate();
  const ym = today.slice(0, 7);
  const [editing, setEditing] = useState(false);

  const [steps, setSteps] = useState(String(health.goals.steps));
  const [sleepHours, setSleepHours] = useState(String(health.goals.sleepHours));
  const [waterMl, setWaterMl] = useState(String(health.goals.waterMl));
  const [caloriesKcal, setCaloriesKcal] = useState(String(health.goals.caloriesKcal));
  const [heightCm, setHeightCm] = useState(String(health.goals.heightCm || 165));

  const mCfg = loadMenstrualConfig();
  const mSummary = getMenstrualSummary(loadMenstrualRecords(), mCfg, today);
  const [cycleDays, setCycleDays] = useState(String(mCfg.cycleLength || 28));

  // Month averages
  const monthVitals = health.dailyVitals.filter(v => v.date.startsWith(ym));
  const stepsRows = monthVitals.filter(v => (v.steps || 0) > 0);
  const avgSteps = stepsRows.length ? Math.round(stepsRows.reduce((s, v) => s + (v.steps || 0), 0) / stepsRows.length) : 0;
  const stepsReached = stepsRows.filter(v => (v.steps || 0) >= health.goals.steps).length;

  const monthSleep = health.sleepRecords.filter(r => r.date.startsWith(ym));
  const avgSleepH = monthSleep.length ? monthSleep.reduce((s, r) => s + r.durationMinutes, 0) / monthSleep.length / 60 : 0;
  const sleepReached = monthSleep.filter(r => r.durationMinutes >= health.goals.sleepHours * 60).length;

  const waterRows = monthVitals.filter(v => (v.waterMl || 0) > 0);
  const avgWater = waterRows.length ? Math.round(waterRows.reduce((s, v) => s + (v.waterMl || 0), 0) / waterRows.length) : 0;
  const waterReached = waterRows.filter(v => (v.waterMl || 0) >= health.goals.waterMl).length;

  const handleSave = () => {
    updateHealthGoals({
      steps: Math.max(500, parseInt(steps, 10) || 6000),
      sleepHours: Math.max(4, Math.min(14, parseFloat(sleepHours) || 8)),
      waterMl: Math.max(300, parseInt(waterMl, 10) || 1500),
      caloriesKcal: Math.max(800, parseInt(caloriesKcal, 10) || 1620),
      heightCm: Math.max(120, Math.min(220, parseInt(heightCm, 10) || 165)),
    });
    const parsedCycle = parseInt(cycleDays, 10);
    if (Number.isFinite(parsedCycle) && parsedCycle >= 18 && parsedCycle <= 45) {
      saveMenstrualConfig({ ...mCfg, cycleLength: parsedCycle });
    }
    setEditing(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-baseline gap-2 px-1">
        <span className="sh-health-title">目标</span>
        <span className="sh-num text-[12px] text-[#747784]">{today.slice(0, 4)} · {Number(today.slice(5, 7))}月</span>
      </div>

      <div className="text-[13px] font-semibold text-[#626572] px-1">我的目标</div>
      <div className="sh-glass-card p-4 space-y-4">
        <GoalRow
          icon={<Footprints className="w-4 h-4 text-[#d97700]" />}
          iconBg="bg-[#ff9500]/12"
          label="步数"
          valueText={`${avgSteps > 0 ? `${(avgSteps / 1000).toFixed(1)}k` : "—"} / ${(health.goals.steps / 1000).toFixed(0)}k`}
          pct={Math.min(100, Math.round((avgSteps / Math.max(1, health.goals.steps)) * 100))}
          barGrad="linear-gradient(90deg, #ffc36a, #ff9500)"
          sub={`达标 ${stepsReached} 天`}
        />
        <GoalRow
          icon={<Moon className="w-4 h-4 text-[#5856d6]" />}
          iconBg="bg-[#5856d6]/12"
          label="睡眠"
          valueText={`${avgSleepH > 0 ? `${avgSleepH.toFixed(1)}h` : "—"} / ${health.goals.sleepHours}h`}
          pct={Math.min(100, Math.round((avgSleepH / Math.max(1, health.goals.sleepHours)) * 100))}
          barGrad="linear-gradient(90deg, #a49aff, #5856d6)"
          sub={`达标 ${sleepReached} 天`}
        />
        <GoalRow
          icon={<GlassWater className="w-4 h-4 text-[#007aff]" />}
          iconBg="bg-[#007aff]/12"
          label="喝水"
          valueText={`${avgWater > 0 ? `${avgWater}ml` : "—"} / ${health.goals.waterMl}ml`}
          pct={Math.min(100, Math.round((avgWater / Math.max(1, health.goals.waterMl)) * 100))}
          barGrad="linear-gradient(90deg, #8ed5ff, #007aff)"
          sub={`达标 ${waterReached} 天`}
        />
        <GoalRow
          icon={<Flame className="w-4 h-4 text-[#ff2d55]" />}
          iconBg="bg-[#ff2d55]/12"
          label="热量"
          valueText={`目标 ${health.goals.caloriesKcal} kcal`}
          pct={0}
          barGrad="linear-gradient(90deg, #ff7598, #ff2d55)"
          sub="每日饮食参考上限"
        />

        {editing ? (
          <div className="pt-2 border-t border-[rgba(80,90,120,0.12)] space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-[11px] text-[#626572] mb-1">每日步数目标</div>
                <Input type="number" value={steps} onChange={e => setSteps(e.target.value)} />
              </div>
              <div>
                <div className="text-[11px] text-[#626572] mb-1">每日睡眠目标 (h)</div>
                <Input type="number" step="0.5" value={sleepHours} onChange={e => setSleepHours(e.target.value)} />
              </div>
              <div>
                <div className="text-[11px] text-[#626572] mb-1">每日喝水目标 (ml)</div>
                <Input type="number" value={waterMl} onChange={e => setWaterMl(e.target.value)} />
              </div>
              <div>
                <div className="text-[11px] text-[#626572] mb-1">每日热量目标 (kcal)</div>
                <Input type="number" value={caloriesKcal} onChange={e => setCaloriesKcal(e.target.value)} />
              </div>
              <div>
                <div className="text-[11px] text-[#626572] mb-1">身高 (cm，用于算 BMI)</div>
                <Input type="number" value={heightCm} onChange={e => setHeightCm(e.target.value)} />
              </div>
              <div>
                <div className="text-[11px] text-[#626572] mb-1">平均经期周期 (天)</div>
                <Input type="number" value={cycleDays} onChange={e => setCycleDays(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="py-2 rounded-full bg-white/70 border border-white/90 text-[#626572] text-[13px] font-semibold"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="py-2 rounded-full bg-[#007aff] text-white text-[13px] font-semibold"
              >
                保存目标
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="w-full py-2.5 rounded-full bg-[#007aff] text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm"
          >
            <Target className="w-4 h-4" />
            调整目标
          </button>
        )}
      </div>

      {/* 周期设定 */}
      <div className="text-[13px] font-semibold text-[#626572] px-1">周期设定</div>
      <div className="sh-glass-card p-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-[#ff2d55]/12 text-[#ff2d55] flex items-center justify-center">
            <Droplet className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[13.5px] font-semibold text-[#17171b]">平均周期（两次月经间隔）</div>
            <div className="sh-num text-[11.5px] text-[#747784]">
              预测 {mSummary.nextPredicted || "记录后自动预测"}
            </div>
          </div>
        </div>
        <span className="sh-num text-[14px] font-bold text-[#17171b]">{mCfg.cycleLength || 28} 天</span>
      </div>
    </div>
  );
}

function GoalRow({
  icon,
  iconBg,
  label,
  valueText,
  pct,
  barGrad,
  sub,
}: {
  icon: React.ReactNode;
  iconBg: string;
  label: string;
  valueText: string;
  pct: number;
  barGrad: string;
  sub: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={`w-7 h-7 rounded-full flex items-center justify-center ${iconBg}`}>{icon}</span>
          <span className="text-[13.5px] font-semibold text-[#17171b]">{label}</span>
        </div>
        <span className="sh-num text-[12.5px] font-semibold text-[#626572]">{valueText}</span>
      </div>
      <div className="h-1.5 rounded-full bg-[rgba(80,90,120,0.12)] overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: barGrad }} />
      </div>
      <div className="text-[11px] text-[#747784]">{sub}</div>
    </div>
  );
}
