import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const safehouseDir = path.resolve(__dirname, "..");

import fs from "node:fs";

function resolveWithExt(basePath) {
  for (const ext of ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"]) {
    const candidate = basePath + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return basePath;
}

async function loadVirtualModule(contents) {
  const result = await esbuild.build({
    stdin: { contents, resolveDir: safehouseDir, loader: "ts" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "node20",
    jsx: "automatic",
    plugins: [
      {
        name: "alias-at",
        setup(build) {
          build.onResolve({ filter: /^@\// }, (args) => ({
            path: resolveWithExt(path.join(safehouseDir, args.path.slice(2))),
          }));
        },
      },
    ],
  });
  const code = result.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, "utf8").toString("base64")}`;
  return import(dataUrl);
}

test("Stage 2: defineApp registers and unregisters UI, chatContext, and tools in one call", async () => {
  const core = await loadVirtualModule(`
    export * from "@/lib/core/app-registry";
    export * from "@/lib/core/tool-registry";
    export * from "@/lib/core/app-chat-context";
  `);

  const DummyComponent = () => null;
  const app = core.defineApp({
    id: "calendar",
    label: "Test Calendar",
    Component: DummyComponent,
    ShellOverlay: DummyComponent,
    chatContext: {
      appId: "calendar",
      label: "Test Calendar",
      getSnapshot: () => ({ summary: "today ok" }),
    },
    tools: [
      {
        name: "test_cal_read",
        ownerFeature: "calendar",
        effect: "read",
        handler: async (call) => ({ name: call.name, success: true, data: "ok" }),
      },
      {
        name: "test_cal_write",
        ownerFeature: "calendar",
        effect: "write",
        handler: async (call) => ({ name: call.name, success: true, data: "written" }),
      },
    ],
  });

  app.register();
  assert.equal(core.getRegisteredApp("calendar")?.Component, DummyComponent);
  assert.equal(core.getRegisteredApp("calendar")?.ShellOverlay, DummyComponent);
  assert.equal(core.hasRegisteredTool("test_cal_read"), true);
  assert.equal(core.hasRegisteredTool("test_cal_write"), true);
  assert.equal(
    core.listRegisteredTools().find((t) => t.name === "test_cal_write")?.effect,
    "write",
  );
  assert.ok(
    core.listAppChatContextProviders().some((p) => p.appId === "calendar"),
    "chatContext should be registered",
  );

  // One-line teardown removes UI, tools, and chatContext cleanly
  app.unregister();
  assert.equal(core.getRegisteredApp("calendar"), undefined);
  assert.equal(core.hasRegisteredTool("test_cal_read"), false);
  assert.equal(core.hasRegisteredTool("test_cal_write"), false);
  assert.equal(
    core.listAppChatContextProviders().some((p) => p.appId === "calendar"),
    false,
  );
});

test("Stage 2: app-navigation supports openApp params, back stack, closeApp, and beforeLeaveGuard", async () => {
  const nav = await loadVirtualModule(`export * from "@/lib/core/app-navigation";`);
  nav.resetNavigationForTests();

  const seen = [];
  const unsub = nav.subscribeNavigation((target) => seen.push(target));

  assert.equal(await nav.openApp("calendar", { date: "2026-12-26", eventId: "ev_1" }), true);
  assert.deepEqual(nav.getCurrentNavigation(), {
    appId: "calendar",
    params: { date: "2026-12-26", eventId: "ev_1" },
  });

  assert.equal(await nav.openApp("music", { songId: "song_9" }), true);
  assert.equal(nav.getNavigationBackStackLength(), 1);
  assert.equal(nav.getCurrentNavigation()?.appId, "music");

  // Guard blocks leaving music
  let blockLeave = true;
  const removeGuard = nav.registerBeforeLeaveGuard(() => !blockLeave);
  assert.equal(await nav.goBackApp(), false);
  assert.equal(nav.getCurrentNavigation()?.appId, "music");
  assert.equal(await nav.closeApp(), false);
  assert.equal(nav.getCurrentNavigation()?.appId, "music");

  // Release guard -> goBack returns to calendar with original params
  blockLeave = false;
  assert.equal(await nav.goBackApp(), true);
  assert.deepEqual(nav.getCurrentNavigation(), {
    appId: "calendar",
    params: { date: "2026-12-26", eventId: "ev_1" },
  });

  assert.equal(await nav.closeApp(), true);
  assert.equal(nav.getCurrentNavigation(), null);
  assert.ok(seen.length >= 4);

  removeGuard();
  unsub();
  nav.resetNavigationForTests();
});

test("Stage 4: Calendar feature owns all 8 tools with effect metadata and cleanly tears down on removal", async () => {
  const mod = await loadVirtualModule(`
    export * from "@/lib/core/app-registry";
    export * from "@/lib/core/tool-registry";
    export * from "@/lib/core/app-chat-context";
    export { CALENDAR_TOOLS } from "@/features/calendar/tools";
    export { CALENDAR_CHAT_CONTEXT } from "@/features/calendar/chat-context";
  `);

  const toolMap = new Map(mod.CALENDAR_TOOLS.map((t) => [t.name, t]));
  assert.equal(toolMap.size, 8);
  assert.equal(toolMap.get("记录心情")?.effect, "write");
  assert.equal(toolMap.get("查看日程")?.effect, "read");
  assert.equal(toolMap.get("添加日程")?.effect, "write");
  assert.equal(toolMap.get("修改日程")?.effect, "write");
  assert.equal(toolMap.get("取消日程")?.effect, "delete");
  assert.equal(toolMap.get("添加待办")?.effect, "write");
  assert.equal(toolMap.get("完成待办")?.effect, "write");
  assert.equal(toolMap.get("打卡吃药")?.effect, "write");

  const calHandle = mod.defineApp({
    id: "calendar",
    label: "日历",
    Component: () => null,
    chatContext: mod.CALENDAR_CHAT_CONTEXT,
    tools: mod.CALENDAR_TOOLS,
  });

  calHandle.register();
  for (const name of toolMap.keys()) {
    assert.equal(mod.hasRegisteredTool(name), true, `expected ${name} to be registered`);
  }
  assert.ok(mod.listAppChatContextProviders().some((p) => p.appId === "calendar"));

  // Removal drill: unregister removes all 8 tools + chatContext + UI without touching tool-executor
  calHandle.unregister();
  for (const name of toolMap.keys()) {
    assert.equal(mod.hasRegisteredTool(name), false, `expected ${name} to be unregistered`);
  }
  assert.equal(mod.listAppChatContextProviders().some((p) => p.appId === "calendar"), false);

  // Also verify tool-executor.ts has zero direct calendar-storage imports
  const executorSrc = fs.readFileSync(path.join(safehouseDir, "lib/tool-executor.ts"), "utf8");
  assert.equal(/calendar-storage|calendar-utils|life-hub\/storage/.test(executorSrc), false);
});

test("Stage 5: tool replay protection prevents duplicate write/delete side effects on retry", async () => {
  const tr = await loadVirtualModule(`export * from "@/lib/core/tool-registry";`);
  tr.clearToolReplayCache();

  let writeCalls = 0;
  let readCalls = 0;
  let shouldFailWrite = true;

  tr.registerToolHandler({
    name: "replay_test_write",
    ownerFeature: "replay_test",
    effect: "write",
    handler: async (call) => {
      writeCalls += 1;
      if (shouldFailWrite) {
        return { name: call.name, success: false, error: "transient error" };
      }
      return { name: call.name, success: true, data: `written#${writeCalls}` };
    },
  });

  tr.registerToolHandler({
    name: "replay_test_read",
    ownerFeature: "replay_test",
    effect: "read",
    handler: async (call) => {
      readCalls += 1;
      return { name: call.name, success: true, data: `read#${readCalls}` };
    },
  });

  const ctx1 = { characterId: "simon", requestId: "req_turn_001" };
  const writeCall = { id: "tc_1", name: "replay_test_write", arguments: { title: "吃饭", date: "2026-12-26" } };

  // 1. Failed write is NOT cached -> retry can still succeed
  const failed = await tr.executeRegisteredTool(writeCall, ctx1);
  assert.equal(failed?.success, false);
  assert.equal(writeCalls, 1);

  shouldFailWrite = false;
  const firstOk = await tr.executeRegisteredTool(writeCall, ctx1);
  assert.equal(firstOk?.success, true);
  assert.equal(firstOk?.data, "written#2");
  assert.equal(writeCalls, 2);

  // 2. Replaying the same requestId + args (even with different key order) returns cached result without side effect
  const replayed = await tr.executeRegisteredTool(
    { id: "tc_1", name: "replay_test_write", arguments: { date: "2026-12-26", title: "吃饭" } },
    ctx1,
  );
  assert.equal(replayed?.success, true);
  assert.equal(replayed?.data, "written#2");
  assert.equal(writeCalls, 2, "write handler must NOT execute a second time on retry");

  // 3. New requestId executes normally
  const freshTurn = await tr.executeRegisteredTool(writeCall, {
    characterId: "simon",
    requestId: "req_turn_002",
  });
  assert.equal(freshTurn?.data, "written#3");
  assert.equal(writeCalls, 3);

  // 4. Read tools are never blocked by replay cache
  const r1 = await tr.executeRegisteredTool({ id: "tc_r", name: "replay_test_read", arguments: {} }, ctx1);
  const r2 = await tr.executeRegisteredTool({ id: "tc_r", name: "replay_test_read", arguments: {} }, ctx1);
  assert.equal(r1?.data, "read#1");
  assert.equal(r2?.data, "read#2");
  assert.equal(readCalls, 2);

  tr.clearToolReplayCache();
  tr.unregisterFeatureTools("replay_test");
});

