import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./load-feature.mjs";

test("virtual phone validates records, isolates actors, checks permissions and handles retries", async () => {
  globalThis.window = new EventTarget();
  const state = new Map();
  const m = await load(
    `
    export * from "@/features/bot-phone";
    export * from "@/features/bot-phone/store";
    export * from "@/lib/core/app-permissions";
    export * from "@/lib/core/tool-registry";
    export * from "@/lib/core/prompt-pipeline";
  `,
    {
      "./Phone": {},
      "desktop-config": { ICONS: {}, PAGE_2_DEFAULT: [] },
      "kv-db": {
        registerKvMigration() {},
        kvGet: (k) => state.get(k),
        kvSetAsync: async (k, v) => state.set(k, v),
      },
    },
  );
  m.botPhone.register();
  const ctx = { characterId: "a", requestId: "test" };
  const call = (args, extra = {}, name = "更新自己的手机") =>
    m.executeRegisteredTool({ name, id: "1", arguments: args }, { ...ctx, ...extra });
  const input = {
    pin: "0182",
    entries: m.sections.map((kind) => ({ kind, title: "店铺", text: "橙汁", amount: 1.23 })),
  };
  assert.throws(() => m.parsePhone(JSON.stringify({ ...input, pin: "12" })));
  assert.throws(() => m.parsePhone(JSON.stringify({ ...input, entries: [] })));
  assert.throws(() => m.entry({ ...input.entries[2], amount: -1 }));
  assert.equal(m.listRegisteredTools()[0].availableTo("a"), false);
  await m.initialize("a", m.parsePhone(JSON.stringify(input)));
  await assert.rejects(m.initialize("a", input));
  assert.equal(m.readPhone("a").entries[2].cents, 123);
  const text = JSON.stringify(m.collectPromptContributionsSync(ctx));
  assert.match(text, /虚构手机/);
  assert.doesNotMatch(text, /0182|橙汁/);
  const change = { kind: "修改密码", pin: "4567" };
  for (const block of [{ isGroup: true }, { isIsolatedBranch: true }, { characterId: "b" }]) {
    assert.equal((await call(change, block)).success, false);
    assert.equal((await call({ kind: "密码" }, block, "查看自己的手机")).success, false);
  }
  assert.equal(m.readPhone("a").pin, "0182");
  assert.equal((await call(change)).success, true);
  assert.equal((await call(change, { isIsolatedBranch: true })).success, false);
  assert.equal((await call({ kind: "密码" }, {}, "查看自己的手机")).data, "4567");
  await call(input.entries[2]);
  await call(input.entries[2]);
  assert.equal(m.readPhone("a").entries.length, 4);
  m.setAppPermissionRule(m.appId, { allowedEffects: [] }, "a");
  assert.equal((await call(change)).success, false);
  assert.equal((await call({ kind: "密码" }, {}, "查看自己的手机")).success, false);
  m.botPhone.unregister();
  assert.equal(m.listRegisteredTools().length, 0);
  assert.equal(m.collectPromptContributionsSync(ctx).length, 0);
  delete globalThis.window;
});

test("built-in preset has no orphan rows and preserves edited legacy prompts", async () => {
  const m = await load(
    'export * from "@/lib/builtin-preset"; export * from "@/features/prompt-studio/upgrade"',
  );
  const p = m.createBuiltinPreset();
  assert.deepEqual(p.prompts.map((x) => x.identifier).sort(), p.prompt_order.map((x) => x.identifier).sort());
  assert.doesNotMatch(
    JSON.stringify(p.prompt_order),
    /checkphone_|xiaohongshu_|moments_|cocreate_|diary_|vn_/,
  );
  p.builtInVersion = 265;
  p.prompts = p.prompts.filter((x) => !x.identifier.endsWith("_tools"));
  p.prompt_order.find((x) => x.identifier === "chat_tools").enabled = false;
  p.prompts.push({ identifier: "moments_post", content: "我的自定义版本" });
  p.prompt_order.push(
    { identifier: "moments_post", enabled: false },
    { identifier: "checkphone_steam", enabled: true },
  );
  assert.equal(m.pruneRetired(p), true);
  assert.equal(p.prompts.find((x) => x.identifier === "moments_post").content, "我的自定义版本");
  assert.equal(p.prompts.find((x) => x.identifier === "chat_tools").content, "{{tools}}");
  assert.equal(p.prompt_order.find((x) => x.identifier === "chat_tools").enabled, false);
  assert.equal(p.prompt_order.at(-1).enabled, false);
  assert.equal(m.pruneRetired(p), false);
});
