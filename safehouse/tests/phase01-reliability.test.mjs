// safehouse/tests/phase01-reliability.test.mjs
// Core automated regression tests for Safehouse Phase 01 reliability & architecture boundaries.
// Run via: npm run test (uses Node's built-in node:test + esbuild bundled with Vite; zero extra deps).

import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const safehouseRoot = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const esbuild = require(path.join(safehouseRoot, "node_modules/esbuild"));

/**
 * Compile and load a TypeScript module from safehouse/ in-memory with optional module stubs.
 */
async function loadTsModule(relPath, stubs = {}) {
  const entry = path.join(safehouseRoot, relPath);
  const plugin = {
    name: "test-stubs",
    setup(build) {
      build.onResolve({ filter: /^@\// }, (args) => {
        const mapped = path.join(safehouseRoot, args.path.slice(2));
        for (const key of Object.keys(stubs)) {
          if (args.path === key || args.path.endsWith(key)) {
            return { path: key, namespace: "stub" };
          }
        }
        return { path: mapped + (mapped.endsWith(".ts") || mapped.endsWith(".tsx") ? "" : ".ts") };
      });
      build.onResolve({ filter: /.*/ }, (args) => {
        for (const key of Object.keys(stubs)) {
          if (args.path === key || args.path.endsWith("/" + key) || args.path === "./" + key) {
            return { path: key, namespace: "stub" };
          }
        }
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
        contents: `module.exports = globalThis.__TEST_STUBS__[${JSON.stringify(args.path)}];`,
        loader: "js",
      }));
    },
  };

  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    target: "node20",
    plugins: [plugin],
  });

  const prevStubs = globalThis.__TEST_STUBS__;
  globalThis.__TEST_STUBS__ = stubs;
  try {
    const mod = { exports: {} };
    const fn = new Function("exports", "require", "module", result.outputFiles[0].text);
    fn(mod.exports, require, mod);
    return mod.exports;
  } finally {
    globalThis.__TEST_STUBS__ = prevStubs;
  }
}

test("1. MemoryWriteScope & IF-line isolation is fail-closed for mainline memory writes", async () => {
  const reg = await loadTsModule("lib/core/tool-registry.ts");
  let writeCount = 0;
  reg.registerToolHandler({
    name: "test_write_mainline",
    ownerFeature: "test_memory",
    writesMainlineMemory: true,
    handler: async () => {
      writeCount += 1;
      return { name: "test_write_mainline", success: true, data: "written" };
    },
  });

  // Missing scope must be rejected (fail-closed)
  const blockedMissing = await reg.executeRegisteredTool(
    { id: "0", name: "test_write_mainline", arguments: {} },
    { characterId: "simon" },
  );
  assert.equal(blockedMissing.success, false);
  assert.equal(writeCount, 0);

  const blockedIsolated = await reg.executeRegisteredTool(
    { id: "1", name: "test_write_mainline", arguments: {} },
    { characterId: "simon", memoryWriteScope: "isolated" },
  );
  assert.equal(blockedIsolated.success, false);
  assert.equal(writeCount, 0);

  const blockedReadonly = await reg.executeRegisteredTool(
    { id: "2", name: "test_write_mainline", arguments: {} },
    { characterId: "simon", memoryWriteScope: "readonly" },
  );
  assert.equal(blockedReadonly.success, false);
  assert.equal(writeCount, 0);

  // Conflicting scope (main + isIsolatedBranch=true) must still be rejected
  const blockedConflict = await reg.executeRegisteredTool(
    { id: "3", name: "test_write_mainline", arguments: {} },
    { characterId: "simon", memoryWriteScope: "main", isIsolatedBranch: true },
  );
  assert.equal(blockedConflict.success, false);
  assert.equal(writeCount, 0);

  const allowedMain = await reg.executeRegisteredTool(
    { id: "4", name: "test_write_mainline", arguments: {} },
    { characterId: "simon", memoryWriteScope: "main" },
  );
  assert.equal(allowedMain.success, true);
  assert.equal(writeCount, 1);

  reg.unregisterFeatureTools("test_memory");
});

