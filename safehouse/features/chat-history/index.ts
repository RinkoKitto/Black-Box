import { chatDb as db } from "@/lib/chat-db";
import type { ChatMessage } from "@/lib/chat-storage";
import { dayStart, historyRow, indexBlock, localDay, termKey, validRecordTime, type HistoryBlock, type DaySummary, type HistoryKey, type HistoryRow } from "./model";

const chunk = 400;
const stores = [db.messages, db.history, db.historyBlocks, db.historyDays, db.historyDirty, db.historyState];

function key(row: HistoryRow): HistoryKey {
    return [row.sessionId, row.at, row.id];
}

async function applyChanges(oldRows: HistoryRow[], messages: (ChatMessage | undefined)[]) {
    const nextRows: HistoryRow[] = [];
    const byId = new Map<string, ChatMessage>();
    for (const message of messages) {
        if (!message) continue;
        const row = historyRow(message);
        if (row) {
            nextRows.push(row);
            byId.set(row.id, message);
        } else if (validRecordTime(message.createdAt)) {
            // 上下文保留系统提示、撤回占位和工具卡片。没有统计角色的行不入词表或每日汇总。
            nextRows.push({ sessionId: message.sessionId, id: message.id, at: Date.parse(message.createdAt) });
        }
    }

    // 同一小时内每个单字 / 双字只建一次索引，避免为每条消息重复保存大量相同的键。
    const hours = new Map<string, [string, number]>();
    function blockId(row: HistoryRow) {
        const hour = Math.floor(row.at / 3600000);
        const id = row.sessionId + ":" + hour;
        hours.set(id, [row.sessionId, hour]);
        return id;
    }
    oldRows.filter(row => row.role).forEach(blockId);
    nextRows.filter(row => row.role).forEach(blockId);
    const existing = await db.historyBlocks.bulkGet([...hours.values()]);
    const blocks = new Map<string, HistoryBlock>();
    const removed = new Set(oldRows.map(row => row.id));
    let n = 0;
    for (const [k, [sessionId, hour]] of hours) {
        const block = existing[n++] ?? { sessionId, hour, terms: [], entries: [] };
        block.entries = block.entries.filter(entry => !removed.has(entry.id));
        blocks.set(k, block);
    }
    for (const row of nextRows) {
        const text = (byId.get(row.id)?.content || "").toLowerCase();
        if (text) blocks.get(blockId(row))!.entries.push({ id: row.id, at: row.at, text });
    }
    const save: HistoryBlock[] = [], drop: [string, number][] = [];
    for (const block of blocks.values()) {
        if (!block.entries.length) drop.push([block.sessionId, block.hour]);
        else {
            indexBlock(block);
            save.push(block);
        }
    }
    if (drop.length) await db.historyBlocks.bulkDelete(drop);
    if (save.length) await db.historyBlocks.bulkPut(save);

    const deltas = new Map<string, DaySummary>();
    function change(row: HistoryRow, delta: number) {
        if (!row.role) return;
        const day = localDay(new Date(row.at));
        const id = row.sessionId + day;
        const record = deltas.get(id) ?? { sessionId: row.sessionId, day, user: 0, assistant: 0 };
        record[row.role] += delta;
        deltas.set(id, record);
    }
    oldRows.forEach(row => change(row, -1));
    nextRows.forEach(row => change(row, 1));
    if (oldRows.length) await db.history.bulkDelete(oldRows.map(key));
    if (nextRows.length) await db.history.bulkPut(nextRows);

    const changes = Array.from(deltas.values()).filter(d => d.user || d.assistant);
    const keys: [string, string][] = changes.map(d => [d.sessionId, d.day]);
    const current = await db.historyDays.bulkGet(keys);
    const remove: [string, string][] = [];
    const updates = changes.filter((day, i) => {
        day.user += current[i]?.user ?? 0;
        day.assistant += current[i]?.assistant ?? 0;
        if (day.user || day.assistant) return true;
        remove.push(keys[i]);
        return false;
    });
    if (updates.length) await db.historyDays.bulkPut(updates);
    if (remove.length) await db.historyDays.bulkDelete(remove);
}

