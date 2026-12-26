import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";

function loadChatModule(name) {
    const { outputFiles } = buildSync({
        absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
        entryPoints: ["components/chat/" + name + ".ts"],
        bundle: true, write: false, platform: "node", format: "cjs",
    });
    const mod = { exports: {} };
    new Function("module", outputFiles[0].text)(mod);
    return mod.exports;
}

const runs = loadChatModule("chat-generation-run");
const { selectStoredMessageWindow } = loadChatModule("chat-message-window");

test("a superseded reply cannot finish its successor or affect another room", () => {
    const old = runs.createGenerationRun("a");
    const other = runs.createGenerationRun("b");
    const next = runs.createGenerationRun("a");
    assert.throws(() => runs.throwIfGenerationStopped({ signal: old.controller.signal }), { name: "AbortError" });
    assert.equal(runs.finishGenerationRun("a", old.runId), false);
    assert.equal(runs.isGenerationRunActive("a", next.runId), true);
    runs.cancelGenerationRun("a");
    assert.equal(next.controller.signal.aborted, true);
    assert.equal(runs.isGenerationRunActive("b", other.runId), true);
    assert.equal(runs.finishGenerationRun("b", other.runId), true);
});

test("cancellation reports only unresolved tools from the current run", () => {
    const run = runs.createGenerationRun("tools");
    const call = { id: "x", name: "stub" };
    runs.trackNativeToolCalls("tools", run.runId, [call, call, { ...call, id: "y" }]);
    runs.resolveNativeToolCall("tools", "stale", "x");
    runs.resolveNativeToolCall("tools", run.runId, "y");
    assert.deepEqual(runs.cancelGenerationRun("tools").pendingNativeToolCalls, [call]);
    assert.equal(runs.hasActiveRun("tools"), false);
});

const rows = (...ids) => ids.map(id => ({ id }));
test("refresh keeps the first stored row when new replies arrive", () => {
    const visible = rows("ui-transient-1", "b", "c", "d");
    const result = selectStoredMessageWindow(rows("a","b","c","d","e"), visible, true, 2);
    assert.deepEqual(result, { nextMessages: rows("b","c","d","e"), nextHasMore: true });
});

test("deleted anchor falls back to visible count and a cleared room resets pagination", () => {
    const visible = rows("ui-transient-1", "b", "c", "d");
    const result = selectStoredMessageWindow(rows("a","c","d","e"), visible, true, 2);
    assert.deepEqual(result.nextMessages, rows("c","d","e"));
    assert.deepEqual(selectStoredMessageWindow([], visible, true, 2), { nextMessages: [], nextHasMore: false });
});
