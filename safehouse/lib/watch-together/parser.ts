import type { ParsedVideoSource, SubtitleCue } from "./types";

export function formatTimeSec(totalSec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSec) ? totalSec : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function parseVideoLink(rawInput: string): ParsedVideoSource {
  const text = (rawInput || "").trim();
  if (!text) return { kind: "invalid", reason: "请粘贴视频链接" };

  // Extract first http(s) URL if user pasted a full share snippet (e.g., Bilibili share text)
  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
  const candidate = urlMatch ? urlMatch[0] : text;

  // Bilibili BV id anywhere in text or URL
  const bvMatch = text.match(/\b(BV[0-9A-Za-z]{10})\b/);
  if (bvMatch) {
    const bvid = bvMatch[1];
    const pMatch = candidate.match(/[?&]p=(\d+)/i);
    const page = pMatch ? `&page=${pMatch[1]}` : "";
    return {
      kind: "bilibili",
      bvid,
      embedUrl: `https://player.bilibili.com/player.html?bvid=${bvid}${page}&high_quality=1&danmaku=0`,
      label: `B站 · ${bvid}`,
    };
  }

  // YouTube watch / short / embed links
  const ytMatch = candidate.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([0-9A-Za-z_-]{11})/i,
  );
  if (ytMatch) {
    const videoId = ytMatch[1];
    return {
      kind: "youtube",
      videoId,
      embedUrl: `https://www.youtube.com/embed/${videoId}?rel=0`,
      label: `YouTube · ${videoId}`,
    };
  }

  if (!/^https?:\/\//i.test(candidate)) {
    return { kind: "invalid", reason: "无法识别该链接，请贴入完整的 https:// 链接或 B 站 BV 号" };
  }

  // Direct video file URL
  if (/\.(mp4|webm|ogg|mov|m3u8)(\?.*)?$/i.test(candidate)) {
    return { kind: "direct", url: candidate, label: "视频直链" };
  }

  // Fallback iframe embed for other web players (e.g. b23.tv or custom player URL)
  return { kind: "iframe", embedUrl: candidate, label: "网页播放器" };
}

function parseTimestampToSec(stamp: string): number {
  const clean = stamp.trim().replace(",", ".");
  const parts = clean.split(":").map(Number);
  if (parts.some(n => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function parseSubtitleText(raw: string): SubtitleCue[] {
  const normalized = (raw || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex(l => l.includes("-->"));
    if (timeIdx < 0) continue;
    const [startRaw, endRaw] = lines[timeIdx].split("-->");
    if (!startRaw || !endRaw) continue;
    const startSec = parseTimestampToSec(startRaw);
    const endSec = parseTimestampToSec(endRaw.split(/\s+/)[0]);
    const text = lines
      .slice(timeIdx + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!text) continue;
    cues.push({ startSec, endSec, text });
  }
  return cues.sort((a, b) => a.startSec - b.startSec);
}

export function getRecentSubtitles(cues: SubtitleCue[], currentSec: number, windowSec = 90): string {
  if (!cues.length) return "";
  const from = Math.max(0, currentSec - windowSec);
  const to = currentSec + 5;
  const matched = cues.filter(c => c.endSec >= from && c.startSec <= to).slice(-14);
  if (!matched.length) return "";
  return matched.map(c => `[${formatTimeSec(c.startSec)}] ${c.text}`).join("\n");
}
