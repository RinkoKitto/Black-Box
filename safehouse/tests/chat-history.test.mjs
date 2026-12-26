import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const source = buildSync({entryPoints: ["features/chat-history/model.ts"], bundle: true, write: false, format: "cjs"}).outputFiles[0].text;
const compiled = {exports: {}};
new Function("module", source)(compiled);
const { dayStart, hasShip, historyRow, indexBlock, interaction, localDay, termKey, validRecordTime } = compiled.exports;

test("cross-year streak follows corrected history and requires both sides", () => {
    const days = ["2024-12-30", "2024-12-31", "2025-01-01", "2025-01-02"]
        .map(day => ({ day, user: 1, assistant: 1 }));
    const today = days.at(-1);
    today.assistant = 0;
    assert.equal(interaction(days, today.day).streak, 3);
    assert.equal(interaction(days, today.day).pending, true);
    today.assistant++;
    assert.equal(interaction(days, today.day).streak, 4);
    assert.equal(interaction(days.filter(d => d.day !== "2024-12-31"), today.day).streak, 2);
    assert.equal(interaction(days, today.day).streak, 4);
    assert.equal(interaction(days, "2025-01-04").streak, 0);
    today.user = 99;
    assert.equal(hasShip(today, 100), false);
    today.user++;
    assert.equal(hasShip(today, 100), true);
    today.user--;
    assert.equal(hasShip(today, 100), false);
    assert.equal(hasShip({user: 120, assistant: 0}, 100), false);
    assert.equal(hasShip(today, 80), true);
});

test("real device day uses local midnight, leap days, DST, and the supplied offset", () => {
    const prior = process.env.TZ;
    try {
        process.env.TZ = "America/New_York";
        assert.equal(+dayStart("2024-03-10", 1) - +dayStart("2024-03-10"), 23 * 3600000);
        assert.equal(+dayStart("2024-11-03", 1) - +dayStart("2024-11-03"), 25 * 3600000);
        const date = new Date("2024-03-01T01:30:00+08:00");
        assert.equal(localDay(date), "2024-02-29");
        process.env.TZ = "Asia/Shanghai";
        assert.equal(localDay(date), "2024-03-01");
        assert.equal(validRecordTime("2024-02-29T01:02:03+08:00"), true);
        for (const value of ["2024-02-30T01:00:00Z", "2023-02-29", "x", undefined, ""]) assert.equal(validRecordTime(value), false);
    } finally {
        if (prior) process.env.TZ = prior;
        else delete process.env.TZ;
    }
});

test("skip non-bubble content and keep each attachment as one scoped message", () => {
    const message = {id: "m", sessionId: "s", role: "assistant", createdAt: "2024-02-29T12:34:56Z", content: ""};
    for (const mediaType of ["sticker", "image", "media_file"]) {
        assert.equal(historyRow({...message, mediaType}).id, "m");
    }
    for (const patch of [
        {reasoningText: "private"}, {mediaData: {manualTranslation: "translated"}}, {role:"system", content:"notice"},
        {mediaType:"tool_result", content:"tool"}, {content:"hidden",isRetracted:true},
        {content:"[我挂断了语音通话]"}, {mediaType:"poke"}, {mediaType: "system_instruction"},
    ]) assert.equal(historyRow({...message, ...patch}), undefined);
});

test("postings support single characters, Chinese substrings, punctuation and stable ties", () => {
    const block = {sessionId: "chat", entries: [{id: "a", at: 20, text: "你好你好"}, {id:"b", at:20, text:"123！abc"}]};
    indexBlock(block);
    assert.deepEqual(block.entries.map(e => e.id), ["b","a"]);
    for (const token of ["你","你好","好你","！","3！","ab"]) {
        assert.ok(block.terms.includes(termKey("chat", token)));
        assert.ok(!block.terms.includes(termKey("other", token)));
    }
    assert.equal(block.terms.length, new Set(block.terms).size);
});
