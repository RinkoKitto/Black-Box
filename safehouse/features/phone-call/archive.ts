import { loadChatMessages, pushChatMessage } from "@/lib/chat-storage";
import { formatCallDuration } from "./types";
import { appendCallHistory, type CallHistoryRecord } from "./call-history-store";

type FinishedCall = Omit<CallHistoryRecord, "id" | "createdAt"> & { userName: string };

export function archiveCall({
    mode, durationSec, turns, endedBy, characterId, characterName, sessionId, userName,
}: FinishedCall, previous?: CallHistoryRecord) {
    const record = previous ?? appendCallHistory({
        characterId,
        characterName,
        sessionId,
        mode,
        durationSec,
        endedBy,
        turns: endedBy === "declined" ? [] : turns,
    });
    const label = mode === "video" ? "视频通话" : "语音通话";
    const icon = mode === "video" ? "📹" : "📞";
    if (endedBy === "declined") {
        const msg = pushChatMessage({
            callHistoryId: record.id,
            sessionId,
            role: "system",
            content: `${icon} 未接听${label}`,
        });
        return [msg];
    }
    const existing = previous
        ? loadChatMessages(sessionId).filter(m => m.callHistoryId === record.id)
        : [];
    const dur = formatCallDuration(durationSec);
    const who = endedBy === "ai" ? `（${characterName} 挂断）` : "";
    const summaryMsg = existing.find(m => m.role === "system") ?? pushChatMessage({
        callHistoryId: record.id,
        sessionId,
        role: "system",
        content: `${icon} ${label}已结束 · 时长 ${dur}${who}`,
    });
    const nextList = [summaryMsg];
    // 把通话内容精简存档为隐藏上下文，方便后续聊天与黑匣子整理记忆连贯衔接
    const spoken = turns.filter((t) => t.role === "user" || t.role === "assistant");
    if (spoken.length > 0) {
        const excerpt = spoken
            .slice(-16)
            .map((t) => `${t.role === "user" ? userName : characterName}：${t.text}`)
            .join("\n");
        const ctxMsg = existing.find(m => m.role === "tool") ?? pushChatMessage({
            callHistoryId: record.id,
            sessionId,
            role: "tool",
            mediaType: "tool_result",
            content: `[${label}记录 · 时长 ${dur}]\n${excerpt}`,
        });
        nextList.push(ctxMsg);
    }
    return nextList;
}
