export type SleepQuality = "great" | "good" | "fair" | "poor";

export type SleepRecord = {
  id: string;
  date: string; // YYYY-MM-DD
  bedTime: string; // HH:MM
  wakeTime: string; // HH:MM
  durationMinutes: number;
  quality: SleepQuality;
  note?: string;
  source: "health_connect" | "manual";
  updatedAt: string;
};

export type MedicationItem = {
  id: string;
  name: string;
  dosage?: string;
  times: string[]; // ["08:30", "21:00"]
  enabled: boolean;
  note?: string;
  createdAt: string;
};

export type MedicationLog = {
  date: string; // YYYY-MM-DD
  medId: string;
  timeSlot: string;
  taken: boolean;
  takenAt?: string;
  checkedBy?: "user" | "character";
};

export type MealSlot = "breakfast" | "lunch" | "dinner" | "snack";

export type MealEntry = {
  id: string;
  date: string; // YYYY-MM-DD
  slot: MealSlot;
  title: string;
  kcal: number;
  createdAt: string;
};

export type WeightRecord = {
  id: string;
  date: string; // YYYY-MM-DD
  weightKg: number;
  bodyFatPct?: number;
  bmrKcal?: number;
  note?: string;
  updatedAt: string;
};

export type EyeCareDay = {
  date: string; // YYYY-MM-DD
  minutes: number;
  maxContinuousMinutes: number;
  restCount: number;
  feelings: string[]; // 干涩 / 疲劳 / 头痛 / 看不清 / 酸胀
};

export type SymptomLog = {
  id: string;
  date: string; // YYYY-MM-DD
  symptoms: string[]; // 痛经 / 睡眠不佳 / 侧漏 / 少量出血 / 头痛 / 乏力
  stressLevel?: number; // 1-100
  note?: string;
};

export type DailyVitals = {
  date: string; // YYYY-MM-DD
  steps?: number;
  heartRateAvg?: number;
  waterMl?: number;
  exerciseMinutes?: number;
  stressLevel?: number;
  source?: "health_connect" | "manual";
  updatedAt: string;
};

export type HealthGoals = {
  steps: number; // default 6000
  sleepHours: number; // default 8
  waterMl: number; // default 1500
  caloriesKcal: number; // default 1620
  heightCm?: number; // for BMI calculation, default 165
  targetWeightKg?: number;
};

export type HealthShareFlags = {
  period: boolean;
  sleep: boolean;
  steps: boolean;
  stress: boolean;
  exercise: boolean;
  weight: boolean;
  water: boolean;
  bodyFat: boolean;
  medication: boolean;
};

export type HealthSkin = "journal" | "cream_pink";

export type HealthConnectConfig = {
  enabled: boolean;
  syncMode: "android_native" | "bridge_http" | "manual";
  bridgeUrl: string;
  bridgeToken: string;
  autoInjectToChat: boolean;
  skin: HealthSkin;
  buddyCharacterId: string;
  eyeCareReminder: boolean;
  allowCharacterRecord: boolean;
  shareFlags: HealthShareFlags;
  lastSyncAt?: string;
  lastSyncMessage?: string;
};

export type HealthState = {
  config: HealthConnectConfig;
  goals: HealthGoals;
  sleepRecords: SleepRecord[];
  medications: MedicationItem[];
  medicationLogs: MedicationLog[];
  dailyVitals: DailyVitals[];
  meals: MealEntry[];
  weightRecords: WeightRecord[];
  eyeCareDays: EyeCareDay[];
  symptomLogs: SymptomLog[];
};

export type TodoItem = {
  id: string;
  ownerType: "user" | "character";
  ownerId: string;
  text: string;
  done: boolean;
  doneAt?: string;
  dueDate?: string;
  createdBy: "user" | "character";
  createdByName?: string;
  doneBy?: "user" | "character";
  doneByName?: string;
  createdAt: string;
  updatedAt: string;
};

export type MoodKind =
  | "happy"
  | "calm"
  | "excited"
  | "tired"
  | "anxious"
  | "sad"
  | "angry";

export type MoodEntry = {
  id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  mood: MoodKind;
  emoji: string;
  label: string;
  note?: string;
  createdAt: string;
};

export const MOOD_OPTIONS: Array<{ kind: MoodKind; emoji: string; label: string; color: string }> = [
  { kind: "happy", emoji: "☀️", label: "开心", color: "#fbbf24" },
  { kind: "calm", emoji: "🍃", label: "平静", color: "#34d399" },
  { kind: "excited", emoji: "✨", label: "雀跃", color: "#f472b6" },
  { kind: "tired", emoji: "🫧", label: "疲惫", color: "#a78bfa" },
  { kind: "anxious", emoji: "🌧️", label: "焦虑", color: "#94a3b8" },
  { kind: "sad", emoji: "🌙", label: "低落", color: "#60a5fa" },
  { kind: "angry", emoji: "🔥", label: "烦躁", color: "#f87171" },
];

export const EYE_FEELING_OPTIONS = ["干涩", "疲劳", "头痛", "看不清", "酸胀"] as const;

export const SYMPTOM_OPTIONS = ["痛经", "睡眠不佳", "侧漏", "少量出血", "头痛", "乏力", "胃口差"] as const;
