export type CollectedMoment = {
  id: string;
  quote: string;
  comment: string;
  savedBy: "character" | "user";
  tag?: "收藏" | "里程碑" | "日常";
  createdAt: number;
};

export type AnniversaryItem = {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  repeatYearly: boolean;
  note?: string;
};

export type StoryAchievement = {
  id: string;
  title: string;
  desc: string;
  unlockedAt: string; // YYYY-MM-DD
};

export type AgreedTask = {
  id: string;
  title: string;
  desc: string;
  cadence: "daily" | "weekly";
  xp: number;
  createdBy: "both" | "user";
  userDoneKeys: string[]; // YYYY-MM-DD or YYYY-Wxx
  charDoneKeys: string[];
};

export type RandomTaskState = {
  date: string;
  title: string;
  xp: number;
  accepted: boolean;
  completed: boolean;
};

export type ChallengeEntry = {
  id: string;
  question: string;
  userAnswer?: string;
  score?: number;
  feedback?: string;
  xpEarned?: number;
  createdAt: number;
};

export type WishCategory = "place" | "do" | "eat" | "memory";

export type WishItem = {
  id: string;
  title: string;
  category: WishCategory;
  done: boolean;
  createdAt: number;
};

export type GiftCategory = "gift" | "letter" | "item";

export type GiftItem = {
  id: string;
  title: string;
  category: GiftCategory;
  from: string;
  date: string;
  placeNote?: string;
};

export type ExchangeDiaryEntry = {
  id: string;
  author: "user" | "character";
  date: string; // YYYY-MM-DD
  content: string;
  replyNote?: string;
  draft?: boolean;
  createdAt: number;
};

export type ExchangeDiarySettings = {
  minWords: number;
  maxWords: number;
  styleHint: string;
  injectToChat: boolean;
  injectCount: number;
  injectMaxChars: number;
  autoWriteEnabled: boolean;
  autoWriteHour: number;
  manualSubmitDraft: boolean;
};

export type MailboxLetter = {
  id: string;
  from: "postman" | "character" | "user";
  prompt: string;
  userReply?: string;
  charReply?: string;
  date: string; // YYYY-MM-DD
  createdAt: number;
};

export type BondKind = "恋爱" | "友情" | "亲情";
export type CoupleSpaceRecord = {
  kind?: BondKind;
  position?: string;
  unlock?: "direct" | "days" | "pledge";
  pledge?: string;
  coverY?: number;
  coverScale?: number;
  periods?: [number,number][];
  apiId?: string;
  detached?: boolean;
  since?: number;
  characterId: string;
  startDate: string; // YYYY-MM-DD
  coverImage?: string;
  collectedMoments: CollectedMoment[];
  anniversaries: AnniversaryItem[];
  storyAchievements: StoryAchievement[];
  agreedTasks: AgreedTask[];
  randomTask?: RandomTaskState;
  dailyCounts: Record<string, number>; // e.g. "2026-12-25:chat": 12
  challenges: ChallengeEntry[];
  easterEggs: Record<number, { content: string; createdAt: string }>;
  wishes: WishItem[];
  gifts: GiftItem[];
  diaries: ExchangeDiaryEntry[];
  diarySettings: ExchangeDiarySettings;
  letters: MailboxLetter[];
  extraBondXp: number;
};

export type FixedTaskDef = {
  id: string;
  title: string;
  cadence: "daily" | "weekly" | "milestone";
  target: number;
  xp: number;
};

export const FIXED_BOND_TASKS: FixedTaskDef[] = [
  { id: "chat_20", title: "今天好好聊天", cadence: "daily", target: 20, xp: 8 },
  { id: "morning", title: "早上打个招呼", cadence: "daily", target: 1, xp: 5 },
  { id: "goodnight", title: "睡前说晚安", cadence: "daily", target: 1, xp: 5 },
  { id: "photo", title: "分享一张照片", cadence: "daily", target: 1, xp: 6 },
  { id: "chat_40", title: "聊到舍不得睡", cadence: "daily", target: 40, xp: 14 },
  { id: "gift_week", title: "送一份礼物", cadence: "weekly", target: 1, xp: 25 },
  { id: "video_week", title: "打一通视频", cadence: "weekly", target: 1, xp: 25 },
  { id: "roleplay_week", title: "一起演一段剧情", cadence: "weekly", target: 1, xp: 20 },
  { id: "call_3_week", title: "一周三通电话", cadence: "weekly", target: 3, xp: 45 },
  { id: "goodnight_5_week", title: "五个晚安", cadence: "weekly", target: 5, xp: 35 },
  { id: "streak_7", title: "连续七天没断过", cadence: "milestone", target: 7, xp: 80 },
  { id: "streak_30", title: "连续三十天", cadence: "milestone", target: 30, xp: 300 },
  { id: "story_3", title: "累积三个剧情成就", cadence: "milestone", target: 3, xp: 120 },
];

export const EASTER_EGG_LEVELS = [10, 20, 30, 40, 50, 52, 60, 70, 80, 90, 100];
