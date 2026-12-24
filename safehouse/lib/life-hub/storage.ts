import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import type {
  DailyVitals,
  EyeCareDay,
  HealthConnectConfig,
  HealthGoals,
  HealthShareFlags,
  HealthState,
  MealEntry,
  MealSlot,
  MedicationItem,
  MedicationLog,
  MoodEntry,
  MoodKind,
  SleepQuality,
  SleepRecord,
  SymptomLog,
  TodoItem,
  WeightRecord,
} from "./types";
import { MOOD_OPTIONS } from "./types";

const HEALTH_STATE_KEY = "safehouse_health_state_v1";
const TODOS_KEY = "safehouse_life_todos_v1";
const MOODS_KEY = "safehouse_life_moods_v1";
const PROGRESSIVE_REVEAL_KEY = "safehouse_calendar_progressive_reveal_v1";

registerKvMigration(HEALTH_STATE_KEY);
registerKvMigration(TODOS_KEY);
registerKvMigration(MOODS_KEY);
registerKvMigration(PROGRESSIVE_REVEAL_KEY);

export const LIFE_HUB_UPDATED_EVENT = "safehouse-life-hub-updated";

function notifyUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LIFE_HUB_UPDATED_EVENT));
  }
}

export function todayIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function nowHHMM(now = new Date()): string {
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

export function calcSleepMinutes(bedTime: string, wakeTime: string): number {
  const [bh, bm] = bedTime.split(":").map(Number);
  const [wh, wm] = wakeTime.split(":").map(Number);
  if (![bh, bm, wh, wm].every(Number.isFinite)) return 0;
  let start = bh * 60 + bm;
  let end = wh * 60 + wm;
  if (end <= start) end += 24 * 60;
  return end - start;
}

export function formatDurationZh(minutes: number): string {
  if (!minutes || minutes <= 0) return "0 分钟";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} 分钟`;
  if (m === 0) return `${h} 小时`;
  return `${h} 小时 ${m} 分`;
}

// ── Health State ───────────────────────────────────────────────

const DEFAULT_SHARE_FLAGS: HealthShareFlags = {
  period: true,
  sleep: true,
  steps: true,
  stress: true,
  exercise: true,
  weight: true,
  water: true,
  bodyFat: true,
  medication: true,
};

const DEFAULT_HEALTH_CONFIG: HealthConnectConfig = {
  enabled: true,
  syncMode: "manual",
  bridgeUrl: "",
  bridgeToken: "",
  autoInjectToChat: true,
  skin: "journal",
  buddyCharacterId: "",
  eyeCareReminder: false,
  allowCharacterRecord: true,
  shareFlags: { ...DEFAULT_SHARE_FLAGS },
};

const DEFAULT_GOALS: HealthGoals = {
  steps: 6000,
  sleepHours: 8,
  waterMl: 1500,
  caloriesKcal: 1620,
  heightCm: 165,
};

function defaultHealthState(): HealthState {
  return {
    config: { ...DEFAULT_HEALTH_CONFIG, shareFlags: { ...DEFAULT_SHARE_FLAGS } },
    goals: { ...DEFAULT_GOALS },
    sleepRecords: [],
    medications: [],
    medicationLogs: [],
    dailyVitals: [],
    meals: [],
    weightRecords: [],
    eyeCareDays: [],
    symptomLogs: [],
  };
}

export function loadHealthState(): HealthState {
  if (typeof window === "undefined") return defaultHealthState();
  try {
    const raw = kvGet(HEALTH_STATE_KEY);
    if (!raw) return defaultHealthState();
    const parsed = JSON.parse(raw) as Partial<HealthState>;
    return {
      config: {
        ...DEFAULT_HEALTH_CONFIG,
        ...(parsed.config || {}),
        shareFlags: {
          ...DEFAULT_SHARE_FLAGS,
          ...(parsed.config?.shareFlags || {}),
        },
      },
      goals: { ...DEFAULT_GOALS, ...(parsed.goals || {}) },
      sleepRecords: Array.isArray(parsed.sleepRecords) ? parsed.sleepRecords : [],
      medications: Array.isArray(parsed.medications) ? parsed.medications : [],
      medicationLogs: Array.isArray(parsed.medicationLogs) ? parsed.medicationLogs : [],
      dailyVitals: Array.isArray(parsed.dailyVitals) ? parsed.dailyVitals : [],
      meals: Array.isArray(parsed.meals) ? parsed.meals : [],
      weightRecords: Array.isArray(parsed.weightRecords) ? parsed.weightRecords : [],
      eyeCareDays: Array.isArray(parsed.eyeCareDays) ? parsed.eyeCareDays : [],
      symptomLogs: Array.isArray(parsed.symptomLogs) ? parsed.symptomLogs : [],
    };
  } catch {
    return defaultHealthState();
  }
}

export function saveHealthState(state: HealthState): void {
  if (typeof window === "undefined") return;
  kvSet(HEALTH_STATE_KEY, JSON.stringify(state));
  notifyUpdated();
}

export function updateHealthConfig(patch: Partial<HealthConnectConfig>): HealthState {
  const cur = loadHealthState();
  const next: HealthState = {
    ...cur,
    config: {
      ...cur.config,
      ...patch,
      shareFlags: patch.shareFlags
        ? { ...cur.config.shareFlags, ...patch.shareFlags }
        : cur.config.shareFlags,
    },
  };
  saveHealthState(next);
  return next;
}

export function updateHealthGoals(patch: Partial<HealthGoals>): HealthState {
  const cur = loadHealthState();
  const next: HealthState = {
    ...cur,
    goals: { ...cur.goals, ...patch },
  };
  saveHealthState(next);
  return next;
}

export function upsertSleepRecord(input: {
  date: string;
  bedTime: string;
  wakeTime: string;
  quality: SleepQuality;
  note?: string;
  source?: "health_connect" | "manual";
}): HealthState {
  const cur = loadHealthState();
  const durationMinutes = calcSleepMinutes(input.bedTime, input.wakeTime);
  const record: SleepRecord = {
    id: `sleep_${input.date}`,
    date: input.date,
    bedTime: input.bedTime,
    wakeTime: input.wakeTime,
    durationMinutes,
    quality: input.quality,
    note: input.note?.trim() || undefined,
    source: input.source || "manual",
    updatedAt: new Date().toISOString(),
  };
  const rest = cur.sleepRecords.filter(r => r.date !== input.date);
  const next: HealthState = {
    ...cur,
    sleepRecords: [record, ...rest].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 120),
  };
  saveHealthState(next);
  return next;
}

export function addMealEntry(input: {
  date?: string;
  slot: MealSlot;
  title: string;
  kcal: number;
}): HealthState {
  const cur = loadHealthState();
  const entry: MealEntry = {
    id: `meal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    date: input.date || todayIsoDate(),
    slot: input.slot,
    title: input.title.trim() || "简餐",
    kcal: Math.max(0, Math.round(input.kcal)),
    createdAt: new Date().toISOString(),
  };
  const next: HealthState = {
    ...cur,
    meals: [entry, ...cur.meals].slice(0, 400),
  };
  saveHealthState(next);
  return next;
}

