"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/form";
import {
  addMealEntry,
  addMedication,
  addMoodEntry,
  todayIsoDate,
  upsertDailyVitals,
  upsertSleepRecord,
  upsertSymptomLog,
  upsertWeightRecord,
} from "@/lib/life-hub/storage";
import {
  MOOD_OPTIONS,
  SYMPTOM_OPTIONS,
  type MealSlot,
  type MoodKind,
  type SleepQuality,
} from "@/lib/life-hub/types";

export type QuickAddKind = "sleep" | "weight" | "meal" | "water" | "steps" | "med" | "symptom" | "mood";

const TABS: Array<{ key: QuickAddKind; label: string }> = [
  { key: "sleep", label: "睡眠" },
  { key: "meal", label: "饮食" },
  { key: "weight", label: "体重" },
  { key: "water", label: "喝水/步数" },
  { key: "med", label: "用药" },
  { key: "symptom", label: "症状" },
  { key: "mood", label: "心情" },
];

export function HealthQuickAddSheet({
  initialKind,
  initialMealSlot = "lunch",
  date = todayIsoDate(),
  onClose,
}: {
  initialKind: QuickAddKind;
  initialMealSlot?: MealSlot;
  date?: string;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<QuickAddKind>(initialKind === "steps" ? "water" : initialKind);

  // Sleep
  const [bedTime, setBedTime] = useState("23:30");
  const [wakeTime, setWakeTime] = useState("07:30");
  const [sleepQuality, setSleepQuality] = useState<SleepQuality>("good");
  const [sleepNote, setSleepNote] = useState("");

  // Meal
  const [mealSlot, setMealSlot] = useState<MealSlot>(initialMealSlot);
  const [mealTitle, setMealTitle] = useState("");
  const [mealKcal, setMealKcal] = useState("450");

  // Weight
  const [weightKg, setWeightKg] = useState("");
  const [bodyFatPct, setBodyFatPct] = useState("");
  const [bmrKcal, setBmrKcal] = useState("");

  // Water & steps
  const [stepsInput, setStepsInput] = useState("");
  const [waterInput, setWaterInput] = useState("250");
  const [stressInput, setStressInput] = useState("");

  // Med
  const [medName, setMedName] = useState("");
  const [medDosage, setMedDosage] = useState("");
  const [medTimes, setMedTimes] = useState("08:30, 21:00");

  // Symptoms
  const [symptoms, setSymptoms] = useState<string[]>([]);

  // Mood
  const [mood, setMood] = useState<MoodKind>("calm");
  const [moodNote, setMoodNote] = useState("");

  const handleSubmit = () => {
    if (kind === "sleep") {
      upsertSleepRecord({ date, bedTime, wakeTime, quality: sleepQuality, note: sleepNote, source: "manual" });
    } else if (kind === "meal") {
      addMealEntry({ date, slot: mealSlot, title: mealTitle || "餐食", kcal: Number(mealKcal) || 0 });
    } else if (kind === "weight") {
      const w = parseFloat(weightKg);
      if (Number.isFinite(w) && w > 0) {
        upsertWeightRecord({
          date,
          weightKg: w,
          bodyFatPct: bodyFatPct ? parseFloat(bodyFatPct) : undefined,
          bmrKcal: bmrKcal ? parseInt(bmrKcal, 10) : undefined,
        });
      }
    } else if (kind === "water") {
      const patch: { steps?: number; waterMl?: number; stressLevel?: number } = {};
      if (stepsInput.trim()) patch.steps = parseInt(stepsInput, 10);
      if (waterInput.trim()) patch.waterMl = parseInt(waterInput, 10);
      if (stressInput.trim()) patch.stressLevel = parseInt(stressInput, 10);
      upsertDailyVitals(patch, date);
    } else if (kind === "med") {
      if (medName.trim()) {
        const slots = medTimes
          .split(/[,，\s]+/)
          .map(s => s.trim())
          .filter(s => /^\d{1,2}:\d{2}$/.test(s))
          .map(s => (s.length === 4 ? `0${s}` : s));
        addMedication({ name: medName, dosage: medDosage, times: slots.length ? slots : ["08:30"] });
      }
    } else if (kind === "symptom") {
      upsertSymptomLog({ date, symptoms });
    } else if (kind === "mood") {
      addMoodEntry(mood, moodNote);
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="sh-glass-sheet w-full max-w-[430px] p-5 space-y-4"
        style={{ paddingBottom: "calc(24px + env(safe-area-inset-bottom, 0px))" }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="text-[15px] font-bold text-[#17171b]">记一笔 · {date}</div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full bg-black/5 text-[#626572]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {TABS.map(t => (
            <button
              key={t.key}
              type="button"
              onClick={() => setKind(t.key)}
              className={`px-3 py-1.5 rounded-full text-[12px] font-semibold shrink-0 transition ${
                kind === t.key ? "bg-[#007aff] text-white" : "bg-white/75 text-[#626572] border border-white/90"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {kind === "sleep" && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-[11px] text-neutral-500 mb-1">入睡</div>
                <Input type="time" value={bedTime} onChange={e => setBedTime(e.target.value)} />
              </div>
              <div>
                <div className="text-[11px] text-neutral-500 mb-1">起床</div>
                <Input type="time" value={wakeTime} onChange={e => setWakeTime(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {([
                ["great", "很香"],
                ["good", "良好"],
                ["fair", "一般"],
                ["poor", "失眠"],
              ] as const).map(([q, lbl]) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setSleepQuality(q)}
                  className={`py-1.5 rounded-xl text-[12px] border ${
                    sleepQuality === q ? "bg-[#e14b67] text-white border-[#e14b67]" : "bg-white text-neutral-600 border-black/10"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <Input placeholder="睡眠备注（可选）" value={sleepNote} onChange={e => setSleepNote(e.target.value)} />
          </div>
        )}

        {kind === "meal" && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-4 gap-1.5">
              {([
                ["breakfast", "早餐"],
                ["lunch", "午餐"],
                ["dinner", "晚餐"],
                ["snack", "加餐"],
              ] as const).map(([s, lbl]) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setMealSlot(s)}
                  className={`py-1.5 rounded-xl text-[12px] border ${
                    mealSlot === s ? "bg-[#e14b67] text-white border-[#e14b67]" : "bg-white text-neutral-600 border-black/10"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <Input placeholder="吃了什么？（如：黑咖啡配火鸡三明治）" value={mealTitle} onChange={e => setMealTitle(e.target.value)} />
            <Input type="number" placeholder="热量（kcal）" value={mealKcal} onChange={e => setMealKcal(e.target.value)} />
          </div>
        )}

        {kind === "weight" && (
          <div className="space-y-2.5">
            <Input type="number" step="0.1" placeholder="体重 (kg)，如 51.5" value={weightKg} onChange={e => setWeightKg(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <Input type="number" step="0.1" placeholder="体脂率 %（可选）" value={bodyFatPct} onChange={e => setBodyFatPct(e.target.value)} />
              <Input type="number" placeholder="基础代谢 kcal（可选）" value={bmrKcal} onChange={e => setBmrKcal(e.target.value)} />
            </div>
          </div>
        )}

        {kind === "water" && (
          <div className="space-y-2.5">
            <Input type="number" placeholder="今日步数（如 6200）" value={stepsInput} onChange={e => setStepsInput(e.target.value)} />
            <Input type="number" placeholder="今日喝水累计 ml（如 1500）" value={waterInput} onChange={e => setWaterInput(e.target.value)} />
            <Input type="number" placeholder="今日压力指数 1-100（可选）" value={stressInput} onChange={e => setStressInput(e.target.value)} />
          </div>
        )}

        {kind === "med" && (
          <div className="space-y-2.5">
            <Input placeholder="药名（如：维生素D、布洛芬）" value={medName} onChange={e => setMedName(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <Input placeholder="剂量（如 1 粒）" value={medDosage} onChange={e => setMedDosage(e.target.value)} />
              <Input placeholder="时间如 08:30, 21:00" value={medTimes} onChange={e => setMedTimes(e.target.value)} />
            </div>
          </div>
        )}

        {kind === "symptom" && (
          <div className="flex flex-wrap gap-2">
            {SYMPTOM_OPTIONS.map(sym => {
              const active = symptoms.includes(sym);
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => setSymptoms(prev => (active ? prev.filter(s => s !== sym) : [...prev, sym]))}
                  className={`px-3 py-1.5 rounded-full text-[12.5px] border ${
                    active ? "bg-[#e14b67] text-white border-[#e14b67]" : "bg-white text-neutral-700 border-black/10"
                  }`}
                >
                  {sym}
                </button>
              );
            })}
          </div>
        )}

        {kind === "mood" && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-4 gap-2">
              {MOOD_OPTIONS.map(opt => (
                <button
                  key={opt.kind}
                  type="button"
                  onClick={() => setMood(opt.kind)}
                  className={`py-2 rounded-xl border text-center ${
                    mood === opt.kind ? "bg-rose-50 border-[#e14b67]" : "bg-white border-black/5"
                  }`}
                >
                  <div className="text-[19px] leading-none">{opt.emoji}</div>
                  <div className="text-[11px] text-neutral-700 mt-1">{opt.label}</div>
                </button>
              ))}
            </div>
            <Input placeholder="写一句此刻的心情（可选）..." value={moodNote} onChange={e => setMoodNote(e.target.value)} />
          </div>
        )}

        <button
          type="button"
          onClick={handleSubmit}
          className="w-full py-2.5 rounded-full bg-[#007aff] text-white text-[14px] font-semibold shadow-sm"
        >
          保存记录
        </button>
      </div>
    </div>
  );
}
