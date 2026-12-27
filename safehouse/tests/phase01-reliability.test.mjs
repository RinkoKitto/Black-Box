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
        contents: `module.exports = __moduleStubs[${JSON.stringify(args.path)}];`,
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

  // Keep stubs in module scope so deferred imports can resolve them after initialization.
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", "__moduleStubs", result.outputFiles[0].text);
  fn(mod.exports, require, mod, stubs);
  return mod.exports;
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

  const requestedTurns = [];
  const cloudSync = await loadTsModule("lib/cloud-sync.ts", {
    "chat-auto-translate": {autoTranslateMessages: () => {}},
    "chat-language": {getChatLanguagePrompt: () => "fixture-language"},
    "chat-db": {chatDb: {}},
    "follow-up-service": { requestBackgroundChatReply: (...args) => requestedTurns.push(args) },
    "cloud-config": { loadNotifyCloudConfig: () => ({ ...notifyCfg }) },
    "background-activity-config": { loadBgActivityConfig: () => ({ enabled:true, characters: [{characterId:"simon"}] }) },
    "character-storage": { loadCharacters: () => [] },
    "settings-storage": { loadApiConfigs: () => [{ id: "a1", apiKey: "sk-secret", defaultModel: "gpt-4o" }] },
    "api-helpers": { determineBaseUrl: () => "https://api.example.com" },
    "core/kv-store": { createKvStore: () => ({ load: () => [], save: () => {} }) },
    "native-http": {
      httpFetch: async (url, init) => {
        fetchCalls.push({ url, init });
        return { ok: true, status: 200, json: async () => ({ ok:true, messages: [] }) };
      },
    },
    "chat-storage": {
      hydrateChatStorage: async () => {},
      createOrGetSession: (id) => ({ id: `sess_${id}` }),
      loadChatAppSettings: () => ({}),
      loadChatMessages: () => [{id:"message", role:"user", content:"PRIVATE_BODY"}],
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

  const incoming = { id:"tool-test", characterId:"simon", characterName:"Simon", content:"hi",
    createdAt:new Date().toISOString(), createdAtMs:Date.now(), toolFollowup:true };
  for (const msg of [incoming, incoming, {...incoming,id:"expired",createdAtMs:Date.now()-360000}]) {
    createdSources[0].emit("message", { data: JSON.stringify(msg) });
  }
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(requestedTurns,[["sess_simon","cloud_tool-test"]]);
  persistCalls = [];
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
  const legacySync = await cloudSync.syncStateToCloud({ includeApiKey: false, manual: true });
  assert.match(legacySync.warning, /升级/);
  assert.doesNotMatch(fetchCalls[0].init.body, /PRIVATE_BODY|recentMessages|apiKey/);
  const bodyNoKey = JSON.parse(fetchCalls[0].init.body);
  assert.equal(bodyNoKey.characters[0].languagePrompt, "fixture-language");
  assert.equal(bodyNoKey.characters[0].world.mode, "real");
  assert.equal(bodyNoKey.api.apiKey, undefined);

  fetchCalls = [];
  await cloudSync.syncStateToCloud({ includeApiKey: true, manual: true });
  const bodyWithKey = JSON.parse(fetchCalls[0].init.body);
  assert.equal(bodyWithKey.api.apiKey, "sk-secret");

  // 7) Target-pinned ACK: switching relayUrl mid-pull still ACKs the original server
  fetchCalls = [];
  notifyCfg = { ...notifyCfg, relayUrl: "http://server-a.local:18765", relayToken: "tokA", syncEnabled: true };
  const cloudSyncPinned = await loadTsModule("lib/cloud-sync.ts", {
    "chat-auto-translate": {autoTranslateMessages: () => {}},
    "chat-language": {getChatLanguagePrompt: () => ""},
    "chat-db": {chatDb: {}},
    "follow-up-service": {},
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
    "chat-storage": {loadChatAppSettings: () => ({}), loadChatMessages: () => history, pushChatMessage: m => m},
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
    "chat-language": {getChatLanguagePrompt: () => "fixture-language"},
    "settings-storage": {loadApiConfigs:()=>[{apiKey:"fixture"}], loadBindingConfig:()=>({}),resolveBinding:()=>({}),resolveUserIdentity:()=>null},
    "roster-relations-store": {getUserCharRelationPair:()=>({})},
    "@/features/chat-settings": {getCallPreferences:()=>({userNickname:"",mood:{enabled:false}})},
    "tts-service": {}, "native-http": {},
    "api-helpers": {simpleLLMCall:async (_config,msgs)=>{prompt=msgs[0].content;return {content:"ok"};}},
  });
  await call.requestCallReply({character:{id:"keith",name:"Keith"},sessionId:"test",turns:[],mode:"voice",trigger:"greeting",reserveRequest:()=>true});
  assert.match(prompt,/VISIBLE_FIXTURE/);
  assert.match(prompt,/fixture-language/);
  assert.doesNotMatch(prompt,/PRIVATE_FIXTURE/);
  assert.deepEqual(kv.get("safehouse-msg-hidden-v1"),{old:true});
});

test("world edits sync only authorised settings and language, and retain last success on failure", async () => {
  const kv = new Map();
  const settings = {timeMode:"off",longDistanceEnabled:false,customApiKey:"private",charVirtualPlace:"previous place"};
  let status = 200;
  const calls = [];
  const mod = await loadTsModule("lib/cloud-sync.ts", {
    "follow-up-service": {}, "chat-db": {}, "settings-storage": {}, "api-helpers": {},
    "cloud-config": {loadNotifyCloudConfig:()=>({relayUrl:"http://local.invalid",syncEnabled:true,relayToken:"fixture"})},
    "background-activity-config": {loadBgActivityConfig:()=>({enabled:true,characters:[{characterId:"A"}]})},
    "chat-settings/store": {loadChatSettings:()=>settings},
    "character-storage": {loadCharacters:()=>[{id:"A",persona:"private"}]},
    "chat-storage": {loadChatAppSettings:()=>({}),createOrGetSession:id=>({id})},
    "chat-auto-translate": {}, "chat-language": {getChatLanguagePrompt:()=>"English"},
    "kv-store": {createKvStore:(key,initial)=>({load:()=>kv.get(key)??initial,save:val=>kv.set(key,val)})},
    "native-http": {httpFetch:async(url,init)=>{
      calls.push({url,...init});
      return {status,ok:status===200,json:async()=>({ok:true,capabilities:["world-v1"]})};
    }},
  });
  async function sync() {
    mod.scheduleWorldSync("A",true);
    for (let i=0; i<50 && mod.worldSyncStatus("A").pending; i++) await new Promise(r=>setTimeout(r,5));
  }
  mod.scheduleWorldSync("B",true);
  await sync();
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,"http://local.invalid/sync/world");
  assert.equal(calls[0].headers.Authorization,"Bearer fixture");
  assert.deepEqual(Object.keys(JSON.parse(calls[0].body)).sort(),["characterId","languagePrompt","world"]);
  assert.doesNotMatch(calls[0].body,/private|previous place|fixture/);
  assert.match(calls[0].body,/English/);
  const success = mod.worldSyncStatus("A").successAt;
  assert.ok(success);
  status = 404;
  await sync();
  assert.match(mod.worldSyncStatus("A").error,/升级/);
  assert.equal(mod.worldSyncStatus("A").successAt,success);
});

