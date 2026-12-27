import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import "fake-indexeddb/auto";
import Dexie from "dexie";

const require = createRequire(import.meta.url);
function load(file, deps = {}) {
    const mod = { exports: {} };
    const { code } = transformSync(readFileSync(file, "utf8"), { loader: "ts", format: "cjs" });
    new Function("module", "require", code)(mod, name => deps[name] ?? require(name));
    return mod.exports;
}
const keys = new Map();
globalThis.window = Object.assign(new EventTarget(), { localStorage: {
    getItem: key => keys.get(key) ?? null,
    setItem: (key, value) => keys.set(key, value),
    removeItem: key => keys.delete(key),
} });
const { chatDb, initChatDb, dbPutCloudMessageAtomic } = load("lib/chat-db.ts", {
    "./core/event-bus": load("lib/core/event-bus.ts"),
    "./pending-writes": load("lib/pending-writes.ts"),
});
const message = { id: "m", sessionId: "s", createdAt: "2026-01-01T00:00:00Z", order: 1 };
const session = { id: "s", contactId: "c" };
const contact = { id: "c", characterId: "c" };
const flag = "ai_phone_idb_migrated_v1";

test.beforeEach(async () => {
    keys.clear();
    chatDb.close();
    await Dexie.delete(chatDb.name);
});
test.after(() => chatDb.close());

test("v1 upgrades without erasing records after loss of localStorage flag", async () => {
    const legacy = new Dexie(chatDb.name);
    legacy.version(1).stores({ messages: "id, sessionId, createdAt", sessions: "id, contactId", contacts: "id, characterId" });
    await legacy.messages.add(message);
    await legacy.sessions.add(session);
    await legacy.contacts.add(contact);
    legacy.close();
    await chatDb.open();
    assert.deepEqual(await initChatDb(), { messages: [message], sessions: [session], contacts: [contact] });
    assert.equal(await chatDb.messages.where("[sessionId+order]").equals(["s",1]).count(), 1);
    assert.equal(keys.get(flag), "1");
});

test("last table failure rolls back all rows, keeps source and retries exactly once", async () => {
    await chatDb.open();
    keys.set("ai_phone_chat_messages_v1", JSON.stringify([message]));
    keys.set("ai_phone_chat_sessions_v1", JSON.stringify([session]));
    const key = "ai_phone_chat_contacts_v1";
    keys.set(key, JSON.stringify([contact, contact]));
    await assert.rejects(initChatDb());
    assert.equal(keys.size, 3);
    assert.equal(await chatDb.messages.count(), 0);
    assert.equal(await chatDb.sessions.count(), 0);
    assert.equal(await chatDb.contacts.count(), 0);
    keys.set(key, JSON.stringify([contact]));
    const data = await initChatDb();
    assert.deepEqual(data, { messages: [message], sessions: [session], contacts: [contact] });
    assert.deepEqual(await initChatDb(), data);
    assert.deepEqual([...keys.keys()], [flag]);
});

test("concurrent push and pull commit one message, receipt and unread increment", async () => {
    await chatDb.open();
    await chatDb.sessions.add(session);
    const deliver = () => dbPutCloudMessageAtomic(message, "delivery", { incrementUnread: true });
    const results = await Promise.all([deliver(), deliver()]);
    assert.equal(results.filter(r => r.inserted).length, 1);
    assert.equal(await chatDb.cloudDelivered.count(), 1);
    assert.equal(await chatDb.messages.count(), 1);
    assert.equal((await chatDb.sessions.get("s")).unreadCount, 1);
});

test("a chain of private duplicates redirects directly to the surviving session", () => {
    const { normalizeChatSessions } = load("lib/chat/normalize.ts");
    const rows = ["a","b","c"].map((id,i) => ({ id, contactId: "p", updatedAt: "2026-01-0"+(i+1) }));
    const result = normalizeChatSessions(rows, () => null);
    assert.deepEqual(result.items, [rows[2]]);
    assert.deepEqual([...result.redirects], [["a","c"],["b","c"]]);
});

test("fragmented SSE preserves split UTF-8 characters and the final unterminated delta", async () => {
    const { readSseStream } = load("lib/chat/stream.ts", {
        "../sse-json": load("lib/sse-json.ts"),
        "../llm-provider-adapter": load("lib/llm-provider-adapter.ts", {
            "./api-helpers": { stripHallucinatedTimestamps: s => s },
        }),
    });
    const payload = ["你好","🌙"].map(content => "data: " + JSON.stringify({choices:[{delta:{content}}]})).join("\r\n\r\n");
    const response = new Response(new ReadableStream({
        start(controller) {
            for (const byte of new TextEncoder().encode(payload)) controller.enqueue(Uint8Array.of(byte));
            controller.close();
        },
    }));
    const deltas = [];
    const result = await readSseStream(response, "openai-compatible", {onDelta: text => deltas.push(text)});
    assert.equal(result.content, "你好🌙");
    assert.equal(deltas.join(""), result.content);
});