export function deleteMealEntry(id: string): HealthState {
  const cur = loadHealthState();
  const next: HealthState = {
    ...cur,
    meals: cur.meals.filter(m => m.id !== id),
  };
  saveHealthState(next);
  return next;
}

export function upsertWeightRecord(input: {
  date?: string;
  weightKg: number;
  bodyFatPct?: number;
  bmrKcal?: number;
  note?: string;
}): HealthState {
  const cur = loadHealthState();
  const date = input.date || todayIsoDate();
  const rec: WeightRecord = {
    id: `weight_${date}`,
    date,
    weightKg: Math.round(input.weightKg * 10) / 10,
    bodyFatPct: input.bodyFatPct !== undefined ? Math.round(input.bodyFatPct * 10) / 10 : undefined,
    bmrKcal: input.bmrKcal !== undefined ? Math.round(input.bmrKcal) : undefined,
    note: input.note?.trim() || undefined,
    updatedAt: new Date().toISOString(),
  };
  const rest = cur.weightRecords.filter(r => r.date !== date);
  const next: HealthState = {
    ...cur,
    weightRecords: [rec, ...rest].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 180),
  };
  saveHealthState(next);
  return next;
}

export function recordEyeCareMinute(deltaMinutes = 1, date = todayIsoDate()): HealthState {
  const cur = loadHealthState();
  const existing = cur.eyeCareDays.find(d => d.date === date) || {
    date,
    minutes: 0,
    maxContinuousMinutes: 0,
    restCount: 0,
    feelings: [],
  };
  const updated: EyeCareDay = {
    ...existing,
    minutes: existing.minutes + deltaMinutes,
    maxContinuousMinutes: Math.max(existing.maxContinuousMinutes, existing.minutes + deltaMinutes),
  };
  const rest = cur.eyeCareDays.filter(d => d.date !== date);
  const next: HealthState = {
    ...cur,
    eyeCareDays: [updated, ...rest].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30),
  };
  saveHealthState(next);
  return next;
}

