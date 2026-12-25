// features/chat-settings/chat-settings-bridge.ts — 通过 lib/core/prompt-pipeline 接入备注/称呼，零 <think> 注入

import { registerPromptContributor } from "@/lib/core/prompt-pipeline";
import { pushChatMessage } from "@/lib/chat-storage";
import { loadChatSettings, saveChatSettings } from "./store";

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
            if (settings.userPerceivedRelation.trim() || settings.charPerceivedRelation.trim()) {
                lines.push(
                    `关系设定：用户认为你们是「${settings.userPerceivedRelation || "未定"}」，你认为你们是「${settings.charPerceivedRelation || settings.userPerceivedRelation || "未定"}」。`
                );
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
