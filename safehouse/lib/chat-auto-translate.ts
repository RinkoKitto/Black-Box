import { forModel } from "@/lib/ai-history";
import {
    findChatSessionById, loadChatMessages, persistChatTranslation, type ChatMessage,
} from "./chat-storage";
import { chatDb } from "./chat-db";
import { isMostlyChineseText, splitBilingualText } from "./bilingual-text";
import { chatLanguageSettings } from "./chat-language";
import { translateChatMessageText } from "./message-translate";

const queues = new Map<string, Promise<void>>();
const requests = new Map<string, Promise<string>>();
const attempted = new Set<string>();

function keyOf(msg: ChatMessage, target: string) {
    return JSON.stringify([msg.sessionId, msg.id, msg.content, target]);
}

function translate(msg: ChatMessage, target: string, automatic: boolean): Promise<string> {
    const key = keyOf(msg, target);
    const pending = requests.get(key);
    if (pending) return pending;
    const task = (async () => {
        const result = await translateChatMessageText(msg.content, { language: target });
        if (!result.content) return result.error || "翻译失败，长按消息重试";
        const session = findChatSessionById(msg.sessionId);
        if (!session) return "会话已删除";
        const settings = chatLanguageSettings(session);
        if (settings.translateTo !== target || (automatic && !settings.autoTranslate)) return "翻译设置已变更";
        if (!await persistChatTranslation(msg, result.content)) return "消息已变更";
        window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: msg.sessionId } }));
        return "";
    })().catch(() => "翻译失败，长按消息重试").finally(() => requests.delete(key));
    requests.set(key, task);
    return task;
}

export async function translateStoredMessage(sessionId: string, id: string) {
    const session = findChatSessionById(sessionId);
    const msg = loadChatMessages(sessionId, 50).find(m => m.id === id) ?? await chatDb.messages.get(id);
    if (!session || !msg || msg.isRetracted || msg.sessionId !== sessionId) return "找不到原消息";
    return translate(msg, chatLanguageSettings(session).translateTo, false);
}

export function autoTranslateMessages(sessionId: string, messages: ChatMessage[]): void {
    const initial = findChatSessionById(sessionId);
    if (!initial || !chatLanguageSettings(initial).autoTranslate) return;
    const targets = forModel(messages).filter(m =>
        m.sessionId === sessionId && m.role === "assistant" && !m.isRetracted && !m.isTyping && m.status !== "rejected" &&
        (!m.mediaType || ["text", "quote"].includes(m.mediaType)) &&
        /\p{L}/u.test(m.content) && !m.mediaData?.manualTranslation && !splitBilingualText(m.content));
    if (!targets.length) return;
    const prev = queues.get(sessionId) ?? Promise.resolve();
    const task = prev.then(async () => {
        for (const msg of targets) {
            const session = findChatSessionById(sessionId);
            if (!session) break;
            const { autoTranslate, translateTo } = chatLanguageSettings(session);
            if (!autoTranslate) break;
            if (translateTo === "中文" && isMostlyChineseText(msg.content)) continue;
            const key = keyOf(msg, translateTo);
            if (attempted.has(key)) continue;
            // 两个生成入口与重开窗口可能重叠。失败后由用户逐条重试。
            attempted.add(key);
            if (attempted.size > 256) attempted.delete(attempted.values().next().value!);
            await translate(msg, translateTo, true);
        }
    }).catch(err => console.warn("[autoTranslate] failed:", err));
    queues.set(sessionId, task);
    void task.finally(() => { if (queues.get(sessionId) === task) queues.delete(sessionId); });
}

export function autoTranslateUnbilingualReplies(sessionId: string, sinceMs: number): void {
    const recent = loadChatMessages(sessionId, 64).filter(m => Date.parse(m.createdAt) >= sinceMs);
    autoTranslateMessages(sessionId, recent);
}