export function recordEyeCareRest(date = todayIsoDate()): HealthState {
  const cur = loadHealthState();
  const existing = cur.eyeCareDays.find(d => d.date === date) || {
    date,
    minutes: 0,
    maxContinuousMinutes: 0,
    restCount: 0,
    feelings: [],
  };
  const updated: EyeCareDay = { ...existing, restCount: existing.restCount + 1 };
  const rest = cur.eyeCareDays.filter(d => d.date !== date);
  const next: HealthState = {
    ...cur,
    eyeCareDays: [updated, ...rest].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30),
  };
  saveHealthState(next);
  return next;
}

export function toggleEyeFeeling(feeling: string, date = todayIsoDate()): HealthState {
  const cur = loadHealthState();
  const existing = cur.eyeCareDays.find(d => d.date === date) || {
    date,
    minutes: 0,
    maxContinuousMinutes: 0,
    restCount: 0,
    feelings: [],
  };
  const has = existing.feelings.includes(feeling);
  const updated: EyeCareDay = {
    ...existing,
    feelings: has ? existing.feelings.filter(f => f !== feeling) : [...existing.feelings, feeling],
  };
  const rest = cur.eyeCareDays.filter(d => d.date !== date);
  const next: HealthState = {
    ...cur,
    eyeCareDays: [updated, ...rest].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30),
  };
  saveHealthState(next);
  return next;
}

export function upsertSymptomLog(input: {
  date?: string;
  symptoms: string[];
  stressLevel?: number;
  note?: string;
}): HealthState {
  const cur = loadHealthState();
  const date = input.date || todayIsoDate();
  const log: SymptomLog = {
    id: `sym_${date}`,
    date,
    symptoms: Array.from(new Set(input.symptoms)),
    stressLevel: input.stressLevel,
    note: input.note?.trim() || undefined,
  };
  const rest = cur.symptomLogs.filter(s => s.date !== date);
  const next: HealthState = {
    ...cur,
    symptomLogs: [log, ...rest].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 180),
  };
  saveHealthState(next);
  return next;
}

