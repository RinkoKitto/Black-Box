import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { transformSync } from "esbuild";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

const require = createRequire(import.meta.url);
function load(file, mocks = {}, window) {
    const { code } = transformSync(readFileSync(file, "utf8"), {
        loader: "tsx", jsx: "automatic", format: "cjs",
    });
    const mod = { exports: {} };
    new Function("module", "require", "window", code)(mod, id => mocks[id] ?? require(id), window);
    return mod.exports;
}

test("vision limits preserve other media and do not rewrite persisted messages", () => {
    const { applyVisionImagePromptLimit, normalizeVisionImagePromptLimit } = load("lib/chat/vision-policy.ts");
    const first = { mediaType: "image", mediaUrl: "old" };
    const audio = { mediaType: "audio", mediaUrl: "voice" };
    const last = { mediaType: "media_file", mediaData: { fileType: "image" }, mediaUrl: "new" };
    const history = applyVisionImagePromptLimit([first, audio, last], 1);
    assert.deepEqual(history.map(m => m.mediaUrl), [undefined, "voice", "new"]);
    assert.equal(first.mediaUrl, "old");
    assert.deepEqual([-1, null, 50].map(normalizeVisionImagePromptLimit), [0, 1, 20]);
});

test("history-only prompt regex never rewrites display text", () => {
    const regex = load("lib/prompt/regex.ts", {
        "../macro-engine": {}, "../content-tag-utils": { matchesActiveTags: () => true },
    });
    const groups = [{ rules: [{ placement: [1], promptOnly: true, historyOnly: true,
        findRegex: "/old/g", replaceString: "new" }] }];
    assert.equal(regex.applyInputRegex("old", groups, { history: true }), "new");
    assert.equal(regex.applyInputRegex("old", groups), "old");
    assert.equal(regex.applyDisplayRegex("old", groups, 1, { history: true }), "old");
});

test("retired cards retain their text and sandbox without working launch controls", () => {
    const { AppCardBubble } = load("components/chat/app-card-bubble.tsx");
    const render = layout => renderToStaticMarkup(createElement(AppCardBubble, {
        msg: { mediaData: { appCardLayout: layout } },
    }));
    const card = render({ title: "Archive", actions: [{ label: "Open" }] });
    assert.match(card, /Archive/);
    assert.match(card, /<button[^>]*disabled/);
    const html = render({ html: "<script>bad()</script><p>History</p>" });
    assert.match(html, /sandbox=""/);
    assert.match(html, /History/);
    assert.doesNotMatch(html, /bad\(\)/);
});

test("a new desktop notice cancels the previous swipe timeout and cleans up on unmount", () => {
    const timers = new Map(), cleanup = [];
    let notify, id = 0;
    const clock = {
        addEventListener: (_, fn) => { notify = fn; },
        removeEventListener: () => { notify = null; },
        setTimeout: (_, delay) => { timers.set(++id, delay); return id; },
        clearTimeout: key => timers.delete(key),
    };
    const { ChatNotice } = load("components/desktop/chat-notice.tsx", {
        react: {
            useEffect: fn => cleanup.push(fn()), useCallback: fn => fn,
            useState: initial => [initial ?? { title: "First", sequence: 0 }, () => {}],
            useRef: current => ({ current }),
        },
        "@/lib/chat-storage": { loadChatSessions: () => [{ id: "b" }] },
        "@/lib/character-storage": { loadCharacters: () => [] },
        "@/lib/chat-notification-events": { CHAT_MESSAGE_NOTICE_EVENT: "notice" },
    }, clock);
    const { props } = ChatNotice({ miniSession: null, onOpen: () => assert.fail("stale notification click") });
    props.onPointerDown({ clientY: 100, currentTarget: { setPointerCapture() {} } });
    props.onPointerMove({ clientY: 10 });
    props.onPointerUp();
    assert.deepEqual([...timers.values()], [170]);
    notify({ detail: { sessionId: "b", body: "Second" } });
    props.onClick();
    assert.deepEqual([...timers.values()], [6000]);
    cleanup.forEach(fn => fn());
    assert.equal(timers.size, 0);
    assert.equal(notify, null);
});

test("unavailable regex groups never copy the original message or match offset", () => {
    const { applyOutputRegex } = load("lib/prompt/regex.ts", {
        "../macro-engine": {}, "../content-tag-utils": { matchesActiveTags: () => true },
    });
    const rules = [{ placement: [2], findRegex: "/(?<letter>b)/g",
        replaceString: "[$0/$1/$<letter>/$2/$3/$<missing>]" }];
    assert.equal(applyOutputRegex("abc", [{ rules }]), "a[b/b/b///]c");
});
