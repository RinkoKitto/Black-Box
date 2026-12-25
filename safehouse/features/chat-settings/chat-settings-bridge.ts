// features/chat-settings/chat-settings-bridge.ts — 通过 lib/core/prompt-pipeline 接入备注/称呼，零 <think> 注入

import { registerPromptContributor } from "@/lib/core/prompt-pipeline";
import { pushChatMessage } from "@/lib/chat-storage";
import { loadChatSettings, saveChatSettings } from "./store";
import { ensureMoodEngineRegistered } from "./mood-engine";

let bridgeRegistered = false;

/** 估算从本机发出的请求文本 Token 数（中文约 1.5 字/token，英文/符号约 3.8 字/token） */
export function estimateTextTokens(text: string): number {
    if (!text) return 0;
    let cjk = 0;
    let other = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code >= 0x4e00 && code <= 0x9fff) cjk++;
        else other++;
    }
    return Math.max(1, Math.ceil(cjk / 1.5 + other / 3.8));
}

export function estimateMessagesTokens(messages: Array<{ content?: unknown }>): number {
    let total = 0;
    for (const m of messages) {
        total += 4; // per-message role/framing overhead
        if (typeof m.content === "string") {
            total += estimateTextTokens(m.content);
        } else if (Array.isArray(m.content)) {
            for (const part of m.content) {
                if (part && typeof part === "object" && "text" in part && typeof (part as { text?: unknown }).text === "string") {
                    total += estimateTextTokens((part as { text: string }).text);
                } else {
                    total += 85; // image/media payload baseline
                }
            }
        }
    }
    return total;
}

export function ensureChatSettingsBridgeRegistered(): void {
    ensureMoodEngineRegistered();
    if (bridgeRegistered) return;
    bridgeRegistered = true;

    registerPromptContributor({
        id: "chat-settings-identity",
        ownerFeature: "chat-settings",
        priority: 25,
        build: (ctx) => {
            if (ctx.isGroup || !ctx.characterId) return null;
            const settings = loadChatSettings(ctx.characterId);
            const lines: string[] = [];

            if (settings.charNickname.trim()) {
                lines.push(`用户当前给你设置的备注名是「${settings.charNickname.trim()}」（你可见此备注，但不能自行修改用户对你的备注）。`);
            }
            if (settings.userNickname.trim()) {
                lines.push(`你目前称呼用户为「${settings.userNickname.trim()}」。`);
            }
            if (settings.allowCharEditUserNickname) {
                lines.push(`如果聊天中你自然决定给用户换一个新称呼/爱称，可在回复末尾附带隐藏标记 [NICKNAME]新称呼[/NICKNAME]，系统会自动更新并弹出简洁提示。`);
            }

            if (settings.minSentencesEnabled || settings.maxSentencesEnabled) {
                const rawMin = settings.minSentencesEnabled ? Math.max(1, Math.round(settings.minSentences)) : null;
                const rawMax = settings.maxSentencesEnabled ? Math.max(1, Math.round(settings.maxSentences)) : null;
                const minCount = rawMin !== null && rawMax !== null ? Math.min(rawMin, rawMax) : rawMin;
                const maxCount = rawMin !== null && rawMax !== null ? Math.max(rawMin, rawMax) : rawMax;
                if (minCount !== null && maxCount !== null) {
                    lines.push(`回复句数要求：请用自然聊天的短句分段发送（每条气泡用空行或换行隔开），本轮回复控制在 ${minCount} 到 ${maxCount} 句之间。`);
                } else if (minCount !== null) {
                    lines.push(`回复句数要求：请用自然聊天的短句分段发送（每条气泡用空行或换行隔开），本轮回复至少 ${minCount} 句。`);
                } else if (maxCount !== null) {
                    lines.push(`回复句数要求：保持精炼，本轮回复最多不超过 ${maxCount} 句（每条气泡用空行或换行隔开）。`);
                }
            }

            if (lines.length === 0) return null;
            return {
                id: "chat-settings-identity",
                position: "system_tail",
                content: `[聊天身份与备注]\n${lines.join("\n")}`,
            };
        },
    });
}

/** 从 AI 回复里提取 [NICKNAME]新称呼[/NICKNAME]，更新本地称呼并写入简洁系统提示 */
export function extractAndApplyNicknameTag(
    characterId: string,
    sessionId: string,
    characterName: string,
    text: string,
): string {
    if (!characterId || !text) return text;
    const regex = /\[NICKNAME\]([^\[]+?)\[\/NICKNAME\]/gi;
    const matches = [...text.matchAll(regex)];
    if (matches.length === 0) return text;

    const latestNick = (matches[matches.length - 1]?.[1] || "").trim().slice(0, 24);
    if (latestNick) {
        const cur = loadChatSettings(characterId);
        if (cur.allowCharEditUserNickname && cur.userNickname !== latestNick) {
            saveChatSettings(characterId, { ...cur, userNickname: latestNick });
            if (sessionId) {
                pushChatMessage({
                    sessionId,
                    role: "system",
                    content: `${characterName} 把对你的称呼改成了「${latestNick}」`,
                });
            }
        }
    }
    return text.replace(regex, "").trim();
}

/** 根据「输出设定 → 自定义打字速度」计算下一条气泡的停顿毫秒数（关闭时回退默认 800ms） */
export function computeTypingDelayMs(characterId: string, text: string): number {
    if (!characterId) return 800;
    const settings = loadChatSettings(characterId);
    if (!settings.customTypingSpeed) return 800;

    const charCount = Math.max(1, (text || "").trim().length);
    const secPerChar = Math.max(0.03, Math.min(2, settings.secPerChar || 0.15));
    const msgIntervalSec = Math.max(0.1, Math.min(10, settings.msgIntervalSec || 1.4));
    const maxWaitSec = Math.max(1, Math.min(60, settings.maxWaitSec || 12));

    // 轻微自然节奏波动（0.82 ~ 1.18），避免机械等距
    const jitter = 0.82 + Math.random() * 0.36;
    const sec = Math.min(maxWaitSec, (charCount * secPerChar + msgIntervalSec) * jitter);
    return Math.max(200, Math.round(sec * 1000));
}
