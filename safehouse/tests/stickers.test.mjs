import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const kv = new Map();
const calls = [];
const main = { id: "main", apiKey: "fixture", enableImageRecognition: true };
const stubs = {
    "kv-db": {
        kvGet: key => kv.get(key), kvSet: (k, v) => kv.set(k, v), kvRemove: k => kv.delete(k),
        kvKeysWithPrefix: prefix => [...kv.keys()].filter(k => k.startsWith(prefix)), registerKvMigration() {},
    },
    "theme-storage": {}, "media-cache-storage": {
        isMediaStoreRef: () => false, isHashMediaId: () => false,
        sha256Hex: bytes => createHash("sha256").update(new Uint8Array(bytes)).digest("hex"),
    },
    "settings-storage": { loadApiConfigs: () => [main] },
    "native-http": { httpFetch: () => { throw new Error("unexpected network"); } },
    "chat-storage": { resolveVisionImagePromptLimit: () => 2 },
    "chat-engine": {
        readCompressedImageDataUrl: () => "data:image/png;base64,YQ==",
        sendLLMRequest: async (config, _, messages) => {
            calls.push({ config, messages });
            await new Promise(resolve => setTimeout(resolve, 10));
            return '{"text":"机器文字","description":"机器含义"}';
        },
    },
};
const bundle = await build({
    absWorkingDir: root, alias: { "@": root }, bundle: true, write: false, platform: "node", format: "cjs",
    stdin: { resolveDir: root, contents: [
        "./features/stickers/policy", "./features/stickers/vision", "./features/chat-settings/store",
        "./lib/custom-sticker-storage", "./lib/rich-message-parser",
    ].map(path => 'export * from "' + path + '";').join("\n") },
    plugins: [{ name: "fixture", setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) => {
            const key = path.split("/").at(-1);
            if (key in stubs) return { path: key, namespace: "fixture" };
        });
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: 'module.exports = stubs["' + path + '"]' }));
    } }],
});
const module = { exports: {} };
new Function("require", "module", "exports", "stubs", "window", bundle.outputFiles[0].text)(
    createRequire(import.meta.url), module, module.exports, stubs, { dispatchEvent() {} },
);
const api = module.exports;
const set = (character, patch) => api.saveChatSettings(character, { ...api.loadChatSettings(character), ...patch });
const image = (id, name = id) => ({ id, name, assetId: "", externalUrl: "data:image/png;base64," + Buffer.from(id).toString("base64") });
const pack = (id, scope, ...stickers) => ({ id, name: id, scope, stickers });
const session = { id: "alpha", contactId: "a" };
const sent = (id, sessionId = "alpha") => ({ id, sessionId, role: "user", mediaType: "sticker", content: "",
    mediaData: { label: id, stickerUrl: image(id).externalUrl } });
const history = [sent("借图"), sent("其他聊天", "beta"), { ...sent("已撤回"), isRetracted: true }];
const a = { ...image("A", "同名"), text: "手写", description: "开心" };
const b = image("B", "同名");
const packs = [pack("A", undefined, a), pack("B", undefined, b), pack("shared", "shared", image("通用")),
    pack("personal", "personal", image("个人")), pack("free", "ungrouped", image("散图"))];
const ids = char => api.allowedStickers(char, session.id, history).map(item => item.id);
const deliver = char => api.filterAssistantStickers({ ...session, contactId: char },
    api.parseAIResponse("你好\n\n[表情包:同名]").parts, undefined, history);

test.beforeEach(() => {
    kv.clear();
    calls.length = 0;
    kv.set("ai_phone_sticker_packs_v1", JSON.stringify(packs));
    kv.set("ai_phone_sticker_assign_v1", JSON.stringify({ A: ["a"], B: ["b"] }));
    set("a", { stickerReadAll: true, stickerVision: true });
});

