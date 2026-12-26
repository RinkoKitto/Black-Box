import type { MemoryWriteScope } from "@/lib/core/tool-registry";
import { chatDb, dbBulkPutMessages } from "@/lib/chat-db";
import { loadChatSessions } from "@/lib/chat-storage";
import { executeToolCalls, type ToolResult } from "@/lib/tool-executor";
import { archiveCall } from "./archive";
import { clearActiveCallSnapshot, loadActiveCallSnapshot } from "./call-recovery-store";
import { persistCallHistory, getCallHistoryById, loadCallHistory, updateCallHistorySummary, type CallHistoryRecord } from "./call-history-store";
import { generateCallSummary } from "./call-summary-service";

export async function finishArchive(call: Parameters<typeof archiveCall>[0]) {
    const snapshot = loadActiveCallSnapshot(call.sessionId);
    // A failed archive may already have written the history row or just one chat row.
    const first = call.turns[0]?.id;
    const previous = first && call.endedBy !== "declined" ? loadCallHistory(call.characterId).find(r =>
        r.sessionId === call.sessionId && r.turns[0]?.id === first && r.turns.length === call.turns.length
        && r.turns[r.turns.length - 1]?.id === call.turns[call.turns.length - 1]?.id) : undefined;
    const entries = archiveCall(call, previous);
    const record = getCallHistoryById(entries[0].callHistoryId!);
    if (!record) throw new Error("未保存通话");
    // The synchronous stores update caches first. Wait for durable history and chat rows before clearing recovery.
    await persistCallHistory();
    if (previous) await dbBulkPutMessages(entries);
    const saved = await chatDb.messages.bulkGet(entries.map(entry => entry.id));
    if (saved.some(row => !row)) throw new Error("未保存通话卡片");
    if (snapshot && call.endedBy !== "declined" && snapshot.characterId === call.characterId
        && snapshot.updatedAt === loadActiveCallSnapshot(call.sessionId)?.updatedAt) {
        clearActiveCallSnapshot(call.sessionId);
    }
    return { entries, record };
}

export async function summarizeArchive(record: CallHistoryRecord, userName: string, memoryWriteScope: MemoryWriteScope, onResult: (results: ToolResult[]) => void) {
    if (record.endedBy === "declined") return;
    const spoken = record.turns.filter(t => t.role !== "system" && t.text.trim());
    if (!spoken.length) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    let summary: string | null = null;
    try {
        const result = await generateCallSummary({ record, userName, signal: controller.signal });
        summary = result.summary;
    } catch {
        // Keep an extractive preview on the card when the provider is unavailable.
    } finally {
        clearTimeout(timer);
    }
    const current = getCallHistoryById(record.id);
    if (!current || current.summary !== record.summary) return;
    if (!summary) {
        updateCallHistorySummary(record.id, "通话摘录 · " + spoken.slice(-2).map(t => t.text).join(" / ").slice(0, 160));
        return;
    }
    updateCallHistorySummary(record.id, summary);
    if (memoryWriteScope !== "main") return;
    const { sessionId, characterId } = record;
    const session = loadChatSessions().find(s => s.id === sessionId);
    if (!session || session.isGroup || session.contactId !== characterId) return;
    const results = await executeToolCalls([{
        name: "写入记忆",
        args: { content: ("通话总结 · " + record.createdAt.slice(0, 10) + " " + summary).slice(0, 240), reason: "通话结束" },
    }], { sessionId, characterId, requestId: record.id, memoryWriteScope, sourceEngine: "chat", appId: "chat" });
    onResult(results);
}