export function addMedication(input: {
  name: string;
  dosage?: string;
  times: string[];
  note?: string;
}): HealthState {
  const cur = loadHealthState();
  const times = input.times.map(t => t.trim()).filter(Boolean);
  const item: MedicationItem = {
    id: `med_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: input.name.trim(),
    dosage: input.dosage?.trim() || undefined,
    times: times.length > 0 ? times : ["08:30"],
    enabled: true,
    note: input.note?.trim() || undefined,
    createdAt: new Date().toISOString(),
  };
  const next: HealthState = {
    ...cur,
    medications: [...cur.medications, item],
  };
  saveHealthState(next);
  return next;
}

export function deleteMedication(medId: string): HealthState {
  const cur = loadHealthState();
  const next: HealthState = {
    ...cur,
    medications: cur.medications.filter(m => m.id !== medId),
    medicationLogs: cur.medicationLogs.filter(l => l.medId !== medId),
  };
  saveHealthState(next);
  return next;
}

export function toggleMedicationTaken(
  medId: string,
  timeSlot: string,
  date = todayIsoDate(),
  checkedBy: "user" | "character" = "user",
): HealthState {
  const cur = loadHealthState();
  const existing = cur.medicationLogs.find(
    l => l.date === date && l.medId === medId && l.timeSlot === timeSlot,
  );
  const nextTaken = !(existing?.taken);
  const updatedLog: MedicationLog = {
    date,
    medId,
    timeSlot,
    taken: nextTaken,
    takenAt: nextTaken ? nowHHMM() : undefined,
    checkedBy: nextTaken ? checkedBy : undefined,
  };
  const rest = cur.medicationLogs.filter(
    l => !(l.date === date && l.medId === medId && l.timeSlot === timeSlot),
  );
  const next: HealthState = {
    ...cur,
    medicationLogs: [updatedLog, ...rest].slice(0, 400),
  };
  saveHealthState(next);
  return next;
}

export function markMedicationTakenByKeyword(keyword: string, date = todayIsoDate()): {
  matched: boolean;
  medName?: string;
} {
  const cur = loadHealthState();
  const q = keyword.trim().toLowerCase();
  const enabledMeds = cur.medications.filter(m => m.enabled);
  const target = q
    ? enabledMeds.find(m => m.name.toLowerCase().includes(q) || q.includes(m.name.toLowerCase()))
    : enabledMeds[0];
  if (!target) return { matched: false };

  for (const slot of target.times) {
    const log = cur.medicationLogs.find(l => l.date === date && l.medId === target.id && l.timeSlot === slot);
    if (!log?.taken) {
      toggleMedicationTaken(target.id, slot, date, "character");
      return { matched: true, medName: `${target.name}（${slot}）` };
    }
  }
  return { matched: true, medName: `${target.name}（今日已全部打卡）` };
}

export function upsertDailyVitals(patch: Partial<Omit<DailyVitals, "date" | "updatedAt">>, date = todayIsoDate()): HealthState {
  const cur = loadHealthState();
  const existing = cur.dailyVitals.find(v => v.date === date);
  const updated: DailyVitals = {
    date,
    steps: patch.steps ?? existing?.steps,
    heartRateAvg: patch.heartRateAvg ?? existing?.heartRateAvg,
    waterMl: patch.waterMl ?? existing?.waterMl,
    exerciseMinutes: patch.exerciseMinutes ?? existing?.exerciseMinutes,
    stressLevel: patch.stressLevel ?? existing?.stressLevel,
    source: patch.source ?? existing?.source ?? "manual",
    updatedAt: new Date().toISOString(),
  };
  const rest = cur.dailyVitals.filter(v => v.date !== date);
  const next: HealthState = {
    ...cur,
    dailyVitals: [updated, ...rest].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 120),
  };
  saveHealthState(next);
  return next;
}

// ── Todos (User + Character) ───────────────────────────────────

export function loadTodos(): TodoItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(TODOS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTodos(items: TodoItem[]): void {
  if (typeof window === "undefined") return;
  kvSet(TODOS_KEY, JSON.stringify(items));
  notifyUpdated();
}

export function addTodoItem(input: {
  ownerType: "user" | "character";
  ownerId: string;
  text: string;
  dueDate?: string;
  createdBy?: "user" | "character";
  createdByName?: string;
}): TodoItem {
  const now = new Date().toISOString();
  const item: TodoItem = {
    id: `todo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ownerType: input.ownerType,
    ownerId: input.ownerType === "user" ? "self" : input.ownerId,
    text: input.text.trim(),
    done: false,
    dueDate: input.dueDate || todayIsoDate(),
    createdBy: input.createdBy || "user",
    createdByName: input.createdByName,
    createdAt: now,
    updatedAt: now,
  };
  const next = [item, ...loadTodos()].slice(0, 300);
  saveTodos(next);
  return item;
}

