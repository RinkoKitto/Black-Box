export type WatchSourceType = "local" | "link";

export type ParsedVideoSource =
  | { kind: "direct"; url: string; label: string }
  | { kind: "bilibili"; embedUrl: string; bvid: string; label: string }
  | { kind: "youtube"; embedUrl: string; videoId: string; label: string }
  | { kind: "iframe"; embedUrl: string; label: string }
  | { kind: "invalid"; reason: string };

export type SubtitleCue = {
  startSec: number;
  endSec: number;
  text: string;
};

export type WatchChatMessage = {
  id: string;
  role: "user" | "character";
  characterId?: string;
  characterName?: string;
  text: string;
  danmaku?: string;
  videoTimeSec: number;
  createdAt: number;
};

export type WatchSession = {
  id: string;
  title: string;
  sourceType: WatchSourceType;
  sourceUrl?: string;
  localFileName?: string;
  characterIds: string[];
  hasWatched: boolean;
  lastPositionSec: number;
  messages: WatchChatMessage[];
  createdAt: number;
  updatedAt: number;
};