test("Stage 6: unified App permissions gate Context and Tool effects independently per App and character", async () => {
  const core = await loadVirtualModule(`
    export * from "@/lib/core/app-permissions";
    export * from "@/lib/core/app-chat-context";
    export * from "@/lib/core/tool-registry";
  `);
  core.resetAppPermissionsForTests();
  core.clearToolReplayCache();

  core.registerAppChatContext({
    appId: "calendar",
    label: "日历",
    getSnapshot: () => ({ summary: "今天 19:00 晚饭", promptBlock: "日程提示" }),
  });

  core.registerToolHandler({
    name: "perm_cal_read",
    ownerFeature: "calendar",
    effect: "read",
    maxCallsPerRequest: 2,
    handler: async (call) => ({ name: call.name, success: true, data: "ok" }),
  });
  core.registerToolHandler({
    name: "perm_cal_delete",
    ownerFeature: "calendar",
    effect: "delete",
    handler: async (call) => ({ name: call.name, success: true, data: "deleted" }),
  });

  // Allow Simon to read Calendar context & read tools, but block delete
  core.setAppPermissionRule("calendar", { allowContext: true, allowedEffects: ["read", "write"] }, "simon");
  // Block context entirely for "guest"
  core.setAppPermissionRule("calendar", { allowContext: false, allowedEffects: ["read"] }, "guest");

  assert.equal(core.collectAppChatSnapshots({ characterId: "simon" }).length, 1);
  assert.equal(core.collectAppChatSnapshots({ characterId: "guest" }).length, 0);

  const readOk = await core.executeRegisteredTool(
    { id: "1", name: "perm_cal_read", arguments: {} },
    { characterId: "simon", requestId: "req_perm" },
  );
  assert.equal(readOk?.success, true);

  const delBlocked = await core.executeRegisteredTool(
    { id: "2", name: "perm_cal_delete", arguments: {} },
    { characterId: "simon", requestId: "req_perm" },
  );
  assert.equal(delBlocked?.success, false);
  assert.match(delBlocked?.error ?? "", /未授权/);

  // Per-request call count limit (maxCallsPerRequest: 2)
  const read2 = await core.executeRegisteredTool(
    { id: "3", name: "perm_cal_read", arguments: {} },
    { characterId: "simon", requestId: "req_perm" },
  );
  assert.equal(read2?.success, true);
  const read3Blocked = await core.executeRegisteredTool(
    { id: "4", name: "perm_cal_read", arguments: {} },
    { characterId: "simon", requestId: "req_perm" },
  );
  assert.equal(read3Blocked?.success, false);
  assert.match(read3Blocked?.error ?? "", /上限/);

  core.unregisterAppChatContext("calendar");
  core.unregisterFeatureTools("calendar");
  core.resetAppPermissionsForTests();
  core.clearToolReplayCache();
});