test("2. App-to-Chat read-only bridge isolates failures, warns on macro collision, and unregisters cleanly", async () => {
  const ctxMod = await loadTsModule("lib/core/app-chat-context.ts");
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));

  try {
    ctxMod.registerAppChatContext({
      appId: "app_a",
      label: "App A",
      priority: 10,
      getSnapshot: () => ({
        summary: "A active",
        promptBlock: "[App A state]",
        macros: { sharedKey: "fromA", onlyA: "1" },
      }),
    });
    ctxMod.registerAppChatContext({
      appId: "app_b",
      label: "App B",
      priority: 20,
      getSnapshot: () => ({
        summary: "B active",
        macros: { sharedKey: "fromB" },
      }),
    });
    ctxMod.registerAppChatContext({
      appId: "app_broken",
      label: "Broken App",
      priority: 30,
      getSnapshot: () => {
        throw new Error("boom");
      },
    });

    const macros = ctxMod.collectAppChatMacros({ characterId: "simon" });
    assert.equal(macros.onlyA, "1");
    assert.equal(macros.sharedKey, "fromB");
    assert.ok(warnings.some((w) => w.includes('macro key "sharedKey" collision')));
    assert.ok(warnings.some((w) => w.includes('provider "app_broken" failed')));

    ctxMod.unregisterAppChatContext("app_a");
    ctxMod.unregisterAppChatContext("app_b");
    ctxMod.unregisterAppChatContext("app_broken");
    const afterUnregister = ctxMod.collectAppChatMacros({ characterId: "simon" });
    assert.deepEqual(afterUnregister, {});
  } finally {
    console.warn = origWarn;
  }
});

