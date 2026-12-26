import type { ChatMessage } from "@/lib/chat-storage";

export type HistoryKey = [sessionId: string, at: number, id: string];
export type HistoryRow = {
    sessionId: string;
    at: number;
    id: string;
    role?: "user" | "assistant";
};
export type HistoryBlock = {
    sessionId: string;
    hour: number;
    terms: string[];
    entries: { id: string; at: number; text: string }[];
};
export type DaySummary = { sessionId: string; day: string; user: number; assistant: number };
export type HistoryState = { id: "progress"; zone: string; through?: string; ready: boolean };

export const DEFAULT_SHIP_THRESHOLD = 100;
export function shipThreshold(value: number) {
    return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_SHIP_THRESHOLD;
}

// 统计只认设备的真实民用时区，包含夏令时切换日。绝不使用角色时钟。
export function localDay(date = new Date()) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
export function dayStart(day: string, offset = 0) {
    const date = new Date(day + "T00:00:00");
    date.setDate(date.getDate() + offset);
    return date;
}

export function validRecordTime(value: unknown): value is string {
    if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return false;
    const parts = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.exec(value);
    return !!parts && new Date(parts[1]).toISOString().slice(0, 10) === parts[1];
}

export const CALL_NOTICE = /\[我(?:向.+)?(?:发起了|挂断了|拒绝了|取消了)(?:群?(?:语音|视频)通话)/;
const actions = new Set(["poke", "accept_red_packet", "decline_red_packet", "accept_transfer", "decline_transfer",
    "accept_payment_request", "decline_payment_request", "group_admin_notice"]);

export function isSystemAction(message: ChatMessage) {
    return message.role === "system" || actions.has(message.mediaType || "") || CALL_NOTICE.test(message.content || "");
}

const excluded = new Set(["recall", "tool_notice", "tool_call", "tool_result", "memory_write_request",
    "reading_discuss", "system_instruction", "group_admin_notice"]);

export function termKey(sessionId: string, gram: string) {
    return sessionId.length + ":" + sessionId + gram;
}

export function historyRow(message: ChatMessage): HistoryRow | undefined {
    const { id, sessionId, role, createdAt, mediaType, content } = message;
    if ((role !== "user" && role !== "assistant") || message.isRetracted || message.isTyping ||
        message.origin === "reading_discuss" || isSystemAction(message) || excluded.has(mediaType ?? "") ||
        (typeof content !== "string" || (!mediaType && !content.trim())) || !validRecordTime(createdAt)) return;
    return { id, sessionId, role, at: Date.parse(createdAt) };
}

export function indexBlock(block: HistoryBlock) {
    block.entries.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    const grams = new Set<string>();
    for (const { text } of block.entries) {
        for (let i = 0; i < text.length; i++) {
            grams.add(text[i]);
            if (i) grams.add(text.slice(i - 1, i + 1));
        }
    }
    block.terms = Array.from(grams, gram => termKey(block.sessionId, gram));
}

export function hasShip(day: DaySummary | undefined, threshold: number) {
    return !!day && day.user > 0 && day.assistant > 0 && day.user + day.assistant > shipThreshold(threshold);
}

export function interaction(days: DaySummary[], today = localDay()) {
    const byDate = new Map(days.map(d => [d.day, d]));
    const mutual = (day: string) => {
        const d = byDate.get(day);
        return d && d.user > 0 && d.assistant > 0;
    };
    const pending = !mutual(today);
    let streak = 0;
    const date = dayStart(today, pending ? -1 : 0);
    while (mutual(localDay(date))) {
        streak++;
        date.setDate(date.getDate() - 1);
    }
    return { streak, pending, today: byDate.get(today) };
}