export function toggleTodoItem(
  todoId: string,
  by: "user" | "character" = "user",
  byName?: string,
): TodoItem | null {
  const items = loadTodos();
  let updated: TodoItem | null = null;
  const now = new Date().toISOString();
  const next = items.map(item => {
    if (item.id !== todoId) return item;
    const nextDone = !item.done;
    updated = {
      ...item,
      done: nextDone,
      doneAt: nextDone ? now : undefined,
      doneBy: nextDone ? by : undefined,
      doneByName: nextDone ? byName : undefined,
      updatedAt: now,
    };
    return updated;
  });
  if (updated) saveTodos(next);
  return updated;
}

export function completeTodoByKeyword(
  ownerType: "user" | "character",
  ownerId: string,
  keyword: string,
  byName?: string,
): TodoItem | null {
  const q = keyword.trim().toLowerCase();
  if (!q) return null;
  const normalizedOwner = ownerType === "user" ? "self" : ownerId;
  const items = loadTodos();
  const match = items.find(
    item =>
      !item.done &&
      item.ownerType === ownerType &&
      item.ownerId === normalizedOwner &&
      (item.text.toLowerCase().includes(q) || q.includes(item.text.toLowerCase())),
  );
  if (!match) return null;
  return toggleTodoItem(match.id, "character", byName);
}

export function deleteTodoItem(todoId: string): void {
  saveTodos(loadTodos().filter(t => t.id !== todoId));
}

// ── Daily Moods ────────────────────────────────────────────────

