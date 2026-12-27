import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import "fake-indexeddb/auto";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
async function load(contents, stubs = {}) {
  const result = await build({
    stdin: { contents, resolveDir: root, loader: "ts" },
    format: "cjs",
    platform: "node",
    bundle: true,
    packages: "external",
    write: false,
    jsx: "automatic",
    alias: { "@": root },
    plugins: [
      {
        name: "fixtures",
        setup(b) {
          b.onResolve({ filter: /.*/ }, (a) => {
            const key = Object.keys(stubs).find((k) => a.path === k || a.path.endsWith("/" + k));
            if (key) return { path: key, namespace: "mock" };
          });
          b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
            contents: "module.exports=fixtures[" + JSON.stringify(args.path) + "]",
          }));
        },
      },
    ],
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", "fixtures", result.outputFiles[0].text)(
    mod,
    mod.exports,
    createRequire(import.meta.url),
    stubs,
  );
  return mod.exports;
}
const direct = { id: "p", contactId: "a" },
  group = { id: "g", isGroup: true, participantIds: ["a"], groupName: "小组" };
const all = [direct, group, { id: "other", contactId: "b" }];
test("offline commit → local extraction → next turn, scoped, disabled, replay and recall", async () => {
  const m = await load('export * from "@/lib/chat-db";export * from "@/features/memory/local"', {
    "memory-storage": {
      loadMemoryConfig: () => ({ autoSummarizeEnabled: true, summarizationEventInterval: 2 }),
    },
    "./sync": { syncNote: async () => {} },
    "chat-history/index": {},
  });
  const db = m.chatDb;
  try {
    await db.sessions.bulkPut(all);
    const msg = (id, sessionId, role, content) => ({
      id,
      sessionId,
      role,
      content,
      createdAt: new Date().toISOString(),
      status: "sent",
    });
    const one = msg("m1", "p", "user", "记住周四画画"),
      two = msg("m2", "p", "assistant", "好呀");
    await m.dbBulkPutMessages([one]);
    assert.equal(await m.localPrompt(direct, all), "");
    await m.dbBulkPutMessages([two]);
    await m.organize("p");
    assert.equal(await db.localNotes.count(), 1);
    db.close();
    await db.open();
    assert.match(await m.localPrompt(direct, all), /周四画画/);
    assert.equal(await m.localPrompt(group, all), "");
    assert.match(await m.localPrompt({ ...group, groupLinks: { shareMemory: true } }, all), /周四画画/);
    await m.dbBulkPutMessages([one, two]);
    assert.equal(await db.noteQueue.count(), 0);
    await m.dbBulkPutMessages([msg("g1", "g", "user", "小组聚会"), msg("g2", "g", "assistant", "周日")]);
    assert.match(await m.localPrompt(group, all), /小组聚会/);
    assert.doesNotMatch(await m.localPrompt(direct, all), /小组聚会/);
    assert.equal(await m.localPrompt({ ...direct, isIsolatedBranch: true }, all), "");
    await db.localNotes.where("sessionId").equals("p").modify({ disabled: true });
    assert.equal(await m.localPrompt(direct, all), "");
    await db.localNotes.where("sessionId").equals("p").modify({ disabled: false });
    await db.messages.update("m1", { isRetracted: true });
    assert.equal(await m.localPrompt(direct, all), "");
  } finally {
    await db.delete();
  }
});
test("links need the specific direction, membership and a live permission", async () => {
  let sent = [],
    request = "去群里聊一下";
  const source = { ...group, groupLinks: {} };
  const m = await load('export * from "@/features/group-chat/links"', {
    "chat-storage": {
      loadChatSessions: () => [source, direct],
      loadChatMessages: () => [{ role: "user", content: request }],
      persistCloudChatMessage: async (x) => {
        sent.push(x);
        return { message: { status: "sent" }, inserted: true };
      },
    },
    "character-storage": { loadCharacters: () => [{ id: "a", name: "甲" }] },
    "quiet-hours": { isWithinQuietHours: () => false },
    "group-admin": { isGroupMuted: () => false },
  });
  const run = (isGroup) =>
    m.linkTool.handler(
      { name: "跨会话发言", arguments: { groupId: "g", text: "周末去哪儿？" } },
      { sessionId: isGroup ? "g" : "p", characterId: "a", requestId: "abc", isGroup },
    );
  const prev = globalThis.window;
  globalThis.window = new EventTarget();
  try {
    assert.equal((await run(true)).success, false);
    source.groupLinks.toPrivate = true;
    assert.equal((await run(true)).success, true);
    assert.equal((await run(false)).success, false);
    source.groupLinks.toGroup = true;
    assert.equal((await run(false)).success, true);
    for (request of ["我今天在群里发了好多消息", "别去群里发消息", "群里有人吗？"]) {
      assert.equal((await run(false)).success, false);
    }
    source.participantIds = [];
    assert.equal((await run(true)).success, false);
    assert.deepEqual(
      sent.map((x) => x.sessionId),
      ["p", "g"],
    );
  } finally {
    globalThis.window = prev;
  }
});
test("listen together switches actual bridge state; refuses blocked playback and unauthorized requests", async () => {
  let track = "A",
    allowed = true,
    playing = true;
  const bridge = {
    switchTrack: async () => {
      if (playing) track = "B";
      return playing;
    },
    getState: () => ({
      currentTrack: { title: track, id: track },
      isPlaying: playing,
      currentTime: 1,
      duration: 5,
      queue: [],
    }),
    playByQuery: async () => ({ ok: false, message: "无音源" }),
  };
  const m = await load('export * from "@/features/music/tools";export * from "@/lib/listen-together"', {
    "music-control-bridge": { getMusicControlBridge: () => bridge },
    "chat-settings/store": { loadChatSettings: () => ({ allowCharChangeSong: allowed }) },
    "internal-capability-storage": { getInternalCapability: () => ({ enabled: true, mode: "on" }) },
    "music-service": {},
    "music-storage": {},
    "tool-registry": {},
    "tool-shared": { cleanToolString: (x) => String(x || ""), truncate: (s) => s },
    "kv-db": { kvGet: () => null, kvSet() {}, registerKvMigration() {} },
  });
  const run = (name, args) =>
    m.MUSIC_TOOLS.find((t) => t.name === name).handler({ name, arguments: args }, { characterId: "a" });
  assert.equal((await run("切换音乐", { action: "next" })).success, true);
  assert.equal(track, "B");
  const before = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) =>
        k.includes("session") ? JSON.stringify({ characterId: "a", startedAt: Date.now() }) : null,
    },
  };
  try {
    assert.match(m.buildListenTogetherPromptHint("a"), /《B》.*[\s\S]*播放中/);
    assert.equal(m.buildListenTogetherPromptHint("b"), null);
    playing = false;
    assert.match(m.buildListenTogetherPromptHint("a"), /已暂停/);
  } finally {
    globalThis.window = before;
  }
  playing = false;
  assert.equal((await run("切换音乐", { action: "next" })).success, false);
  assert.equal((await run("播放音乐", { query: "test" })).success, false);
  allowed = false;
  playing = true;
  track = "A";
  assert.equal((await run("切换音乐", { action: "next" })).success, false);
  assert.equal(track, "A");
});
test("book pages and notes persist, read context stays private, removal cleans the registry", async () => {
  const data = new Map();
  const m = await load(
    'export * from "@/features/reader";export * from "@/features/reader/import";export * from "@/features/reader/store";export * from "@/lib/core/app-registry";export * from "@/lib/core/app-chat-context";export * from "@/lib/core/tool-registry";export * from "@/lib/desktop-config"',
    {
      "kv-db": { kvGet: (k) => data.get(k), kvSet: (k, v) => data.set(k, v), registerKvMigration() {} },
      "./Reader": {},
      "character-storage": {},
      "settings-storage": {},
      "api-helpers": {},
    },
  );
  assert.deepEqual(m.splitPages("# One\nabc\n# Two\ndef"), ["# One\nabc", "# Two\ndef"]);
  const b = { id: "book", title: "示例", page: 0, count: 1, actor: "a" };
  try {
    m.reader.register();
    assert.ok(m.ICONS[m.id]);
    assert.equal(m.getRegisteredApp(m.id).importText, m.importStory);
    await m.db.books.put(b);
    m.current.save({ ...b, passage: "虚构段落" });
    assert.equal(m.snapshot("b"), null);
    assert.equal(m.snapshot("a").passage, "虚构段落");
    await m.addNote({ book: b.id, page: 0, actor: "a", text: "批注", time: 1, kind: "批注" });
    await assert.rejects(m.addNote({ book: b.id, page: 1, actor: "a", text: "错页" }));
    assert.equal(await m.db.notes.count(), 1);
    m.reader.unregister();
    assert.equal(m.getRegisteredApp(m.id), undefined);
    assert.equal(m.ICONS[m.id], undefined);
    assert.ok(!m.listRegisteredTools().some((t) => t.ownerFeature === m.id));
  } finally {
    await m.db.delete();
  }
});

