import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync, buildSync } from "esbuild";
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

function deliveryFixture({ session = {}, ...opts } = {}) {
    const events = [];
    const stubs = {
        "@/lib/chat-storage": { pushChatMessage(msg) { events.push("save"); return msg; } },
        "@/lib/follow-up-service": { cancelFollowUp() { events.push("cancel"); } },
        "@/lib/group-admin": {
            getGroupMuteRemainingMs: room => room.muted ? 5000 : 0,
            formatMuteRemainingLabel: String,
        },
    };
    const file = new URL("../components/chat/chat-delivery.ts", import.meta.url);
    const { code } = transformSync(readFileSync(file, "utf8"), { loader: "ts", format: "cjs" });
    const mod = { exports: {} };
    new Function("module", "require", code)(mod, id => {
        assert.ok(Object.hasOwn(stubs, id), id);
        return stubs[id];
    });
    const actions = mod.exports.createChatDelivery({
        session: { id: "test", ...session },
        showChatToast: () => events.push("toast"),
        setQuotingMessage: value => events.push(value),
        setPendingGenerate: value => events.push(value),
        appendMessages: msg => events.push(msg),
        triggerAIResponse: () => events.push("reply"),
        ...opts,
    });
    return { events, ...actions };
}

test("spectator, muted and generating rooms block text and rich sends before storage", () => {
    for (const opts of [{ session: { isGroup: true, isSpectator: true } },
        { session: { isGroup: true, muted: true } }, { isGenerating: true }]) {
        const room = deliveryFixture(opts);
        assert.equal(room.handleSendText("hello"), false);
        assert.equal(room.sendRichMessage("image", {}, "photo"), false);
        assert.deepEqual(room.events, ["toast", "toast"]);
    }
});

test("a quoted reply saves once before triggering generation and trims the preview", () => {
    const room = deliveryFixture({ quotingMessage: { id: "old", content: "a".repeat(65), role: "assistant" } });
    assert.equal(room.handleSendText("   "), false);
    assert.equal(room.handleSendText(" ok ", { autoReply: true }), true);
    assert.deepEqual(room.events, ["cancel", null, "save", {
        sessionId: "test", role: "user", content: "ok", mediaType: "quote",
        mediaData: { quoteMessageId: "old", quotePreview: "a".repeat(50), quoteRole: "assistant" },
    }, true, "reply"]);
});

test("ordinary sends and system instructions wait for an explicit reply request", () => {
    const room = deliveryFixture();
    assert.equal(room.handleSendText("hello"), true);
    assert.equal(room.sendSystemInstruction(" scene "), true);
    assert.equal(room.events.filter(item => item === "save").length, 2);
    assert.equal(room.events.includes("reply"), false);
    assert.equal(room.events.at(-2).mediaType, "system_instruction");
});