test("Stage 6: tool-executor is a pure orchestrator and chat engines forward requestId", async () => {
  const executorSrc = fs.readFileSync(path.join(safehouseDir, "lib/tool-executor.ts"), "utf8");
  assert.equal(
    /calendar-storage|calendar-utils|life-hub\/storage|music-storage|music-service|memory-storage|memory-service|local-data-fs|timed-wake-storage|agent-computer|toolbox-manager/.test(
      executorSrc,
    ),
    false,
    "tool-executor.ts must not directly import feature-specific storage or services",
  );

  const chatEngineSrc = fs.readFileSync(path.join(safehouseDir, "lib/chat-engine.ts"), "utf8");
  const groupEngineSrc = fs.readFileSync(path.join(safehouseDir, "lib/group-chat-engine.ts"), "utf8");
  assert.match(chatEngineSrc, /requestId:\s*turnRequestId/);
  assert.match(groupEngineSrc, /requestId:\s*turnRequestId/);

  const memTools = await loadVirtualModule(`export { MEMORY_TOOLS } from "@/features/memory/tools";`);
  const memMap = new Map(memTools.MEMORY_TOOLS.map((t) => [t.name, t]));
  assert.equal(memMap.get("写入记忆")?.writesMainlineMemory, true);
  assert.equal(memMap.get("写入记忆")?.effect, "write");
  assert.equal(memMap.get("检索记忆")?.effect, "read");
  assert.equal(memMap.get("整理记忆")?.writesMainlineMemory, true);
});

test("calendar opt-in exposes diary and schedule schemas without enabling medication or todos", async () => {
  const api = await loadVirtualModule('export * from "@/lib/internal-capability-storage"');
  const config = {id:api.CALENDAR_MANAGEMENT_CAPABILITY_ID,calendarEntriesOnly:true};
  const tools = api.getInternalCapabilitySubToolDefinitions(config);
  assert.equal(tools.length,5);
  assert.equal(api.getInternalCapabilitySubToolDefinition(config,"打卡吃药"), null);
  assert.equal(api.getInternalCapabilitySubToolDefinition(config,"添加待办"), null);
  const schema = JSON.parse(api.getInternalCapabilitySubToolDefinition(config,"添加日程").parameterSchema);
  assert.ok(schema.properties.owner.enum.includes("user"));
  assert.ok(!schema.required.includes("endTime"));
  const guide = api.getInternalCapabilityToolDefinition(config).usageGuide;
  assert.match(guide,/记录心情/);
  assert.doesNotMatch(guide,/打卡吃药|添加待办/);
  assert.equal(api.getInternalCapabilitySubToolDefinitions({...config,calendarEntriesOnly:false}).length,8);
});