test("three bonds preserve independent settings, diaries, tools and disabled state", async () => {
  const data = new Map();
  const m = await load(
    'export * from "@/features/couple-space/storage";export * from "@/features/couple-space/tools";export * from "@/features/couple-space/chat-context"',
    {
      "kv-db": { kvGet: (k) => data.get(k), kvSet: (k, v) => data.set(k, v) },
      "character-storage": { loadCharacters: () => [] },
      "chat-storage": { loadChatSessions: () => [] },
      "settings-storage": {},
      "chat-engine": {},
      "call-history-store": {},
    },
  );
  const active = () => m.COUPLE_SPACE_CHAT_CONTEXT.getSnapshot({ characterId: "actor" })?.promptBlock;
  assert.equal(active(), undefined);
  for (const kind of ["恋爱", "友情", "亲情"]) {
    m.switchBond("actor", kind);
    assert.equal(m.loadCoupleSpace("actor").diaries.length, 0);
    m.updateCoupleSpace("actor", (r) => ({
      ...r,
      diaries: [{ author: "user", date: "2026-01-01", content: "日记" + kind }],
    }));
    assert.match(active(), new RegExp("日记" + kind));
  }
  m.switchBond("actor", "友情");
  assert.doesNotMatch(active(), /日记恋爱|日记亲情/);
  const tool = m.COUPLE_SPACE_TOOLS[0];
  const run = () =>
    tool.handler(
      { name: tool.name, arguments: { title: "测试日", date: "2026-02-03" } },
      { characterId: "actor" },
    );
  assert.equal((await run()).success, true);
  assert.equal(m.loadCoupleSpace("actor").anniversaries.length, 1);
  m.switchBond("actor", "友情", true);
  assert.equal(active(), undefined);
  assert.equal((await run()).success, false);
  m.switchBond("actor", "亲情");
  assert.equal(m.loadCoupleSpace("actor").anniversaries.length, 0);
});
test("optional black box sync validates acknowledgements and retries with the original id", async () => {
  let allowed = true,
    requests = [];
  const config = {
    id: "demo",
    enabled: true,
    mode: "memory",
    autoSaveSummary: true,
    discoveredTools: [{ name: "record_memory" }],
  };
  const m = await load('export * from "@/features/memory/sync";export * from "@/lib/chat-db"', {
    "tool-storage": { loadMcpServers: () => [config] },
    "tools/mcp-client": {
      executeMcpTool: async (_, name, args) => {
        requests.push(args.request_id);
        return requests.length === 1
          ? { success: false }
          : { success: true, data: JSON.stringify({ id: "stored" }) };
      },
    },
    "core/app-permissions": { isAppToolEffectAllowed: () => allowed },
    "core/kv-store": { createKvStore: () => ({ load: () => ({ a: "demo" }) }) },
    "memory-storage": {},
    "chat-history/index": {},
  });
  const db = m.chatDb,
    note = { id: "excerpt:test", sessionId: "p", sources: ["source"], text: "虚构示例" };
  try {
    await db.sessions.put(direct);
    await db.messages.put({ id: "source", sessionId: "p", role: "user", status: "sent", content: note.text });
    await db.localNotes.put(note);
    await m.syncNote(note);
    assert.match((await db.localNotes.get(note.id)).syncError, /MCP/);
    allowed = false;
    await m.syncNote(note);
    assert.equal(requests.length, 1);
    allowed = true;
    await m.syncNote(note);
    await m.syncNote(note);
    assert.equal((await db.localNotes.get(note.id)).receipt, "stored");
    assert.deepEqual(requests, ["excerpt:test-0", "excerpt:test-0"]);
  } finally {
    await db.delete();
  }
});

