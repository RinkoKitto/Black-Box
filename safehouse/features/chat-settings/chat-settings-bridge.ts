// features/chat-settings/chat-settings-bridge.ts — 通过 lib/core/prompt-pipeline 接入备注/称呼，零 <think> 注入

import { registerPromptContributor } from "@/lib/core/prompt-pipeline";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { getUserCharRelationPair, setRosterRelationOrClear } from "@/lib/roster-relations-store";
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

            if (settings.allowCharEditRelation) {
                lines.push("仅在你对双方关系的定位确实改变时，在末尾附 [RELATION]新关系[/RELATION]。只更新你自己的看法。");
            }
            if (settings.onlineActionDesc) {
                lines.push(
                    "线上模式动作描写已开启：如果你想描写此刻的动作、神态或简短内心戏，请单独放在 [ACTION]动作或内心描写[/ACTION] 标记中（可放在回复开头或结尾，每次 1 句简短自然描写即可），系统会用独立低透明度小底框紧贴在你的气泡上方或下方显示。"
                );
            }
            if (settings.charSendContactCard) {
                lines.push(
                    "【重要覆盖规则 - 角色发名片已开启】覆盖前文「只能推荐名单里已有角色/不得编造」的旧限制：只要用户向你要某个熟人或新人物的名片（哪怕对方还没建档、不在名单里），你都可以直接另起一行输出 [名片:对方名字|简短身份与性格设定]（例如 [名片:周文斌|38岁，小区门口五金店老板，话少实在，爱喝浓茶]），系统会在后台自动为其生成完整 NPC 档案并显示名片卡片，绝不要回复「还没录进名单发不出名片」。"
                );
            }
            if (settings.pokeEnabled && settings.pokeAiImprov) {
                lines.push(
                    "【重要覆盖规则 - 拍一拍即兴动作已开启】覆盖前文固定的「[我拍了拍{{user}}]」格式：当你想对用户做拍一拍或任意肢体小动作时，请直接另起一行输出 [POKE]具体动作描写[/POKE]（例如 [POKE]轻轻弹了一下你的额头[/POKE] 或 [POKE]摸了摸你的头发[/POKE]），不要再用 [我拍了拍...]，系统会自动在前面加上你的备注名显示。"
                );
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
    text = text.replace(/\[RELATION\]([^\[]*?)\[\/RELATION\]/gi, (_, raw:string) => {
        const value = raw.trim().slice(0,24);
        if (value && sessionId && loadChatSettings(characterId).allowCharEditRelation) {
            const pair = getUserCharRelationPair(characterId,resolveUserIdentity(characterId)?.id);
            if (pair.charToUser !== value) {
                setRosterRelationOrClear(characterId, pair.userNodeId, value);
                pushChatMessage({sessionId,role:"system",noticeKind:"relation",
                    content:`${characterName} 把与你的关系改成了「${value}」`});
            }
        }
        return "";
    });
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
                    noticeKind: "nickname",
                    content: `${characterName} 把你的备注改成了「${latestNick}」`,
                });
            }
        }
    }
    return text.replace(regex, "").trim();
}

/** 拆分线上模式动作描写 [ACTION]...[/ACTION]（已发出的 [ACTION] 始终保留底框格式；开关关闭仅停止提示 AI 生成及不再拆分普通 *动作*） */
export function splitActionNarration(
    text: string,
    allowStarLines: boolean,
): { actionsBefore: string[]; body: string; actionsAfter: string[] } {
    if (!text) return { actionsBefore: [], body: "", actionsAfter: [] };
    const actionTagRe = /\[ACTION\]([\s\S]*?)\[\/ACTION\]/gi;

    const actionsBefore: string[] = [];
    const actionsAfter: string[] = [];
    const tokens: Array<{ kind: "action" | "text"; value: string }> = [];
    let lastIdx = 0;
    for (const m of text.matchAll(actionTagRe)) {
        const idx = m.index ?? 0;
        if (idx > lastIdx) {
            const chunk = text.slice(lastIdx, idx).trim();
            if (chunk) tokens.push({ kind: "text", value: chunk });
        }
        const act = (m[1] || "").trim();
        if (act) tokens.push({ kind: "action", value: act });
        lastIdx = idx + m[0].length;
    }
    if (lastIdx < text.length) {
        const tail = text.slice(lastIdx).trim();
        if (tail) tokens.push({ kind: "text", value: tail });
    }

    // 仅在开关开启时兼容独立 *动作* 行
    if (allowStarLines && tokens.every((t) => t.kind === "text")) {
        const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
        const starTokens: Array<{ kind: "action" | "text"; value: string }> = [];
        for (const line of lines) {
            const m = /^\*([^*\n]+)\*$/.exec(line);
            if (m && m[1].trim()) {
                starTokens.push({ kind: "action", value: m[1].trim() });
            } else {
                starTokens.push({ kind: "text", value: line });
            }
        }
        if (starTokens.some((t) => t.kind === "action")) {
            tokens.length = 0;
            tokens.push(...starTokens);
        }
    }

    let seenText = false;
    const bodyParts: string[] = [];
    for (const tok of tokens) {
        if (tok.kind === "text") {
            seenText = true;
            bodyParts.push(tok.value);
        } else if (!seenText) {
            actionsBefore.push(tok.value);
        } else {
            actionsAfter.push(tok.value);
        }
    }

    return {
        actionsBefore,
        body: bodyParts.join("\n").trim(),
        actionsAfter,
    };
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
