import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const { outputFiles } = buildSync({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from "./lib/widget-geometry";
    export { DEFAULT_LAYOUT, normalizeLayout } from "./lib/desktop-grid-layout";
    export { createDefaultWidgets } from "./lib/widget-storage";
    export { DOCK_DEFAULT, PAGE_1_DEFAULT } from "./lib/desktop-config";
  ` },
  bundle: true, write: false, platform: "node", format: "cjs",
});
const mod = { exports: {} };
new Function("module", outputFiles[0].text)(mod);
const { widgetRect, widgetSpan, withRect, widgetConflict, fitRect, resizeFromEdge, validRect } = mod.exports;
const old = { id: "first", type: "clock", size: "2x2", page: 1, row: 2, col: 2 };

test("新增默认入口后，首页图标不越界、不撞组件、不挤到下一页", () => {
  const { DEFAULT_LAYOUT, normalizeLayout, createDefaultWidgets, DOCK_DEFAULT, PAGE_1_DEFAULT } = mod.exports;
  const layout = normalizeLayout(DEFAULT_LAYOUT, createDefaultWidgets(), new Set(DOCK_DEFAULT));
  assert.deepEqual(layout.page1.map(i => i.id), PAGE_1_DEFAULT);
  assert.deepEqual(layout.page1, DEFAULT_LAYOUT.page1);
});

test("旧版格子布局两次迁移不漂移，重复类型按实例碰撞", () => {
  const migrated = withRect(old, widgetRect(old));
  assert.deepEqual(widgetRect(old), { x: 1, y: 1, width: 2, height: 2 });
  assert.deepEqual(withRect(migrated, widgetRect(migrated)), migrated);
  const other = { ...old, id: "second" };
  const wide = withRect(old, { x: 0, y: 0, width: 3.7, height: 1 });
  assert.equal(widgetConflict(wide, [old, other]), false);
  const tall = withRect(other, { x: 0.2, y: 0.9, width: 1, height: 3.2 });
  assert.equal(widgetConflict(wide, [tall]), true);
  assert.equal(widgetConflict(wide, [{ ...tall, page: 2 }]), false);
  assert.deepEqual(widgetSpan(tall), [5, 2]);
});

test("边、角、精确尺寸和吸附共享边界", () => {
  const rect = widgetRect(old);
  assert.equal(resizeFromEdge(rect, "s", 0.5, 0.5, false).width, 2);
  assert.equal(resizeFromEdge(rect, "e", 0.5, 0.5, false).width, 2.5);
  assert.deepEqual(resizeFromEdge(rect, "se", 0.8, 0.5, true), { ...rect, width: 3, height: 3 });
  assert.deepEqual(resizeFromEdge(rect, "nw", -3, -3, false), { x: 0, y: 0, width: 3, height: 3 });
  assert.deepEqual(fitRect({ x: 2, y: 8, width: 9, height: -1 }), { x: 0, y: 5, width: 4, height: 1 });
  assert.equal(validRect({ ...rect, width: Number.NaN }), false);
  assert.equal(validRect({ ...rect, height: 6 }), false);
});