test("world settings share a fixed instant, isolate characters and disable all clock macros", async () => {
  const userCity = {label:"海港 · 东区", zone:"Asia/Shanghai", lat:34.25746, lon:108.9323};
  const charCity = {label:"旧城 · 西区", zone:"Europe/London", lat:51.51, lon:-0.13};
  const data = {
    timeMode:"real", longDistanceEnabled:true, weatherOnlyNoTimezone:false,
    userVirtualPlace:"海岛", charVirtualPlace:"小屋", userCity, charCity, customApiKey:"private",
  };
  const w = await loadTsModule("features/chat-settings/world.ts", {
    "./store": {loadChatSettings:id => id === "A" ? data : {timeMode:"off"}},
    "native-http": {httpFetch:async()=>{ throw new Error("offline"); }},
    "kv-store": {createKvStore:()=>({load:()=>({})})},
  });
  const winter = new Date("2026-12-31T17:15:00Z");
  const real = w.chatWorld({id:"A"}, true, winter);
  assert.match(real.time.systemTime,/2027年1月1日01:15/);
  assert.match(real.time.characterTime,/2026年12月31日17:15/);
  assert.match(real.places,/海岛.*天气暂不可用/);
  assert.doesNotMatch(real.places,/旧城|晴/);
  assert.equal(w.chatWorld({id:"B"}).places,"");
  const disabled = w.worldSettings({...data,longDistanceEnabled:false});
  assert.equal(disabled.character,undefined);
  assert.equal(disabled.user,undefined);
  const shared = w.worldSettings({...data,weatherOnlyNoTimezone:true});
  assert.equal(shared.characterZone,shared.userZone);
  assert.equal(shared.user.lat,34.26);
  assert.equal(shared.character.lat,51.51);
  assert.doesNotMatch(JSON.stringify(shared), /private|旧城/);
  const fixed = w.worldSettings({...data,timeMode:"custom",customTimeText:"2026-07-01T01:00"});
  assert.equal(w.worldClock(fixed, winter).characterTime,"2026年6月30日18:00");
  assert.equal(w.worldSettings({...data,timeMode:"custom",customTimeText:"invalid"}).mode,"off");
  const macros = await loadTsModule("lib/macro-engine.ts",{"character-storage":{loadCharacters:()=>[]}});
  const engine = new macros.MacroEngine("A","B");
  Object.assign(engine,w.worldClock(fixed,winter));
  assert.equal(engine.expand("{{timestamp:YYYY-MM-DD HH:mm}}"),"2026-07-01 01:00");
  Object.assign(engine,w.chatWorld({id:"A"},false,winter).time);
  assert.equal(macros.postProcessTrim(engine.expand("{{time}}{{weekday}}{{timeContext}}{{timestamp}}{{timestamp:HH:mm}}{{characterTime}}{{systemTimeZone}}")), "");
});

