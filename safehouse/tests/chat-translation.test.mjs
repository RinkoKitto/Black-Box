import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

function load(file, deps = {}) {
    const { code } = transformSync(readFileSync(new URL("../lib/" + file + ".ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" });
    const mod = { exports: {} };
    new Function("module", "exports", "require", "window", code)(mod, mod.exports, k => {
        assert.ok(k in deps, "unexpected import " + k);
        return deps[k];
    }, { dispatchEvent() {} });
    return mod.exports;
}

function fixture() {
    const rows = [];
    const prompts = [];
    const session = { id: "s", contactId: "c" };
    const data = { autoExpandTranslate: true, autoTranslate: false, translateTo: "中文", autoTranslateMyMsg: true };
    const storage = {
        loadChatMessages: () => rows, findChatSessionById: () => session, loadChatContacts: () => [],
        persistChatTranslation: async (row, value) => {
            row.mediaData = { manualTranslation: value };
            return true;
        },
    };
    const lang = load("chat-language", { "./chat-storage": storage, "@/features/chat-settings/store": { loadChatSettings: () => data } });
    const api = load("message-translate", {
        "./settings-storage": { resolveAuxiliaryApiConfig: () => ({}) },
        "./api-helpers": { simpleLLMCall: async (_, [msg]) => {
            prompts.push(msg.content);
            if (msg.content.includes("fail") && prompts.length === 1) throw new Error("offline");
            return { content: "translated" };
        } },
    });
    const auto = load("chat-auto-translate", {
        "./chat-storage": storage, "./chat-db": {}, "./chat-language": lang, "./message-translate": api,
        "./bilingual-text": load("bilingual-text"), "@/lib/ai-history": { forModel: rows => rows },
    });
    const add = (content, role = "assistant") => {
        const row = { sessionId: "s", id: String(rows.length), role, content, createdAt: new Date().toISOString() };
        rows.push(row);
        return row;
    };
    return { ...auto, ...lang, session, data, prompts, add, rows };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test("自动翻译和展开偏好独立，旧字段不会触发用户消息翻译，双语和已有译文不重复调用", async () => {
    for (const auto of [false, true]) for (const expand of [false, true]) {
        const f = fixture();
        assert.equal(f.chatLanguageSettings(f.session).autoExpandTranslate, true);
        f.session.bilingualTranslationEnabled = auto;
        f.session.collapseBilingualTranslation = !expand;
        assert.equal(f.chatLanguageSettings(f.session).autoExpandTranslate, expand);
        const msg = f.add("Hello");
        f.add("World", "user");
        f.add("Hi|你好");
        f.add("你好|hello");
        f.add("hello|こんにちは");
        f.add("retracted").isRetracted = true;
        f.add("saved").mediaData = { manualTranslation: "旧译文" };
        f.autoTranslateMessages("s", f.rows);
        f.autoTranslateUnbilingualReplies("s", 0);
        await settle();
        assert.equal(f.prompts.length, Number(auto));
        assert.equal(msg.mediaData?.manualTranslation, auto ? "translated" : undefined);
        f.session.bilingualTranslationEnabled = false;
        assert.equal(await f.translateStoredMessage("s", "1"), "");
        assert.equal(f.prompts.length, 1 + Number(auto));
        assert.equal(f.rows[1].content, "World");
        assert.equal(f.rows.at(-1).mediaData.manualTranslation, "旧译文");
    }
});

test("角色、混合语言与译文方向分离，切换译文方向不复用错误缓存", async () => {
    const f = fixture();
    assert.equal(f.getChatLanguagePrompt("s"), "");
    Object.assign(f.data, { outputLanguage: "English", secondLanguage: "无" });
    assert.doesNotMatch(f.getChatLanguagePrompt("s"), /夹杂/);
    f.data.secondLanguage = "日本語";
    assert.match(f.getChatLanguagePrompt("s"), /English.*\n.*日本語/);
    f.add("明天见");
    for (const language of ["English", "日本語"]) {
        f.data.translateTo = language;
        assert.equal(await f.translateStoredMessage("s", "0"), "");
        assert.ok(f.prompts.at(-1).includes("地道的" + language));
    }
    assert.equal(f.prompts.length, 2);
});

test("网络失败后保留原文，重绘不重试，长按单条重试成功", async () => {
    const f = fixture();
    f.session.bilingualTranslationEnabled = true;
    const msg = f.add("fail");
    f.autoTranslateMessages("s", f.rows);
    await settle();
    f.autoTranslateMessages("s", f.rows);
    await settle();
    assert.equal(f.prompts.length, 1);
    assert.equal(msg.content, "fail");
    assert.equal(msg.mediaData, undefined);
    assert.equal(await f.translateStoredMessage("s", msg.id), "");
    assert.equal(f.prompts.length, 2);
    assert.equal(msg.mediaData.manualTranslation, "translated");
});
