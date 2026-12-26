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
