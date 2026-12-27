import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { buildSync } from "esbuild";
import { createRequire } from "node:module";
import "fake-indexeddb/auto";

const bundle = buildSync({
    stdin: { contents: [
        "lib/builtin-preset", "lib/llm-prompt-assembler", "lib/llm-provider-adapter",
        "features/prompt-studio/catalog", "features/prompt-studio/store", "features/prompt-studio/redact", "features/prompt-studio/upgrade",
        "lib/kv-db", "lib/pending-writes", "lib/rich-message-parser", "lib/prompt-time",
        "lib/chat-engine", "lib/debug-store", "lib/settings-storage", "lib/character-storage",
    ].map(path => 'export * from "./' + path + '";').join("\n"), resolveDir: process.cwd() },
    bundle: true, write: false, platform: "node", format: "cjs", loader: { ".css": "empty", ".svg": "empty" },
    logLevel: "silent",
}).outputFiles[0].text;

async function boot() {
    const mod = {};
    new Function("module", "require", bundle)(mod, createRequire(import.meta.url));
    globalThis.window = new EventTarget();
    globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, length: 0 };
    Object.assign(window, { localStorage, setTimeout, clearTimeout, indexedDB });
    await mod.exports.hydrateKvDb();
    return mod.exports;
}

test("Studio → assembler → adapter → local HTTP and in-memory debug", async t => {
    let api = await boot();
    const received = [];
    const server = createServer(async (req, res) => {
        let body = "";
        req.setEncoding("utf8");
        for await (const chunk of req) body += chunk;
        received.push(JSON.parse(body));
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "收到" } }] }));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const config = { provider: "OpenAI", baseUrl: "http://127.0.0.1:" + server.address().port + "/v1", apiKey: "fixture-only", defaultModel: "test" };
    const preset = api.createBuiltinPreset();
    const before = JSON.stringify(preset);
    const assemble = () => api.assemblePromptPayload({
        preset, character: { id: "c", name: "洛", persona: "修钟人" }, userName: "澄",
        history: [{ role: "user", content: "海风", createdAt: "2026-02-03T05:00:00Z" }],
        regexes: [], appTags: ["chat", "text"], timeAware: true,
        worldBooks: [{ entries: [{ constant: true, content: "风铃街" }] }],
        coreMemories: "旧钟", longTermMemories: "长桥", customStickerNames: "小云",
    });
    async function send() {
        await api.sendLLMRequest(config, preset, assemble(), [], {}, { debugSessionId: "s" });
        const snapshot = api.getDebugPromptSnapshot();
        assert.deepEqual(snapshot.body, received.at(-1));
        assert.equal(snapshot.preview, false);
        assert.ok(snapshot.messages.some(m => m.marker?.startsWith("chat_output_format")));
        assert.ok(snapshot.omitted.some(m => m.includes("场景不匹配")));
        assert.ok(!JSON.stringify(snapshot).includes(config.apiKey));
        return JSON.stringify(received.at(-1));
    }
    const first = await send();
    for (const value of ["按洛的性格", "修钟人", "旧钟", "长桥", "风铃街", "小云", "撤回", "语音条", "引用"]) assert.ok(first.includes(value), value);
    assert.doesNotMatch(first, /15 Chinese|offended|对不上号|思维链中|发朋友圈指令|_debugMeta/);
    const upgraded = structuredClone(preset);
    const edited = upgraded.prompts.find(p => p.identifier === "chat_output_reminder");
    edited.content = "自定义契约";
    api.refreshFactoryText(upgraded, () => {
        const next = api.createBuiltinPreset();
        next.prompts.find(p => p.identifier === "chat_output_format").content = "新默认";
        return next;
    });
    assert.equal(edited.content, "自定义契约");
    assert.equal(upgraded.prompts.find(p => p.identifier === "chat_output_format").content, "新默认");
    const draft = { enabled: true, text: "蓝帆{{char}}和{{user}} {{timeContext}}" };
    api.saveModule("chat.style", draft);
    assert.match(await send(), /蓝帆洛和澄/);
    await api.flushPendingWrites();
    delete globalThis.window;
    api = await boot();
    assert.equal(api.readModule("chat.style").text, draft.text);
    assert.match(await send(), /蓝帆洛和澄/);
    api.saveModule("chat.style", { ...draft, enabled: false });
    assert.doesNotMatch(await send(), /蓝帆|按洛的性格/);
    api.saveModule("chat.style");
    assert.match(await send(), /按洛的性格/);
    assert.equal(JSON.stringify(preset), before);
    const custom = { ...preset, builtIn: false };
    assert.equal(api.runtimePrompts(custom), custom.prompts);
    const tools = [{ name: "lookup", description: "查询", parameters: { type: "object", properties: {} } }];
    const messages = api.toLlmRequestMessages(assemble());
    messages.push({ role: "assistant", content: "", toolCalls: [{ id: "t1", name: "lookup", args: {} }] },
        { role: "tool", name: "lookup", toolCallId: "t1", content: "虚构结果" });
    await api.sendLLMToolRequest(config, preset, messages, tools, [], {}, { debugSessionId: "s", debugRound: 2 });
    assert.equal(api.getDebugPromptSnapshot().round, 2);
    assert.deepEqual(api.getDebugPromptSnapshot().body, received.at(-1));
    for (const provider of ["Anthropic", "Google"]) {
        const cfg = { ...config, provider, baseUrl: "" };
        const request = api.buildProviderRequest(cfg, preset, messages, { tools });
        const snapshot = api.publishDebugPromptSnapshot({ config: cfg, request, preset, preview: true, requestKind: "native-tools" });
        assert.ok(snapshot.body.system || snapshot.body.systemInstruction);
        assert.ok(snapshot.body.tools.length);
        assert.equal(api.getPromptHistory()[1].round, 2);
    }
    const gap = api.buildTurnGapNote([{ createdAt: "2026-01-01T01:00Z" }, { createdAt: "2026-01-01T03:00Z" }]);
    assert.match(gap, /2 小时/);
    assert.doesNotMatch(gap, /吃完/);
    const parsed = api.parseAIResponse("一\n\n二\n\n[引用:海风]好\n\n[撤回]\n\n[表情包:小云]\n\n[语音条:好]\n\n[我拍了拍澄]", []);
    assert.ok(parsed.parts.length >= 7);
    for (const type of ["quote", "recall", "sticker", "poke", "audio"]) assert.ok(parsed.parts.some(p => p.mediaType === type), type);
    api.saveCharacters([{ id: "c", name: "洛", persona: "修钟人" }]);
    api.saveApiConfigs([{ ...config, id: "a", name: "fixture" }]);
    api.saveBindingConfig({ ...api.loadBindingConfig(), globalDefaults: { apiConfigId: "a", presetId: preset.id } });
    api.savePresets([preset]);
    const session = { id: "s", contactId: "c" };
    const history = [{ id: "m", sessionId: "s", role: "user", content: "海风", createdAt: "2026-02-03T05:00:00Z", status: "sent" }];
    const options = { appTags: ["chat", "text"] };
    api.saveModule("chat.style", draft);
    await api.generateChatCompletion(session, history, options);
    assert.match(JSON.stringify(received.at(-1)), /蓝帆洛/);
    assert.deepEqual(api.getDebugPromptSnapshot().body, received.at(-1));
    const preview = await api.previewPromptRequestSnapshot(session, history, options);
    assert.ok(preview.preview);
    assert.equal(api.getPromptHistory()[1].preview, false);
    assert.match(JSON.stringify(preview.body), /蓝帆洛/);
    api.saveModule("chat.style");
    const group = () => JSON.stringify(api.assembleGroupPromptPayload({
        members: [{ character: { name: "洛", id: "c" }, worldBooks: [] }],
        history: [], preset, regexes: [], appTags: ["group_chat","text"], groupName: "群岛",
    }));
    assert.match(group(), /各成员按自己的性格/);
    api.saveModule("group.style", { enabled: false, text: api.readModule("group.style").text });
    assert.doesNotMatch(group(), /各成员按自己的性格/);
    assert.match(group(), /角色名/);
    const repeated = { ...history[0], role: "assistant", content: "蓝风筝会飞过长长的木桥" };
    const duplicates = [repeated, { ...repeated, id: "m2" }, history[0]];
    const show = async () => JSON.stringify((await api.previewPromptRequestSnapshot(session, duplicates, options)).body);
    assert.match(await show(), /复读提醒/);
    api.saveModule("history.collapse", { enabled: false, text: "" });
    const full = await show();
    assert.doesNotMatch(full, /复读提醒/);
    assert.equal(full.split(repeated.content).length, 3);
    api.kvSet("safehouse.prompt-studio.v1", JSON.stringify({
        "chat.style": { text: "保留覆盖", enabled: true, baseline: "旧默认" },
        retired: { text: "停用内容", enabled: true },
    }));
    assert.equal(api.readModule("chat.style").previous, "旧默认");
    assert.equal(api.readModule("chat.style").text, "保留覆盖");
    assert.doesNotMatch(JSON.stringify(assemble()), /停用内容/);
    const masked = api.redact({ Authorization: "private", params: { access_token: "private" }, text: "Bearer private ?key=private fixture-only" }, config.apiKey);
    assert.doesNotMatch(JSON.stringify(masked), /private|fixture-only/);
});

test("settings edits persist per preset and reject stale or dynamic changes", async () => {
    const api = await boot();
    await api.ensureSettingsStorageHydrated();
    const original = api.loadPresets().find(p => p.builtIn);
    api.savePresets([original, { ...original, builtIn: false, id: "sample-custom" }]);
    const get = id => api.catalog(id).find(e => e.id === "chat_output_format");
    const custom = get("sample-custom");
    await api.saveTemplate(custom, "虚构指令");
    assert.equal(get("sample-custom").current, "虚构指令");
    assert.notEqual(get(original.id).current, "虚构指令");
    await assert.rejects(api.saveTemplate(custom, "过期"), /已变化/);
    await assert.rejects(api.saveTemplate(api.catalog().find(e => e.id === "tools"), "替换"), /非空模板/);
    const builtin = get(original.id);
    await api.saveTemplate(builtin, "蓝帆");
    assert.equal(get(original.id).current, "蓝帆");
    await api.saveTemplate(get(original.id), builtin.raw);
    assert.equal(get(original.id).current, builtin.current);
});