test("legacy keyboard flags are discarded from settings and presets", async () => {
  const data = { keyboardDeleteSense: true, keyboardDeleteThreshold: 9, lockedSessionIds: ["s"] };
  const m = await load('export * from "@/features/chat-settings/store"', {
    "kv-store": { createKvStore: () => ({ load: () => ({ a: data, presets: [{ data }] }) }) },
    "event-bus": {},
    "chat-history/model": { DEFAULT_SHIP_THRESHOLD: 100 },
  });
  for (const value of [m.loadChatSettings("a"), m.loadChatSettingsUiState().presets[0].data]) {
    assert.equal("keyboardDeleteSense" in value, false);
    assert.equal("keyboardDeleteThreshold" in value, false);
    assert.deepEqual(value.lockedSessionIds, ["s"]);
  }
});

test("chat notice preferences unify personal and character favorites and keep errors and approvals", async () => {
  const { noticeKind } = await load('export * from "@/features/message-actions/notices"', {
    "kv-store": { createKvStore: () => ({}) },
  });
  const kind = (content, mediaType) => noticeKind({ content, role: "system", mediaType });
  assert.equal(kind("你收藏了 甲 的一条心声"), "thought");
  assert.equal(kind("你收藏了 甲 的一条消息"), "favorite");
  assert.equal(kind("甲 收藏了你的一条消息"), "favorite");
  assert.equal(kind("执行成功", "tool_notice"), "tools");
  assert.equal(kind("执行失败", "tool_notice"), undefined);
  assert.equal(kind("写入", "memory_write_request"), undefined);
  assert.equal(kind("通话结束"), undefined);
  assert.equal(noticeKind({ role: "user", content: "你收藏了 甲 的一条心声" }), undefined);
});

