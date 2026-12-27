import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./load-feature.mjs";
test("raw tools never reach the model; actor identity is structured; cloud tools default off", async () => {
  const m = await load('export * from "@/features/memory/policy"');
  const server = { mode: "memory" };
  for (const name of ["search_memory", "read_memory", "record_memory", "other"])
    assert.equal(m.allowModelTool(server, name), false);
  const granted = { ...server, cloudMemorySearch: true, cloudMemoryWrite: true };
  for (const name of ["search_memory", "read_memory", "record_memory"])
    assert.ok(m.allowModelTool(granted, name));
  for (const mode of ["all", "tool", "memory"])
    for (const name of ["ingest_raw", "export_bundle", "import_bundle"])
      assert.equal(m.allowModelTool({ ...granted, mode }, name), false);
  assert.deepEqual(m.actorArguments({ _actor: "wrong" }, "a", "u"), {
    _actor: { characterId: "a", userId: "u" },
  });
});

test("phone upload: byte limits, dry-run, interrupted receipt, edits, lock and retry", async () => {
  const requests = [];
  const server = {
    id: "target",
    enabled: true,
    mode: "memory",
    discoveredTools: [{ name: "import_bundle" }],
  };
  let interrupt = true;
  const m = await load('export * from "@/features/memory/backup";export * from "@/lib/memory-storage"', {
    "tool-storage": { loadMcpServers: () => [server] },
    "kv-db": { registerKvMigration() {}, registerDynamicPrefix() {} },
    "app-permissions": { isAppToolEffectAllowed: () => true },
    "mcp-client": {
      executeMcpTool: async (dest, name, args) => {
        assert.equal(name, "import_bundle");
        assert.equal(dest.cacheResult, false);
        assert.ok(Buffer.byteLength(JSON.stringify(args)) <= 204800);
        requests.push(args);
        if (interrupt && args.cursor) throw Error("断开");
        return {
          success: true,
          data: JSON.stringify({
            added: args.records.length,
            updated: 0,
            skipped: 0,
            next_cursor: args.cursor + args.records.length,
            mapping: args.records.map((e, i) => ({
              local_id: e.id,
              memory_id: "mem-" + (i + 1),
              locked: e.id === "locked",
            })),
          }),
        };
      },
    },
  });
  const prev = globalThis.window;
  globalThis.window = { indexedDB };
  try {
    const now = "2026-01-01T00:00:00Z";
    const items = Array.from({ length: 101 }, (_, i) => ({
      id: "upload-" + i,
      characterId: "upload",
      type: "long_term",
      createdAt: now,
      updatedAt: now,
      content: "模拟" + i,
    }));
    const plan = (entries, range = "all") => m.planUpload(entries, "upload", "target", range, "2026-01-02");
    const send = (rows) => m.upload(rows, "upload", "target", new AbortController().signal, () => {});
    for (const item of items) await m.saveMemoryEntry(item);
    const rows = await plan([...items, { ...items[0], characterId: "other" }]);
    assert.equal(rows.length, 101);
    assert.equal(requests.length, 0);
    assert.equal((await plan(items, "since")).length, 0);
    await assert.rejects(send(rows), /断开/);
    const reload = () => m.loadMemoryEntries("upload");
    const retry = await plan(await reload());
    assert.equal(retry.length, 1);
    interrupt = false;
    await send(retry);
    assert.equal((await plan(await reload())).length, 0);
    const live = await reload();
    live[0].content += "修改";
    assert.equal((await plan(live)).length, 1);
    assert.equal((await plan(live, "new")).length, 0);
    const locked = { ...items[0], id: "locked" };
    await m.saveMemoryEntry(locked);
    await send(await plan([locked]));
    assert.equal((await plan(await reload())).length, 1);
    const large = await plan(items.slice(0, 3).map((row) => ({ ...row, content: "文".repeat(22000) })));
    assert.equal([...m.batches(large, "upload")].length, 3);
  } finally {
    globalThis.window = prev;
  }
});

test("local palace review and portable export never require a configured model", async () => {
  const writes = [];
  const m = await load(
    'export * from "@/lib/memory-palace/organizer";export * from "@/lib/memory-palace/transfer"',
    {
      "chat-storage": {
        loadChatSessions: () => [
          { id: "p", contactId: "a" },
          { id: "g", contactId: "a", isGroup: true },
        ],
        loadChatMessages: (id) => [
          { id, role: "user", content: "海边的灯塔", createdAt: "2026-01-02T12:00:00Z" },
        ],
      },
      "ai-history": { forModel: (rows) => rows },
      "kv-db": { kvGet: () => null, kvSet() {}, registerDynamicPrefix() {} },
      "memory-storage": { saveMemoryEntry: async (e) => writes.push(e) },
      "settings-storage": {},
      "mood-engine": { releaseDeepMoodsToArchive: () => 0 },
      "api-helpers": {
        simpleLLMCall() {
          throw Error("must stay local");
        },
      },
    },
  );
  const params = { characterId: "a", characterName: "甲", existingEntries: [] };
  const proposal = await m.proposeFirstPersonOrganize(params);
  assert.equal(proposal.newMemories.length, 1);
  await m.applyOrganizeProposal(proposal, []);
  const file = m.buildBlackBoxBundle({ ...params, entries: writes });
  assert.equal(file.records.length, 1);
  assert.deepEqual(file.records[0].sourceMessageIds, ["p"]);
  assert.match(file.records[0].content, /海边的灯塔/);
});

test("tool prompt renders nullable types, required flags and enum values", async () => {
  const { formatParameter } = await load('export * from "@/lib/tool-prompt"', { "macro-engine": {} });
  assert.match(
    formatParameter("status", { type: ["null", "string"], enum: ["active", "locked"] }, ["status"]),
    /string.*必填.*active.*locked/,
  );
  assert.match(
    formatParameter("request_id", { type: ["string", "integer", "null"], description: "重试复用" }),
    /string.*重试复用/,
  );
});