test("weather coalesces city requests, validates input and permits retry after a failed refresh", async () => {
  let calls=0, state={}, failed=false;
  const mod=await loadTsModule("features/chat-settings/weather.ts", {
    "core/kv-store": {createKvStore:()=>({load:()=>state,update:fn=>{state=fn(state);}})},
    "native-http": {httpFetch:async url=>{
      assert.match(url,/^https:\/\/api\.open-meteo\.com\//);
      calls++;
      return {ok:true,json:async()=>({current:{time:Math.floor(Date.now()/1000),temperature_2m:failed?null:0,weather_code:3}})};
    }},
  });
  const city={label:"city",zone:"Europe/London",lat:51.51,lon:-0.13};
  const [a,b]=await Promise.all([mod.refreshWeather(city),mod.refreshWeather({...city})]);
  assert.equal(a,b);
  assert.equal(a.tempC,0);
  assert.equal(a.condition,"阴");
  await mod.refreshWeather(city);
  assert.equal(calls,1);
  failed=true;
  await assert.rejects(mod.refreshWeather(city,true),/有效温度/);
  assert.equal(mod.cachedWeather(city),a);
  failed=false;
  await mod.refreshWeather(city,true);
  assert.equal(calls,3);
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

test("call-recovery-store saves, keeps all turns, loads and clears interrupted snapshots", async () => {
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
  assert.equal(loaded.turns.length, 35);
  assert.equal(loaded.turns[0].id, "t_0");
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
    "kv-db": {},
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
    "@/lib/settings-storage": {},
    "@/lib/roster-relations-store": {},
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

test("couple-space computes live task counts, builds prompt summary, and unlocks achievements cleanly", async () => {
  const storeMap = new Map();
  const events = [];
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const nowIso = today.toISOString();

  const cs = await loadTsModule("features/couple-space/storage.ts", {
    "@/lib/kv-db": {
      kvGet: (k) => storeMap.get(k) ?? null,
      kvSet: (k, v) => storeMap.set(k, v),
    },
    "@/lib/core/event-bus": {
      emitAppEvent: (name, detail) => events.push({ name, detail }),
    },
    "@/lib/character-storage": {
      loadCharacters: () => [{ id: "char_keith", name: "Keith", persona: "冷静会计" }],
    },
    "@/lib/chat-storage": {
      loadChatSessions: () => [{ id: "s_k", isGroup: false, contactId: "char_keith" }],
      loadChatMessages: () => [
        { id: "m1", role: "user", content: "早安！", createdAt: nowIso },
        { id: "m2", role: "assistant", content: "晚安", createdAt: nowIso },
        { id: "m3", role: "user", content: "", mediaType: "image", createdAt: nowIso },
      ],
    },
    "@/lib/settings-storage": {
      loadApiConfigs: () => [],
      loadBindingConfig: () => ({}),
      resolveBinding: () => ({}),
    },
    "@/lib/chat-engine": { sendLLMRequest: async () => "" },
    "@/features/phone-call/call-history-store": {
      loadCallHistory: () => [{ id: "c1", mode: "video", endedBy: "user", createdAt: nowIso }],
    },
  });

  cs.addAnniversaryItem("char_keith", { title: "初次相遇", date: todayStr, repeatYearly: true });
  cs.unlockStoryAchievement("char_keith", "深夜长谈", "聊到凌晨三点");
  const rec = cs.loadCoupleSpace("char_keith");
  assert.equal(rec.anniversaries.length, 1);
  assert.equal(rec.storyAchievements.length, 1);
  assert.equal(events.filter((e) => e.name === "safehouse-achievement-unlocked").length, 1);

  const live = cs.computeLiveFixedTaskCounts("char_keith", rec);
  assert.equal(live.chat_20, 3);
  assert.equal(live.morning, 1);
  assert.equal(live.goodnight, 1);
  assert.equal(live.photo, 1);
  assert.equal(live.video_week, 1);
  assert.equal(live.call_3_week, 1);
  assert.equal(live.story_3, 1);

  const summary = cs.buildCoupleSpacePromptSummary("char_keith");
  assert.match(summary, /初次相遇/);
  assert.match(summary, /今天就是特殊日子/);
});

test("phone emoji confirms only one saved delivery from an explicit current request", async () => {
  const {resolveCallChatReply: reply} = await loadTsModule("features/phone-call/call-chat.ts");
  const sent = [];
  const send = async emoji => { sent.push(emoji); return true; };
  const text = "发了[CHAT_EMOJI:😊][CHAT_EMOJI:😃]";
  assert.equal(await reply(text, "给我发个表情", send), "发了");
  for (const user of ["", "别给我发表情", "说说天气"]) await reply(text, user, send);
  await reply("[CHAT_EMOJI:hello]", "给我发个表情", send);
  assert.deepEqual(sent, ["😊"]);
  assert.doesNotMatch(await reply(text, "发个表情", async () => false), /发了/);
  assert.doesNotMatch(await reply("发了", "发个表情", send), /发了/);
  assert.match(await reply("我刚刚给你发了个大拇指。", "你能给我聊天里发一个表情吗", send), /发了/);
  assert.deepEqual(sent, ["😊", "👍"]);
  assert.equal(await reply("你好", "你好", send), "你好");
});

test("phone archive waits for both stores, honors scope, and leaves manual notes alone", async () => {
  let saved = false, cleared = 0, writes = 0, pending = 0, notes = 0;
  const snapshot = {characterId:"c", updatedAt:"now"};
  const record = { id:"id", sessionId:"s", characterId:"c", createdAt:"2026-12-26", endedBy:"user",
    turns:[{role:"user",text:"测试"}] };
  let current = record;
  const {finishArchive, summarizeArchive} = await loadTsModule("features/phone-call/finish-archive.ts", {
    "chat-db":{chatDb:{messages:{bulkGet:async () => [saved ? {} : undefined]}}},
    "chat-storage":{loadChatSessions:()=>[{id:"s",contactId:"c"}]},
    "archive":{archiveCall:()=>[{id:"msg",callHistoryId:"id"}]},
    "call-history-store":{persistCallHistory:async()=>{},getCallHistoryById:()=>current, loadCallHistory:()=>[record],
      updateCallHistorySummary:()=>{notes++}},
    "call-recovery-store":{loadActiveCallSnapshot:()=>snapshot,clearActiveCallSnapshot:()=>{cleared++}},
    "call-summary-service":{generateCallSummary:async()=>({summary:"测试总结"})},
    "tool-executor":{executeToolCalls:async ([call],ctx)=>{
      writes++;
      assert.equal(call.name,"写入记忆");
      assert.equal(ctx.requestId,"id");
      return [{pendingApproval:true}];
    }},
  });
  await assert.rejects(finishArchive(record));
  assert.equal(cleared,0);
  saved = true;
  await finishArchive(record);
  assert.equal(cleared,1);
  const callback = ([result])=>{if(result.pendingApproval)pending++};
  for (const scope of ["isolated","readonly",undefined]) await summarizeArchive(record,"用户",scope,callback);
  assert.equal(writes,0);
  await summarizeArchive(record,"用户","main",callback);
  assert.equal(pending,1);
  current = {...record,summary:"手写"};
  await summarizeArchive(record,"用户","main",callback);
  await summarizeArchive({...record,endedBy:"declined"},"用户","main",callback);
  assert.equal(writes,1);
  assert.equal(notes,4);
});

test("archiving a partial recovery reuses the existing card", async () => {
  const card = {id:"card", role:"system", callHistoryId:"r"};
  const {archiveCall} = await loadTsModule("features/phone-call/archive.ts", {
    "call-history-store":{appendCallHistory:()=>assert.fail("duplicate history")},
    "chat-storage":{loadChatMessages:()=>[card],pushChatMessage:m=>m},
  });
  const entries = archiveCall({mode:"voice",sessionId:"s",durationSec:5,endedBy:"user",
    turns:[{id:"1",role:"user",text:"你好"}]}, {id:"r"});
  assert.equal(entries[0], card);
  assert.equal(entries[1].mediaType, "tool_result");
});

test("delayed replies require a new send and cancel when manual generation begins", async () => {
  const old = globalThis.window;
  const timers = new Map();
  let cleanup, count = 0, id = 0;
  const last = {id:"m",sessionId:"s",role:"user"};
  const {useDelayedReply} = await loadTsModule("components/chat/use-delayed-reply.ts", {
    "react":{useRef:current=>({current}),useEffect:fn=>{cleanup=fn()}},
    "chat-storage":{loadChatMessages:()=>[last]},
    "chat-settings/store":{loadChatSettings:()=>({delayedAutoReply:true})},
    "event-bus":{onAppEvent:()=>()=>{}},
  });
  try {
    globalThis.window = {setTimeout:fn=>{timers.set(++id,fn);return id},clearTimeout:key=>timers.delete(key)};
    const mount = busy=>useDelayedReply({id:"s",contactId:"c"},busy,async()=>{count++},{current:false});
    const send = mount(false);
    assert.equal(timers.size,0);
    send(last);
    send(last);
    assert.equal(timers.size,1);
    cleanup();
    mount(true);
    cleanup();
    const next = mount(false);
    assert.equal(timers.size,0);
    next(last);
    await [...timers.values()][0]();
    assert.equal(count,1);
  } finally {
    cleanup?.();
    if (old === undefined) delete globalThis.window;
    else globalThis.window = old;
  }
});

test("calendar writes to the user's visible plan, keeps character plans separate and preserves mood notes", async () => {
  const kv = new Map();
  const previous = globalThis.window;
  const events = [];
  let enabled = true;
  const stubs = {
    "kv-db":{kvGet:key=>kv.get(key),kvSet:(key,value)=>kv.set(key,value),registerKvMigration:()=>{}},
    "character-storage":{loadCharacters:()=>[{id:"c",name:"小周"}]},
    "character-time":{},
    "@/lib/life-hub/storage":{LIFE_HUB_UPDATED_EVENT:"life",nowHHMM:()=>"17:00"},
    "./life-hub/storage":{}, "./storage":{LIFE_HUB_UPDATED_EVENT:"life"},
    "tool-shared":{cleanToolString:(s,n)=>String(s??"").trim().slice(0,n)},
    "internal-capability-storage":{getInternalCapability:()=>({enabled,mode:"auto"})},
  };
  const {CALENDAR_TOOLS} = await loadTsModule("features/calendar/tools.ts",stubs);
  const {loadOwnerCalendarPlans} = await loadTsModule("lib/calendar-storage.ts",stubs);
  const mood = await loadTsModule("lib/life-hub/day-mood-store.ts",stubs);
  const run=(name,args,isGroup=false)=>CALENDAR_TOOLS.find(t=>t.name===name)
    .handler({name,arguments:args},{characterId:"c",isGroup});
  const date = "2026-12-27";
  try {
    globalThis.window = {dispatchEvent:e=>events.push(e.type)};
    const item = {date,owner:"user",startTime:"20:00",title:"画画课"};
    assert.equal((await run("添加日程",item)).success,true);
    const saved = loadOwnerCalendarPlans("user","self")[0].items[0];
    assert.equal(saved.title,item.title);
    assert.equal(saved.endTime,"21:00");
    assert.equal(loadOwnerCalendarPlans("character","c").length,0);
    assert.equal((await run("添加日程",{...item,owner:"character"})).success,true);
    assert.equal(loadOwnerCalendarPlans("character","c").length,1);
    assert.equal((await run("添加日程",item,true)).success,false);
    mood.upsertDayMood(date,{userNote:"用户自己的文字"});
    assert.equal((await run("记录心情",{date,text:"开心"})).success,true);
    assert.equal(mood.loadAllDayMoods()[date].charNote,"开心");
    assert.equal(mood.loadAllDayMoods()[date].userNote,"用户自己的文字");
    assert.ok(events.includes("life"));
    enabled = false;
    assert.equal((await run("记录心情",{date,text:"禁止"})).success,false);
    assert.equal(mood.loadAllDayMoods()[date].charNote,"开心");
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test("call actions deliver files and restrict MCP by character, mode, turn and live settings", async () => {
  let enabled = true;
  const executed = [];
  const mod = await loadTsModule("features/phone-call/call-tools.ts", {
    "tool-storage":{
      getEnabledTools:()=>[
        {source:"internal",sourceId:"file",name:"发送文件"},
        {source:"mcp_server",sourceId:"svc",mcpTools:[{name:"查询天气"}]},
        {source:"mcp_server",sourceId:"private",mcpTools:[{name:"私有"}]},
      ],
      loadMcpServers:()=>[{id:"svc",enabled,scope:"characters",allowedCharacterIds:["c"]},
        {id:"private",enabled:true,mode:"memory"}],
    },
    "tool-registry":{listRegisteredTools:()=>[{name:"发送文件",effect:"write"}]},
    "app-permissions":{isAppToolEffectAllowed:()=>true},
    "internal-capability-storage":{SEND_FILE_CAPABILITY_ID:"file",getInternalCapability:()=>({}),getInternalCapabilitySubToolDefinitions:()=>[]},
    "tool-executor":{
      parseToolCalls:name=>({toolCalls:name.split(",").map(name=>({name,args:{content:"demo"}}))}),
      executeToolCalls:async ([call],ctx,server)=>{
        executed.push([call.name,server]);
        return [server ? {success:true,data:"晴"} : {success:true,mediaAttachments:[{type:"file",url:"blob:test"}]}];
      },
    },
  });
  const ctx={sessionId:"s",characterId:"c",turnId:"t",signal:new AbortController().signal,
    speakResult:async data=>data,deliver:async file=>file.url==="blob:test"};
  assert.doesNotMatch(mod.callToolPrompt("c"),/私有/);
  assert.doesNotMatch(mod.callToolPrompt("other"),/查询天气/);
  assert.match(await mod.handleCallAction("发送文件",ctx),/发到聊天/);
  assert.equal(await mod.handleCallAction("查询天气",ctx),"晴");
  for (const trigger of ["greeting", "silence"]) {
    assert.match(mod.callToolPrompt("c",trigger), /查询天气/);
    executed.length = 0;
    const reply = await mod.handleCallAction("发送文件,查询天气,发送文件,查询天气",{...ctx,turnId:trigger});
    assert.match(reply,/前三项/);
    assert.deepEqual(executed,[["发送文件",undefined],["查询天气","svc"],["发送文件",undefined]]);
  }
  executed.length = 0;
  await mod.handleCallAction("查询天气",{...ctx,turnId:undefined});
  enabled=false;
  await mod.handleCallAction("查询天气",ctx);
  assert.deepEqual(executed,[]);
});

test("proactive tool output persists attachments and approvals once and respects cancellation", async () => {
  const saved = [];
  const { backgroundToolOutput } = await loadTsModule("lib/background-tool-output.ts", {
    "chat-storage": { pushChatMessage: m => { saved.push(m); return m; } },
  });
  const prev = globalThis.window;
  globalThis.window = {dispatchEvent() {}};
  try {
    const ctrl = new AbortController();
    const emit = backgroundToolOutput({id:"s"},ctrl.signal);
    const results = [{mediaAttachments:[{type:"file",url:"blob:test"}]},
      {pendingApproval:true,pendingRequest:{characterId:"c",content:"demo"}}];
    emit(results,[],{toolExecutionId:"one"});
    emit(results,[],{toolExecutionId:"one"});
    ctrl.abort();
    emit(results,[],{toolExecutionId:"two"});
    assert.deepEqual(saved.map(m=>m.mediaType),["media_file","memory_write_request"]);
    assert.equal(saved[1].mediaData.memoryRequestStatus,"pending");
  } finally { globalThis.window = prev; }
});