test("editing a bubble and its thought keeps siblings and other chats intact after saving", async () => {
  const now = new Date().toISOString();
  const items = ["first", "second", "other"].map((content, i) => ({
    id: String(i),
    createdAt: now,
    order: i + 1,
    role: "assistant",
    responseBatchId: "batch",
    rawResponseText: "original",
    sessionId: i === 2 ? "b" : "a",
    innerMonologue: i ? undefined : "thought",
    content,
  }));
  const db = new Map(items.map((v) => [v.id, v]));
  const nop = () => {};
  const m = await load('export {hydrateChatStorage,editBubble,loadChatMessages} from "@/lib/chat-storage"', {
    "chat-db": {
      initChatDb: async () => ({ messages: items.slice(), contacts: [], sessions: [] }),
      dbPutMessages: (rows) => rows.forEach((v) => db.set(v.id, v)),
      dbReplaceContacts: nop,
      dbReplaceSessions: nop,
    },
    "kv-db": { kvGet: () => null, registerKvMigration: nop, kvSet: nop },
    "character-storage": { loadCharacters: () => [] },
    "settings-storage": {},
    "character-tier": {},
    "rich-message-parser": {},
    "stickers/policy": {},
    "text-tool-protocol": {},
    "chat-avatar-intent": {},
    "text-similarity": {},
  });
  const before = globalThis.window;
  try {
    globalThis.window = new EventTarget();
    await m.hydrateChatStorage();
    assert.equal(m.editBubble("1", { content: "edited" }), true);
    assert.equal(db.get("0").content, "first");
    assert.equal(db.get("0").innerMonologue, "thought");
    assert.equal(db.get("0").rawResponseText, undefined);
    assert.equal(db.get("2").rawResponseText, "original");
    assert.equal(m.editBubble("0", { innerMonologue: undefined }), true);
    assert.equal(db.get("0").innerMonologue, undefined);
    assert.deepEqual(
      m.loadChatMessages("a").map((v) => v.content),
      ["first", "edited"],
    );
  } finally {
    globalThis.window = before;
  }
});

test("notice switches persist per character and never flow into group chats", async () => {
  const storage = new Map();
  const m = await load('export * from "@/features/chat-settings/store"', {
    "kv-db": {
      registerKvMigration: () => {},
      kvGet: (key) => storage.get(key),
      kvSet: (key, val) => storage.set(key, val),
    },
    "event-bus": { emitAppEvent: () => {} },
    "chat-history/model": { DEFAULT_SHIP_THRESHOLD: 100 },
  });
  const save = (id, notices) => m.saveChatSettings(id, { ...m.loadChatSettings(id), notices });
  save("alice", { thought: false });
  save("bob", { relation: false, poke: false });
  assert.deepEqual(m.loadChatSettings("alice").notices, { thought: false });
  assert.deepEqual(m.loadChatSettings("bob").notices, { relation: false });
  assert.equal(m.loadChatSettings("").notices, undefined);
  const order = m.loadChatSettingsUiState().sectionOrder;
  assert.deepEqual(order.slice(order.indexOf("phonePeek"), order.indexOf("mascot") + 1), [
    "phonePeek",
    "notices",
    "mascot",
  ]);
});