export function loadMoodEntries(): MoodEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(MOODS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function addMoodEntry(mood: MoodKind, note?: string, now = new Date()): MoodEntry {
  const meta = MOOD_OPTIONS.find(m => m.kind === mood) || MOOD_OPTIONS[0];
  const entry: MoodEntry = {
    id: `mood_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    date: todayIsoDate(now),
    time: nowHHMM(now),
    mood: meta.kind,
    emoji: meta.emoji,
    label: meta.label,
    note: note?.trim() || undefined,
    createdAt: now.toISOString(),
  };
  const next = [entry, ...loadMoodEntries()].slice(0, 300);
  if (typeof window !== "undefined") {
    kvSet(MOODS_KEY, JSON.stringify(next));
    notifyUpdated();
  }
  return entry;
}

export function deleteMoodEntry(id: string): void {
  if (typeof window === "undefined") return;
  const next = loadMoodEntries().filter(m => m.id !== id);
  kvSet(MOODS_KEY, JSON.stringify(next));
  notifyUpdated();
}

// ── Calendar Progressive Reveal Preference ─────────────────────

export function isCalendarProgressiveRevealEnabled(): boolean {
  if (typeof window === "undefined") return true;
  return kvGet(PROGRESSIVE_REVEAL_KEY) !== "0";
}

export function setCalendarProgressiveRevealEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  kvSet(PROGRESSIVE_REVEAL_KEY, enabled ? "1" : "0");
  notifyUpdated();
}

// ── Compact Context Summary for Chat (Respects Share Flags) ────

export function buildLifeHubPromptSummary(characterId?: string): string {
  const health = loadHealthState();
  if (!health.config.autoInjectToChat) return "";
  const flags = health.config.shareFlags;
  const today = todayIsoDate();
  const lines: string[] = [];

  if (flags.sleep) {
    const sleep = health.sleepRecords.find(r => r.date === today);
    if (sleep) {
      lines.push(`睡眠：${sleep.bedTime}-${sleep.wakeTime}（${formatDurationZh(sleep.durationMinutes)}）`);
    }
  }

  const vitals = health.dailyVitals.find(v => v.date === today);
  if (vitals) {
    if (flags.steps && vitals.steps) lines.push(`步数：${vitals.steps}`);
    if (flags.water && vitals.waterMl) lines.push(`喝水：${vitals.waterMl}ml`);
    if (flags.stress && vitals.stressLevel) lines.push(`压力：${vitals.stressLevel}`);
  }

  if (flags.weight) {
    const latestW = health.weightRecords[0];
    if (latestW) {
      lines.push(`体重：${latestW.weightKg}kg${flags.bodyFat && latestW.bodyFatPct ? `（体脂${latestW.bodyFatPct}%）` : ""}`);
    }
  }

  if (flags.medication) {
    const enabledMeds = health.medications.filter(m => m.enabled);
    if (enabledMeds.length > 0) {
      const pending: string[] = [];
      for (const med of enabledMeds) {
        for (const slot of med.times) {
          const taken = health.medicationLogs.some(
            l => l.date === today && l.medId === med.id && l.timeSlot === slot && l.taken,
          );
          if (!taken) pending.push(`${med.name}(${slot})`);
        }
      }
      if (pending.length > 0) {
        lines.push(`待服药物：${pending.slice(0, 4).join("、")}`);
      } else {
        lines.push("今日药物已全部服用");
      }
    }
  }

  const latestMood = loadMoodEntries().find(m => m.date === today);
  if (latestMood) {
    lines.push(`今日心情(${latestMood.time})：${latestMood.emoji}${latestMood.label}${latestMood.note ? `「${latestMood.note}」` : ""}`);
  }

  // Also include today's Calendar mood stickers, user note, character's own comment, and replies
  try {
    const rawCalMoods = kvGet("safehouse_cal_day_stickers_v1");
    if (rawCalMoods) {
      const map = JSON.parse(rawCalMoods) as Record<string, {
        emojis?: string[];
        userNote?: string;
        charReplyToUser?: string;
        charNote?: string;
        charName?: string;
        replies?: Array<{ text: string }>;
      }>;
      const dayRec = map[today];
      if (dayRec) {
        const parts: string[] = [];
        if (dayRec.emojis?.length) parts.push(`贴纸${dayRec.emojis.join("")}`);
        if (dayRec.userNote) parts.push(`用户笔记「${dayRec.userNote.slice(0, 80)}」`);
        if (dayRec.charReplyToUser) parts.push(`你给用户笔记留过言「${dayRec.charReplyToUser.slice(0, 80)}」`);
        if (dayRec.charNote) parts.push(`你的心情日记「${dayRec.charNote.slice(0, 80)}」`);
        if (dayRec.replies?.length) {
          const lastReply = dayRec.replies[dayRec.replies.length - 1];
          parts.push(`用户给你的心情留言「${lastReply.text.slice(0, 60)}」`);
        }
        if (parts.length > 0) {
          lines.push(`日历心情：${parts.join("；")}`);
        }
      }
    }
  } catch { /* ignore */ }

  const todos = loadTodos();
  const userPending = todos.filter(t => t.ownerType === "user" && !t.done).slice(0, 5);
  if (userPending.length > 0) {
    lines.push(`用户待办：${userPending.map(t => t.text).join("；")}`);
  }
  if (characterId) {
    const charPending = todos.filter(t => t.ownerType === "character" && t.ownerId === characterId && !t.done).slice(0, 4);
    if (charPending.length > 0) {
      lines.push(`你的待办：${charPending.map(t => t.text).join("；")}`);
    }
  }

  return lines.join(" | ");
}