test("3. Cloud Sync lifecycle closes EventSource on disable or empty URL and ignores stale SSE callbacks", async () => {
  const createdSources = [];
  class FakeEventSource {
    static CLOSED = 2;
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.closed = false;
      this.listeners = new Map();
      createdSources.push(this);
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    }
    emit(type, evt) {
      const fn = this.listeners.get(type);
      if (fn) fn(evt);
    }
    close() {
      this.closed = true;
      this.readyState = FakeEventSource.CLOSED;
    }
  }

  let notifyCfg = {
    browserNotifyEnabled: false,
    relayUrl: "http://127.0.0.1:18765",
    relayToken: "tok",
    syncEnabled: true,
  };
  let fetchCalls = [];
  let persistCalls = [];

  globalThis.window = {
    dispatchEvent: () => {},
    addEventListener: () => {},
  };
  globalThis.CustomEvent = class {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  globalThis.EventSource = FakeEventSource;

  const cloudSync = await loadTsModule("lib/cloud-sync.ts", {
    "cloud-config": { loadNotifyCloudConfig: () => ({ ...notifyCfg }) },
    "background-activity-config": { loadBgActivityConfig: () => ({ characters: [] }) },
    "character-storage": { loadCharacters: () => [] },
    "settings-storage": { loadApiConfigs: () => [{ id: "a1", apiKey: "sk-secret", defaultModel: "gpt-4o" }] },
    "api-helpers": { determineBaseUrl: () => "https://api.example.com" },
    "core/kv-store": { createKvStore: () => ({ load: () => [], save: () => {} }) },
    "native-http": {
      httpFetch: async (url, init) => {
        fetchCalls.push({ url, init });
        return { ok: true, status: 200, json: async () => ({ messages: [] }) };
      },
    },
    "chat-storage": {
      hydrateChatStorage: async () => {},
      createOrGetSession: (id) => ({ id: `sess_${id}` }),
      loadChatMessages: () => [],
      persistCloudChatMessage: async (input) => {
        persistCalls.push(input);
        return { inserted: true };
      },
    },
  });

  // 1) Start with enabled + valid URL -> opens EventSource
  cloudSync.startCloudRealtimeListener();
  assert.equal(createdSources.length, 1);
  assert.equal(createdSources[0].closed, false);

  // 2) Clear URL and re-sync -> MUST close the old EventSource
  notifyCfg = { ...notifyCfg, relayUrl: "" };
  cloudSync.startCloudRealtimeListener();
  assert.equal(createdSources[0].closed, true);

  // 3) Re-enable with URL -> opens new EventSource, then disable syncEnabled -> MUST close it
  notifyCfg = { ...notifyCfg, relayUrl: "http://127.0.0.1:18765", syncEnabled: true };
  cloudSync.startCloudRealtimeListener();
  assert.equal(createdSources.length, 2);
  assert.equal(createdSources[1].closed, false);

  notifyCfg = { ...notifyCfg, syncEnabled: false };
  cloudSync.syncCloudLifecycle();
  assert.equal(createdSources[1].closed, true);

  // 4) Stale SSE callback fired after stop must be ignored
  createdSources[1].emit("message", {
    data: JSON.stringify({ id: "m1", characterId: "simon", characterName: "Simon", content: "hi", createdAt: new Date().toISOString() }),
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(persistCalls.length, 0);

  // 5) Auto-pull when syncEnabled=false must NOT fetch
  fetchCalls = [];
  const pulled = await cloudSync.pullCloudMessagesOnce();
  assert.equal(pulled, 0);
  assert.equal(fetchCalls.length, 0);

  // 6) API key policy: includeApiKey=false omits apiKey; includeApiKey=true includes apiKey
  fetchCalls = [];
  await cloudSync.syncStateToCloud({ includeApiKey: false, manual: true });
  const bodyNoKey = JSON.parse(fetchCalls[0].init.body);
  assert.equal(bodyNoKey.api.apiKey, undefined);

  fetchCalls = [];
  await cloudSync.syncStateToCloud({ includeApiKey: true, manual: true });
  const bodyWithKey = JSON.parse(fetchCalls[0].init.body);
  assert.equal(bodyWithKey.api.apiKey, "sk-secret");

  // 7) Target-pinned ACK: switching relayUrl mid-pull still ACKs the original server
  fetchCalls = [];
  notifyCfg = { ...notifyCfg, relayUrl: "http://server-a.local:18765", relayToken: "tokA", syncEnabled: true };
  const cloudSyncPinned = await loadTsModule("lib/cloud-sync.ts", {
    "cloud-config": { loadNotifyCloudConfig: () => ({ ...notifyCfg }) },
    "background-activity-config": { loadBgActivityConfig: () => ({ characters: [] }) },
    "character-storage": { loadCharacters: () => [] },
    "settings-storage": { loadApiConfigs: () => [] },
    "api-helpers": { determineBaseUrl: () => "" },
    "core/kv-store": { createKvStore: () => ({ load: () => [], save: () => {} }) },
    "native-http": {
      httpFetch: async (url, init) => {
        fetchCalls.push({ url, init });
        if (url.endsWith("/sync/pull")) {
          // Simulate user switching server mid-pull before ACK fires
          notifyCfg = { ...notifyCfg, relayUrl: "http://server-b.local:18765", relayToken: "tokB" };
          return {
            ok: true,
            status: 200,
            json: async () => ({
              messages: [{ id: "pinned-1", characterId: "simon", characterName: "Simon", content: "hey", createdAt: new Date().toISOString() }],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    },
    "chat-storage": {
      hydrateChatStorage: async () => {},
      createOrGetSession: (id) => ({ id: `sess_${id}` }),
      loadChatMessages: () => [],
      persistCloudChatMessage: async () => ({ inserted: true }),
    },
  });
  await cloudSyncPinned.pullCloudMessagesOnce();
  const ackCall = fetchCalls.find((c) => c.url.endsWith("/sync/ack"));
  assert.ok(ackCall, "expected /sync/ack call");
  assert.equal(ackCall.url, "http://server-a.local:18765/sync/ack");
  assert.equal(ackCall.init.headers.Authorization, "Bearer tokA");

  cloudSync.stopCloudRealtimeListener();
});

test("4. Concurrent cloud arrivals serialize order (0, 1, 2) & unreadCount (2 -> 3), dedup replays, and keep failure clean", async () => {
  // Simulate an async IndexedDB store with artificial delay to expose any concurrency race.
  const dbMessages = new Map();
  const dbDelivered = new Map();
  const dbSessions = new Map([
    ["sess_simon", { id: "sess_simon", contactId: "simon", unreadCount: 0, updatedAt: "", lastMessagePreview: "" }],
  ]);
  let shouldFailDb = false;

  const fakeChatDb = {
    chatDb: {},
    initChatDb: async () => ({ messages: [], sessions: [...dbSessions.values()], contacts: [] }),
    dbPutMessage: () => {},
    dbPutMessages: () => {},
    dbBulkPutMessages: async () => {},
    dbDeleteMessage: () => {},
    dbDeleteMessagesBySession: () => {},
    dbDeleteMessagesByIds: () => {},
    dbPutSession: () => {},
    dbPutSessions: () => {},
    dbReplaceSessions: () => {},
    dbDeleteSession: () => {},
    dbPutContacts: () => {},
    dbClearContacts: () => {},
    dbReplaceContacts: () => {},
    dbPutCloudMessageAtomic: async (msg, cloudId, sessionPatch) => {
      // Async delay simulating real IndexedDB transaction latency
      await new Promise((r) => setTimeout(r, 15));
      if (shouldFailDb) throw new Error("QuotaExceededError");
      if (dbDelivered.has(cloudId) || dbMessages.has(msg.id)) {
        return { inserted: false, message: dbMessages.get(msg.id) ?? msg };
      }
      let maxOrder = -1;
      for (const m of dbMessages.values()) {
        if (m.sessionId === msg.sessionId && typeof m.order === "number" && m.order > maxOrder) {
          maxOrder = m.order;
        }
      }
      const committedMsg = { ...msg, order: Math.max(maxOrder + 1, msg.order ?? 0) };
      dbMessages.set(committedMsg.id, committedMsg);
      dbDelivered.set(cloudId, { id: cloudId, messageId: committedMsg.id });
      let updatedSession;
      if (sessionPatch) {
        const live = dbSessions.get(committedMsg.sessionId) ?? sessionPatch.fallbackSession;
        if (live) {
          updatedSession = {
            ...live,
            lastMessageId: committedMsg.id,
            lastMessagePreview: sessionPatch.lastMessagePreview || live.lastMessagePreview,
            updatedAt: committedMsg.createdAt,
            unreadCount: sessionPatch.incrementUnread ? (live.unreadCount || 0) + 1 : (live.unreadCount || 0),
          };
          dbSessions.set(committedMsg.sessionId, updatedSession);
        }
      }
      return { inserted: true, message: committedMsg, updatedSession };
    },
  };

  globalThis.window = {
    dispatchEvent: () => {},
    addEventListener: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  };
  globalThis.CustomEvent = class {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };

  const chatStorage = await loadTsModule("lib/chat-storage.ts", {
    "chat-db": fakeChatDb,
    "kv-db": { kvGet: () => null, kvSet: () => {}, registerKvMigration: () => {} },
    "settings-storage": { resolveUserIdentity: () => ({ name: "User" }) },
    "character-storage": { loadCharacters: () => [], saveCharacters: () => {} },
    "character-tier": { recordUserInteraction: () => {} },
    "rich-message-parser": { parseAIResponse: () => [] },
    "text-tool-protocol": { extractTextToolDirectiveText: (s) => s },
    "chat-avatar-intent": { findUserAvatarChangeIntent: () => null, inferAvatarDecisionFromReply: () => null },
    "text-similarity": { normalizeForDuplicateCheck: (s) => s },
  });

  // Fire TWO concurrent cloud messages for the same session simultaneously
  const [r1, r2] = await Promise.all([
    chatStorage.persistCloudChatMessage({ sessionId: "sess_simon", content: "msg A", cloudMessageId: "c1" }),
    chatStorage.persistCloudChatMessage({ sessionId: "sess_simon", content: "msg B", cloudMessageId: "c2" }),
  ]);

  assert.equal(r1.inserted, true);
  assert.equal(r2.inserted, true);
  assert.equal(r1.message.order, 0);
  assert.equal(r2.message.order, 1);
  assert.equal(dbSessions.get("sess_simon").unreadCount, 2);

  // Sequential 3rd message -> order 2, unreadCount 3
  const r3 = await chatStorage.persistCloudChatMessage({ sessionId: "sess_simon", content: "msg C", cloudMessageId: "c3" });
  assert.equal(r3.inserted, true);
  assert.equal(r3.message.order, 2);
  assert.equal(dbSessions.get("sess_simon").unreadCount, 3);

  // Duplicate redelivery -> idempotent, unread stays 3
  const dup = await chatStorage.persistCloudChatMessage({ sessionId: "sess_simon", content: "msg A", cloudMessageId: "c1" });
  assert.equal(dup.inserted, false);
  assert.equal(dbMessages.size, 3);
  assert.equal(dbSessions.get("sess_simon").unreadCount, 3);

  // Simulated IndexedDB failure -> rejects and leaves DB/unread untouched
  shouldFailDb = true;
  await assert.rejects(
    () => chatStorage.persistCloudChatMessage({ sessionId: "sess_simon", content: "msg D", cloudMessageId: "c4" }),
    /QuotaExceededError/,
  );
  assert.equal(dbMessages.size, 3);
  assert.equal(dbSessions.get("sess_simon").unreadCount, 3);
});

test("legacy exclusions stay local while normal reactions reach the prompt and call", async () => {
  const history = [
    { id: "old", role: "user", content: "PRIVATE_FIXTURE" },
    { id: "new", role: "user", content: "VISIBLE_FIXTURE" },
  ];
  const kv = new Map([["safehouse-msg-hidden-v1", {old:true}]]);
  const stubs = {
    "kv-store": {createKvStore(key, fallback) {
      const load = () => kv.get(key) ?? fallback;
      return {load, save: v => kv.set(key,v), update(fn) {const v=fn(load());kv.set(key,v);return v;}};
    }},
    "chat-storage": {loadChatMessages: () => history, pushChatMessage: m => m},
  };
  const pipeline = await loadTsModule("lib/core/prompt-pipeline.ts");
  const actions = await loadTsModule("features/message-actions/store.ts", {...stubs, "prompt-pipeline":pipeline});
  actions.toggleMessageReaction("old","X");
  actions.toggleMessageReaction("new","Y");
  actions.ensureMessageActionsBridgeRegistered();
  const ctx = {characterId:"keith",sessionId:"test",isGroup:false};
  const result = pipeline.collectPromptContributionsSync(ctx);
  assert.equal(result.length,1);
  assert.match(result[0].content,/VISIBLE_FIXTURE/);
  assert.doesNotMatch(result[0].content,/PRIVATE_FIXTURE/);
  assert.equal(pipeline.collectPromptContributionsSync({...ctx,isGroup:true}).length,0);
  assert.equal(actions.setMessagesHiddenFromAI,undefined);
  const favorite = { messageId:"new", sessionId:"test", characterId:"keith", characterName:"Keith", senderRole:"user", content:"hello" };
  assert.equal(actions.toggleUserFavorite(favorite).role, "system");
  assert.equal(actions.isMessageFavorited("new"),true);
  assert.equal(actions.toggleUserFavorite(favorite),null);
  assert.equal(actions.isMessageFavorited("new"),false);
  let prompt;
  const call = await loadTsModule("features/phone-call/call-engine.ts", {
    ...stubs,
    "settings-storage": {loadApiConfigs:()=>[{apiKey:"fixture"}], loadBindingConfig:()=>({}),resolveBinding:()=>({}),resolveUserIdentity:()=>null},
    "roster-relations-store": {getUserCharRelationPair:()=>({})},
    "@/features/chat-settings": {getCallPreferences:()=>({userNickname:"",mood:{enabled:false}})},
    "tts-service": {}, "native-http": {},
    "api-helpers": {simpleLLMCall:async (_config,msgs)=>{prompt=msgs[0].content;return {content:"ok"};}},
  });
  await call.requestCallReply({character:{id:"keith",name:"Keith"},sessionId:"test",turns:[],mode:"voice",trigger:"greeting",reserveRequest:()=>true});
  assert.match(prompt,/VISIBLE_FIXTURE/);
  assert.doesNotMatch(prompt,/PRIVATE_FIXTURE/);
  assert.deepEqual(kv.get("safehouse-msg-hidden-v1"),{old:true});
});

test("call budget caps silence, consecutive failures and total automatic turns", async () => {
  const {CallBudget}=await loadTsModule("features/phone-call/call-budget.ts");
  const call=new CallBudget();
  for(let round=0;round<6;round++){
    for(let i=0;i<5;i++){ assert.equal(call.begin("silence"),true);call.finish(true); }
    assert.equal(call.begin("silence"),false);
    assert.equal(call.begin("user"),true);call.finish(true);
  }
  assert.equal(call.begin("silence"),false);
  const requests=new CallBudget();
  for(let i=0;i<30;i++) assert.ok(requests.reserveRequest("silence"));
  assert.equal(requests.reserveRequest("silence"),false);
  assert.equal(requests.reserveRequest("user"),true);
  const failures=new CallBudget();
  for(let i=0;i<3;i++){assert.ok(failures.begin("silence"));failures.finish(false);}
  assert.equal(failures.begin("silence"),false);
  assert.ok(failures.begin("user"));failures.finish(true);
  assert.ok(failures.begin("silence"));
});

test("call summary and chat context share one record id; rejected calls have no transcript", async () => {
  const {archiveCall}=await loadTsModule("features/phone-call/archive.ts",{
    "call-history-store":{appendCallHistory:()=>({id:"fixture"})},
    "chat-storage":{pushChatMessage:m=>m},
  });
  const call={characterId:"c",characterName:"Keith",sessionId:"test",userName:"user",mode:"voice",
    durationSec:4,turns:[{role:"user",text:"hello"}]};
  const entries=archiveCall({...call,endedBy:"user"});
  assert.equal(entries.length,2);
  assert.ok(entries.every(m=>m.callHistoryId==="fixture"));
  assert.equal(entries[1].mediaType,"tool_result");
  assert.equal(archiveCall({...call,endedBy:"declined"}).length,1);
});

test("splitCallReplyBubbles splits multi-line replies and keeps single-line intact", async () => {
  const call = await loadTsModule("features/phone-call/call-engine.ts", {
    "@/lib/ai-history": { forModel: (m) => m },
    "settings-storage": { loadApiConfigs: () => [], loadBindingConfig: () => ({}), resolveBinding: () => ({}), resolveUserIdentity: () => null },
    "chat-storage": { loadChatMessages: () => [] },
    "api-helpers": {},
    "native-http": {},
    "tts-service": {},
    "@/features/chat-settings": { getCallPreferences: () => ({}) },
    "roster-relations-store": { getUserCharRelationPair: () => ({}) },
  });
  assert.deepEqual(call.splitCallReplyBubbles(""), []);
  assert.deepEqual(call.splitCallReplyBubbles("  单句回复  "), ["单句回复"]);
  assert.deepEqual(
    call.splitCallReplyBubbles("喂，刚看到\n\n  你那边信号还好吗？ \r\n 等下跟你说"),
    ["喂，刚看到", "你那边信号还好吗？", "等下跟你说"],
  );
});

test("call-recovery-store saves, caps turns, loads and clears interrupted snapshots", async () => {
  const kv = new Map();
  const store = await loadTsModule("features/phone-call/call-recovery-store.ts", {
    "@/lib/core/kv-store": {
      createKvStore: (key, initial) => ({
        load: () => (kv.has(key) ? kv.get(key) : initial),
        save: (v) => kv.set(key, v),
        update: (fn) => {
          const next = fn(kv.has(key) ? kv.get(key) : initial);
          kv.set(key, next);
          return next;
        },
      }),
    },
  });
  const turns = Array.from({ length: 35 }, (_, i) => ({
    id: `t_${i}`, role: i % 2 === 0 ? "user" : "assistant", text: `msg_${i}`, createdAt: "2026-12-26T00:00:00Z",
  }));
  store.saveActiveCallSnapshot({
    sessionId: "sess_1", characterId: "keith", characterName: "Keith",
    mode: "voice", durationSec: 42.9, turns, updatedAt: "2026-12-26T00:00:00Z",
  });
  const loaded = store.loadActiveCallSnapshot("sess_1");
  assert.ok(loaded);
  assert.equal(loaded.durationSec, 42);
  assert.equal(loaded.turns.length, 30);
  assert.equal(loaded.turns[0].id, "t_5");
  store.clearActiveCallSnapshot("sess_1");
  assert.equal(store.loadActiveCallSnapshot("sess_1"), null);
});

test("call-history-store supports summary read/update and legacy records without summary", async () => {
  const kv = new Map([
    ["safehouse-call-history-v1", [{
      id: "legacy_1", characterId: "keith", characterName: "Keith", sessionId: "s1",
      mode: "voice", durationSec: 95, endedBy: "user", turns: [], createdAt: "2026-12-25T10:00:00Z",
    }]],
  ]);
  const store = await loadTsModule("features/phone-call/call-history-store.ts", {
    "@/lib/core/kv-store": {
      createKvStore: (key, initial) => ({
        load: () => (kv.has(key) ? kv.get(key) : initial),
        save: (v) => kv.set(key, v),
        update: (fn) => {
          const next = fn(kv.has(key) ? kv.get(key) : initial);
          kv.set(key, next);
          return next;
        },
      }),
    },
  });
  const legacy = store.getCallHistoryById("legacy_1");
  assert.ok(legacy);
  assert.equal(legacy.summary, undefined);
  const updated = store.updateCallHistorySummary("legacy_1", "聊了晚饭和周末安排。");
  assert.equal(updated.summary, "聊了晚饭和周末安排。");
  assert.equal(store.getCallHistoryById("legacy_1").summary, "聊了晚饭和周末安排。");
});

test("message-actions extracts AI [REACT] and [FAV] tags, deduplicates, and emits live updates", async () => {
  const kv = new Map();
  const pushed = [];
  const events = [];
  const messages = [
    { id: "m_u1", sessionId: "s1", role: "user", content: "今天好开心", createdAt: "2026-12-26T10:00:00Z" },
    { id: "m_a1", sessionId: "s1", role: "assistant", content: "怎么啦", createdAt: "2026-12-26T10:00:05Z" },
    { id: "m_u2", sessionId: "s1", role: "user", content: "因为见到你啦", createdAt: "2026-12-26T10:00:10Z" },
  ];
  const store = await loadTsModule("features/message-actions/store.ts", {
    "@/lib/ai-history": { forModel: (list) => list },
    "@/lib/core/kv-store": {
      createKvStore: (key, initial) => ({
        load: () => (kv.has(key) ? kv.get(key) : initial),
        save: (v) => kv.set(key, v),
        update: (fn) => {
          const next = fn(kv.has(key) ? kv.get(key) : initial);
          kv.set(key, next);
          return next;
        },
      }),
    },
    "@/lib/core/event-bus": {
      emitAppEvent: (name, detail) => events.push({ name, detail }),
    },
    "@/lib/core/prompt-pipeline": {
      registerPromptContributor: () => {},
    },
    "@/lib/chat-storage": {
      loadChatMessages: () => messages,
      pushChatMessage: (msg) => {
        const rec = { id: `sys_${pushed.length + 1}`, ...msg, createdAt: "2026-12-26T10:00:15Z" };
        pushed.push(rec);
        return rec;
      },
    },
  });

  // 1. AI reaction tag attaches emoji to last user message & strips tag
  const r1 = store.extractAndApplyAiReactionTag("s1", "哈哈我也开心 [REACT]💖[/REACT]");
  assert.equal(r1, "哈哈我也开心");
  assert.deepEqual(store.getMessageReactions("m_u2"), ["💖"]);
  // Duplicate reaction is idempotent
  store.extractAndApplyAiReactionTag("s1", "再贴一次 [REACT]💖[/REACT]");
  assert.deepEqual(store.getMessageReactions("m_u2"), ["💖"]);
  // Overlong invalid tag is stripped silently without attaching
  const rBad = store.extractAndApplyAiReactionTag("s1", "正常回复 [REACT]这是一段很长的无效文本[/REACT]");
  assert.equal(rBad, "正常回复");
  assert.deepEqual(store.getMessageReactions("m_u2"), ["💖"]);

  // 2. AI favorite tag saves favorite, pushes system notice, and emits live event (no duplicate on repeat)
  const f1 = store.extractAndApplyAiFavoriteTag("keith", "s1", "Ke", "记下来了 [FAV][/FAV]");
  assert.equal(f1, "记下来了");
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].content, "Ke 收藏了你的一条消息");
  const favEvents = events.filter((e) => e.name === "message-actions-updated" && e.detail.systemMessage);
  assert.equal(favEvents.length, 1);
  // Repeating [FAV] on same message still strips tag cleanly without duplicating system notice
  const f2 = store.extractAndApplyAiFavoriteTag("keith", "s1", "Ke", "再发一次 [FAV][/FAV]");
  assert.equal(f2, "再发一次");
  assert.equal(pushed.length, 1);
});

test("splitActionNarration parses [ACTION] and *action* strips when enabled and strips when disabled", async () => {
  const bridge = await loadTsModule("features/chat-settings/chat-settings-bridge.ts", {
    "@/lib/core/prompt-pipeline": { registerPromptContributor: () => {} },
    "@/lib/chat-storage": { pushChatMessage: () => null },
    "./store": { loadChatSettings: () => ({}), saveChatSettings: () => {} },
    "./mood-engine": { ensureMoodEngineRegistered: () => {} },
  });

  const on = bridge.splitActionNarration("[ACTION]把热可可推到你手边[/ACTION]\n趁热喝吧\n[ACTION]垂眸笑了笑[/ACTION]", true);
  assert.deepEqual(on.actionsBefore, ["把热可可推到你手边"]);
  assert.equal(on.body, "趁热喝吧");
  assert.deepEqual(on.actionsAfter, ["垂眸笑了笑"]);

  const star = bridge.splitActionNarration("*伸了个懒腰*\n刚醒", true);
  assert.deepEqual(star.actionsBefore, ["伸了个懒腰"]);
  assert.equal(star.body, "刚醒");

  const off = bridge.splitActionNarration("[ACTION]悄悄看了一眼[/ACTION]没事", false);
  assert.deepEqual(off.actionsBefore, ["悄悄看了一眼"]);
  assert.equal(off.body, "没事");
  assert.deepEqual(off.actionsAfter, []);

  const starOff = bridge.splitActionNarration("*伸了个懒腰*\n刚醒", false);
  assert.deepEqual(starOff.actionsBefore, []);
  assert.equal(starOff.body, "*伸了个懒腰*\n刚醒");
});

test("createNpcFromContactCard creates bound NPC under recommender and reuses existing", async () => {
  let chars = [{ id: "char_keith", name: "Keith", worldSetting: "军旅现代", language: "zh" }];
  let groups = [{ id: "g1", name: "TF", memberIds: ["char_keith"] }];
  const contacts = [];
  const card = await loadTsModule("lib/contact-card.ts", {
    "./character-storage": {
      loadCharacters: () => chars,
      saveCharacters: (next) => { chars = next; },
    },
    "./chat-storage": {
      loadChatContacts: () => contacts,
      addChatContact: (characterId) => {
        const rec = { characterId };
        contacts.push(rec);
        return rec;
      },
    },
    "./character-world-storage": {
      loadCharacterWorldGroups: () => groups,
      saveCharacterWorldGroups: (next) => { groups = next; },
    },
  });

  const created = card.createNpcFromContactCard({
    recommenderCharacterId: "char_keith",
    contactName: "Soap",
    intro: "苏格兰爆破专家，性格爽朗",
  });
  assert.ok(created);
  assert.equal(created.name, "Soap");
  assert.equal(created.tier, "npc");
  assert.equal(created.boundCharacterId, "char_keith");
  assert.equal(chars.length, 2);
  assert.ok(groups[0].memberIds.includes(created.id));
  assert.equal(contacts.length, 1);

  // Calling again reuses the existing NPC instead of duplicating
  const reused = card.createNpcFromContactCard({
    recommenderCharacterId: "char_keith",
    contactName: "Soap",
  });
  assert.equal(reused.id, created.id);
  assert.equal(chars.length, 2);
});