test("avatar notices only fire for visible changes in matching private chats", async () => {
  const chars = [{ id: "a", name: "甲", avatar: "one" }],
    user = { id: "u", avatarUrl: "old" },
    sent = [];
  const m = await load('export * from "@/features/message-actions/avatar-notices"', {
    "character-storage": { CHARACTERS_UPDATED_EVENT: "char", loadCharacters: () => chars },
    "settings-storage": {
      USER_IDENTITIES_UPDATED_EVENT: "user",
      loadUserIdentities: () => [user],
      resolveUserIdentity: () => user,
    },
    "chat-storage": {
      CHAT_APP_SETTINGS_UPDATED_EVENT: "settings",
      loadChatAppSettings: () => ({}),
      loadChatContacts: () => [],
      loadChatSessions: () => [direct, group, { id: "other", contactId: "b", userAvatarOverride: "own" }],
      pushChatMessage: (x) => sent.push(x),
    },
  });
  const before = globalThis.window;
  globalThis.window = new EventTarget();
  try {
    const stop = m.watchAvatarNotices();
    chars[0].avatar = "two";
    window.dispatchEvent(new Event("char"));
    window.dispatchEvent(new Event("char"));
    user.avatarUrl = "new";
    window.dispatchEvent(new Event("user"));
    stop();
    assert.deepEqual(
      sent.map((x) => [x.sessionId, x.content]),
      [
        ["p", "甲 更换了头像"],
        ["p", "你更换了头像"],
      ],
    );
  } finally {
    globalThis.window = before;
  }
});

test("relationship changes respect permission and only update the character's perspective", async () => {
  const writes = [],
    notices = [];
  let allowed = false;
  const m = await load('export * from "@/features/chat-settings/chat-settings-bridge"', {
    "prompt-pipeline": {},
    "mood-engine": {},
    "chat-storage": { pushChatMessage: (msg) => notices.push(msg) },
    "settings-storage": { resolveUserIdentity: () => ({ id: "mask" }) },
    "roster-relations-store": {
      getUserCharRelationPair: (_, id) => ({ userNodeId: id, charToUser: writes.at(-1)?.[2] }),
      setRosterRelationOrClear: (...args) => writes.push(args),
    },
    "./store": { loadChatSettings: () => ({ allowCharEditRelation: allowed }) },
  });
  const reply = () => m.extractAndApplyNicknameTag("a", "p", "甲", "好[RELATION]朋友[/RELATION]");
  assert.equal(reply(), "好");
  assert.equal(writes.length, 0);
  allowed = true;
  reply();
  reply();
  assert.deepEqual(writes, [["a", "mask", "朋友"]]);
  assert.deepEqual(
    notices.map((n) => n.noticeKind),
    ["relation"],
  );
});

