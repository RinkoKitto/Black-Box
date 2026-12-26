import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../", import.meta.url));
const { outputFiles } = buildSync({
    absWorkingDir: root,
    stdin: {
        resolveDir: root,
        contents: `
            export { UserProfilePanel } from "./components/chat/user-profile-panel";
            export { MessageBubble } from "./components/chat/message-bubble";
            export { parseActionTags, dispatchActions } from "./lib/action-parser";
        `,
    },
    alias: { "@": root },
    bundle: true, write: false, jsx: "automatic", platform: "node", format: "cjs",
    packages: "external", define: { "import.meta.env.DEV": "false" },
});
const mod = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(
    createRequire(import.meta.url), mod, mod.exports,
);
const { UserProfilePanel, MessageBubble, parseActionTags, dispatchActions } = mod.exports;

test("profile renders without wallet data and keeps active settings", () => {
    const html = renderToStaticMarkup(createElement(UserProfilePanel, { onClose() {} }));
    assert.match(html, /表情包仓储/);
    assert.match(html, /全局聊天信息/);
    assert.doesNotMatch(html, /余额管理|扩展插件|朋友圈互动/);
});

test("legacy plugin messages render a safe placeholder with no plugin runtime", () => {
    const msg = { id: "fixture", role: "assistant", mediaType: "plugin:<old>", content: "legacy" };
    const html = renderToStaticMarkup(createElement(MessageBubble, { msg }));
    assert.match(html, /&lt;old&gt;/);
    assert.match(html, /插件未启用/);
});

test("legacy social tags are stripped without dispatching notifications or posts", async () => {
    const { cleanText, actions } = parseActionTags("hello[朋友圈]fixture[/朋友圈]");
    assert.equal(cleanText, "hello");
    assert.equal(actions.length, 1);
    await dispatchActions(actions, { characterId: "fixture", sourceEngine: "chat" });
});