// 每次只锁定一批。游标和派生行一起提交，中断后可从上次成功的位置继续。
async function advance(zone: string, reset: boolean) {
    return db.transaction("rw", stores, async () => {
        let state = await db.historyState.get("progress");
        if (reset || state?.zone !== zone) {
            await Promise.all([db.history.clear(), db.historyBlocks.clear(), db.historyDays.clear(), db.historyDirty.clear()]);
            state = { id: "progress", zone, ready: false };
        }
        if (!state.ready) {
            const batch = await (state.through === undefined ? db.messages.orderBy("id") : db.messages.where("id").above(state.through))
                .limit(chunk).toArray();
            await applyChanges([], batch);
            state.ready = batch.length < chunk;
            state.through = batch.at(-1)?.id ?? state.through;
            await db.historyState.put(state);
            return false;
        }
        const ids = await db.historyDirty.limit(chunk).primaryKeys();
        if (!ids.length) return true;
        const [before, messages] = await Promise.all([
            db.history.where("id").anyOf(ids).toArray(), db.messages.bulkGet(ids),
        ]);
        await applyChanges(before, messages);
        await db.historyDirty.bulkDelete(ids);
        return ids.length < chunk;
    });
}

let building: Promise<void> | undefined;
export async function ensureHistory(reset = false) {
    if (building) await building;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!building || reset) {
        building = (async () => {
            while (!await advance(zone, reset)) {
                reset = false;
                await new Promise(resolve => setTimeout(resolve, 0));
            }
        })().finally(() => { building = undefined; });
    }
    await building;
}

export async function historyDays(sessionId: string, month = "") {
    await ensureHistory();
    return db.historyDays.where("[sessionId+day]")
        .between([sessionId, month], [sessionId, month + "\uffff"]).toArray();
}

export async function dayFirst(sessionId: string, day: string) {
    await ensureHistory();
    const row = await db.history.where(":id").between(
        [sessionId, +dayStart(day), ""], [sessionId, +dayStart(day, 1), ""],
    ).and(row => !!row.role).first();
    return row?.id;
}

export type SearchHit = Pick<ChatMessage, "id" | "role" | "senderName" | "createdAt"> & {
    before: string;
    match: string;
    after: string;
};

export const SEARCH_PAGE = 40;
export type SearchCursor = { block: number; entry: number };
export async function searchPage(sessionId: string, query: string, cursor?: SearchCursor, signal?: AbortSignal) {
    const q = query.trim().toLowerCase();
    const hits: SearchHit[] = [];
    if (!q) return { hits, next: null };
    await ensureHistory();
    const index = db.historyBlocks.where("terms").equals(termKey(sessionId, q.slice(0, 2)));
    let block = cursor?.block ?? 0, entry = cursor?.entry ?? 0;
    for (;;) {
        signal?.throwIfAborted();
        const blocks = await index.clone().reverse().offset(block).limit(8).toArray();
        const candidates: (SearchCursor & { id: string })[] = [];
        let filled = false;
        for (const item of blocks) {
            for (; entry < item.entries.length; entry++) {
                const row = item.entries[entry];
                if (row.text.includes(q)) candidates.push({ id: row.id, block, entry });
                if (hits.length + candidates.length > SEARCH_PAGE) { filled = true; break; }
            }
            if (filled) break;
            entry = 0;
            block++;
        }
        const messages = await db.messages.bulkGet(candidates.map(row => row.id));
        for (const [j, m] of messages.entries()) {
            const i = m?.content?.toLowerCase().indexOf(q) ?? -1;
            if (!m || m.sessionId !== sessionId || m.isRetracted || i < 0) continue;
            if (hits.length === SEARCH_PAGE) return { hits, next: candidates[j] };
            hits.push({
                id: m.id, role: m.role, senderName: m.senderName, createdAt: m.createdAt,
                before: (i > 20 ? "…" : "") + m.content.slice(Math.max(0, i - 20), i),
                match: m.content.slice(i, i + q.length),
                after: m.content.slice(i + q.length, i + q.length + 60),
            });
        }
        if (filled) {
            entry++;
            continue;
        }
        if (blocks.length < 8) return { hits, next: null };
    }
}

export async function readWindow(sessionId: string, id: string, before: number, after: number) {
    await ensureHistory();
    return db.transaction("r", db.history, db.messages, async () => {
        const center = await db.history.where("id").equals(id).first();
        if (!center || center.sessionId !== sessionId) return;
        const [left, right] = await Promise.all([
            db.history.where(":id").between([sessionId, -Infinity, ""], key(center)).reverse().limit(before + 1).primaryKeys(),
            db.history.where(":id").between(key(center), [sessionId, Infinity, ""], false).limit(after + 1).primaryKeys(),
        ]);
        const keys = [...left.slice(0, before).reverse(), key(center), ...right.slice(0, after)];
        const rows = await db.messages.bulkGet(keys.map(k => k[2]));
        const messages = rows.filter((m): m is ChatMessage => !!m && m.sessionId === sessionId);
        if (!messages.some(m => m.id === id)) return;
        return { messages, older: left.length > before, newer: right.length > after };
    });
}