test("world branch snapshots settings and versions without future memories or shared references", async () => {
  const m = await load('export * from "@/features/stories/store"');
  const cfg = {
    title: "海岸",
    actor: "a",
    name: "甲",
    me: "乙",
    background: "旧世界",
    persona: "船长",
    mine: "船员",
  };
  let s = m.create("world", cfg, "forbidden");
  assert.equal(s.session, undefined);
  s.memory = "初识";
  s = m.append(s, "assistant", "灯塔");
  s = m.choose(s, 0, 1, "灯塔亮了");
  s.turns[0].remembered = true;
  s = m.append({ ...s, memory: "未来事件", persona: "后来的人设" }, "user", "秘密");
  const branch = m.fork(s, 0);
  assert.equal(branch.persona, "船长");
  assert.equal(branch.memory, "初识");
  assert.equal(branch.turns.length, 1);
  assert.equal(branch.turns[0].versions.length, 2);
  assert.doesNotMatch(JSON.stringify(m.context(branch)), /未来事件|秘密|后来的人设/);
  branch.turns[0].versions[1] = "分支灯塔";
  assert.equal(m.text(s.turns[0]), "灯塔亮了");
  const saved = await m.save(branch);
  await assert.rejects(m.save(branch), /刷新/);
  assert.equal(await m.archives.meet.stories.get(saved.id), undefined);
  m.archives.world.close();
  await m.archives.world.open();
  const restored = await m.archives.world.stories.get(saved.id);
  assert.match(JSON.stringify(m.context(restored).固定片段), /分支灯塔/);
  for (let i = 0; i < 70; i++)
    restored.turns.push({ ...restored.turns[0], versions: ["平常的一天"], pick: 0, remembered: false });
  assert.match(JSON.stringify(m.context(m.append(restored, "user", "记得灯塔吗")).关联回忆), /灯塔/);
  await m.archives.world.delete();
  await m.archives.meet.delete();
});
test("world generation bypasses main chat and export makes an unshared copy of selected prose", async () => {
  const sent = [];
  const m = await load(
    'export * from "@/features/stories/store";export * from "@/features/stories/link";export * from "@/features/reader/store"',
    {
      "chat-storage": {
        loadChatSessions: () => {
          throw Error("main chat accessed");
        },
      },
      "character-storage": {},
      "settings-storage": {
        loadApiConfigs: () => [{ id: "a" }],
        resolveBinding: () => ({ apiConfigId: "a" }),
        loadBindingConfig: () => ({}),
      },
      "api-helpers": {
        simpleLLMCall: async (_, messages) => {
          sent.push(messages);
          return { content: "回应" };
        },
      },
      "app-navigation": {},
      "app-permissions": {},
      "kv-store": { createKvStore: () => ({}) },
    },
  );
  const s = m.append(
    m.create("world", {
      title: "试验",
      name: "甲",
      actor: "a",
      me: "我",
      mine: "秘密人设",
      background: "海边",
      persona: "船长",
    }),
    "user",
    "正文",
  );
  s.memory = "秘密记忆";
  await m.generate(s, "", new AbortController().signal);
  assert.match(JSON.stringify(sent), /秘密记忆/);
  await assert.rejects(m.finish(s));
  const book = await m.importStory(s.title, m.transcript(s));
  assert.equal(book.actor, "");
  const page = await m.db.pages.get([book.id, 0]);
  assert.equal(page.text, "我：正文");
  await m.db.delete();
});
test("story apps register and remove independently", async () => {
  const m = await load(
    'export * from "@/features/stories";export * from "@/lib/core/app-registry";export * from "@/lib/desktop-config"',
    {
      "./StoryApp": {},
      "kv-db": { kvGet: () => null, registerKvMigration: () => {} },
    },
  );
  m.worlds.register();
  m.meet.register();
  assert.equal(m.ICONS[m.meet.id].label, "线下");
  m.worlds.unregister();
  assert.equal(m.ICONS[m.worlds.id], undefined);
  assert.ok(m.getRegisteredApp(m.meet.id));
  m.meet.unregister();
  assert.ok(!m.PAGE_2_DEFAULT.includes(m.meet.id));
});

test("workshop removal unpins its child apps and preserves installed HTML for re-registration", async () => {
  const m = await load(
    'export * from "@/features/workshop";export * from "@/lib/core/app-registry";export * from "@/lib/desktop-config";export {default as Dexie} from "dexie"',
    { "kv-db": { kvGet: () => null, registerKvMigration: () => {} } },
  );
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  const fixture = new m.Dexie("SafehouseWorkshop");
  fixture.version(1).stores({ apps: "id" });
  try {
    await fixture.apps.put({ id: "demo", name: "示例", html: "<p>测试</p>", pin: true, script: false });
    for (let i = 0; i < 2; i++) {
      m.workshop.register();
      await m.hydrateRegisteredApps();
      assert.equal(m.ICONS["feature:html-demo"].label, "示例");
      m.workshop.unregister();
      assert.equal(m.getRegisteredApp("feature:html-demo"), undefined);
      assert.ok(!m.PAGE_2_DEFAULT.includes("feature:html-demo"));
    }
    assert.equal(await fixture.apps.count(), 1);
  } finally {
    await fixture.delete();
    globalThis.window = previous;
  }
});