test("exclusive and same-name resolution, final revocation, call and group delivery", () => {
    set("a", { stickerScope: "exclusive" });
    set("c", { stickerScope: "exclusive" });
    assert.deepEqual(ids("a"), ["A"]);
    assert.deepEqual(ids("c"), []);
    assert.equal(deliver("a").at(-1).mediaData.stickerUrl, a.externalUrl);
    assert.equal(deliver("b").at(-1).mediaData.stickerUrl, b.externalUrl);
    const draft = deliver("a");
    const group = { id: "alpha", isGroup: true, participantIds: ["a", "b"] };
    assert.equal(api.filterAssistantStickers(group, draft, "b", history).length, 1);
    set("a", { stickersEnabled: false });
    assert.deepEqual(ids("a"), []);
    assert.equal(api.stickerPrompt("a", session.id, history).customStickerExample, "");
    assert.equal(api.filterAssistantStickers(session, draft, undefined, history).length, 1);
    assert.equal(api.canForwardEmoji("a"), false);
    assert.equal(api.canForwardEmoji("b"), true);
});

test("group allowlist remains empty after deletion, personal and borrowed are independent and scoped", () => {
    set("a", { stickerGroups: [], useMyStickers: false });
    assert.deepEqual(ids("a"), ["A", "borrow:借图"]);
    const prompt = api.stickerPrompt("a", session.id, history).customStickerNames;
    assert.match(prompt, /手写，开心/);
    assert.match(prompt, /借自用户/);
    assert.doesNotMatch(prompt, /base64|其他聊天|已撤回/);
    set("a", { stickerGroups: ["shared"], useMyStickers: true, allowStealMyStickers: false });
    assert.deepEqual(ids("a"), ["A", "通用", "个人"]);
    kv.set("ai_phone_sticker_packs_v1", JSON.stringify(packs.filter(p => p.id !== "shared")));
    assert.deepEqual(ids("a"), ["A", "个人"]);
    set("a", { stickerGroups: ["ungrouped"] });
    assert.ok(ids("a").includes("散图"));
    assert.ok(ids("a").includes("builtin:捂脸"));
    set("a", { stickerReadAll: false });
    assert.ok(api.stickerPrompt("a", session.id, history).customStickerNames.split("，").length < 20);
});

test("vision coalesces by bytes, isolates sessions, invalidates replacements and honors manual text", async () => {
    const run = (item = a, id = "alpha") => api.recognizeSticker(item, "a", id, { main });
    await Promise.all([run(), run({ ...a, id: "other" })]);
    await run();
    assert.equal(calls.length, 1);
    assert.doesNotMatch(calls[0].messages[0].content[0].text, /同名/);
    await run(a, "beta");
    await run({ ...a, externalUrl: b.externalUrl });
    assert.equal(calls.length, 3);
    api.clearStickerVision("alpha");
    await run(a, "beta");
    assert.equal(calls.length, 3);
    const msg = { ...sent("A"), mediaData: { label: a.name, stickerId: a.id, stickerUrl: a.externalUrl } };
    const result = await api.prepareStickerHistory(session, [msg, { ...msg, role: "assistant" }], main, true);
    assert.equal(calls.length, 4);
    for (const row of result) {
        assert.match(row.mediaData.stickerSummary, /手写，开心/);
        assert.equal(row.mediaData.stickerUrl, undefined);
    }
    assert.equal(msg.mediaData.stickerUrl, a.externalUrl);
    assert.equal(api.loadStickerPacks()[0].stickers[0].text, "手写");
    set("a", { stickerVisionCache: false, stickerVisionName: true });
    await run(); await run();
    assert.equal(calls.length, 6);
    assert.match(calls.at(-1).messages[0].content[0].text, /同名/);
    kv.set("safehouse_vision_api_v1", JSON.stringify({ enabled: true, mode: "custom", baseUrl: "https://example.invalid", apiKey: "fixture" }));
    await run();
    assert.equal(calls.at(-1).config.id, "sticker-vision");
    assert.doesNotMatch(calls.at(-1).messages[0].content[0].text, /同名/);
    set("a", { stickerVision: false });
    await assert.rejects(run(), /开启/);
    assert.equal(calls.length, 7);
});

test("failed or cleared in-flight recognition does not poison the next attempt", async () => {
    const run = () => api.recognizeSticker(a, "a", session.id, { main });
    const request = stubs["chat-engine"].sendLLMRequest;
    stubs["chat-engine"].sendLLMRequest = async () => { throw new Error("test failure"); };
    await assert.rejects(run(), /请求失败/);
    stubs["chat-engine"].sendLLMRequest = request;
    const flight = run();
    api.clearStickerVision(session.id);
    await flight.catch(() => {});
    assert.equal([...kv.keys()].some(key => key.startsWith("sticker-vision-v1:")), false);
    assert.equal((await run()).text, "机器文字");
});
