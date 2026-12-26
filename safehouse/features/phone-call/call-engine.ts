import { canForwardEmoji } from "@/features/stickers/policy";
import { forModel } from "@/lib/ai-history";
// features/phone-call/call-engine.ts — 电话专用对话引擎（复用主 API/音色/近期聊天/心情/关系网 + 沉默自然接话 + AI 主动挂断）

import type { Character } from "@/lib/character-types";
import type { ApiConfig } from "@/lib/settings-types";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "@/lib/settings-storage";
import { loadChatAppSettings, loadChatMessages } from "@/lib/chat-storage";
import { chatWorld } from "@/features/chat-settings/world";
import { getChatLanguagePrompt } from "@/lib/chat-language";
import { buildChatCompletionsUrl, buildRequestHeaders, determineBaseUrl, extractLLMContent, simpleLLMCall } from "@/lib/api-helpers";
import { httpFetch } from "@/lib/native-http";
import { resolveVoiceConfig, synthesizeSpeech } from "@/lib/tts-service";
import { getCallPreferences } from "@/features/chat-settings";
import { getUserCharRelationPair } from "@/lib/roster-relations-store";
import type { CallMode, CallTurn } from "./types";

const HANGUP_REGEX = /\[HANGUP\]/gi;

/** 将角色回复按自然换行拆成多条短气泡；单行时保持原样 */
export function splitCallReplyBubbles(text: string): string[] {
    const trimmed = (text || "").trim();
    if (!trimmed) return [];
    const lines = trimmed
        .split(/\r?\n+/)
        .map((line) => line.trim())
        .filter(Boolean);
    return lines.length > 0 ? lines : [trimmed];
}

export function resolveCallApiConfig(characterId: string): ApiConfig | null {
    const settings = getCallPreferences(characterId);
    const all = loadApiConfigs();
    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, characterId, "chat");
    const bound = (slot.apiConfigId && all.find((c) => c.id === slot.apiConfigId)) || all.find((c) => Boolean(c.apiKey)) || null;

    if (settings.useCustomApi && (settings.customApiKey.trim() || settings.customApiUrl.trim() || settings.customModel.trim())) {
        return {
            id: bound?.id || "custom-call",
            name: bound?.name || "专属 API",
            provider: bound?.provider || "Custom",
            baseUrl: settings.customApiUrl.trim() || bound?.baseUrl || "",
            apiKey: settings.customApiKey.trim() || bound?.apiKey || "",
            defaultModel: settings.customModel.trim() || bound?.defaultModel || "",
            enableImageRecognition: bound?.enableImageRecognition ?? true,
            enableImageGeneration: bound?.enableImageGeneration ?? false,
        };
    }
    return bound;
}

function buildCallSystemPrompt(params: {
    character: Character;
    sessionId: string;
    mode: CallMode;
    allowAiHangup: boolean;
    hasVideoFrame: boolean;
}): string {
    const { character, sessionId, mode, allowAiHangup, hasVideoFrame } = params;
    const settings = getCallPreferences(character.id);
    const userIdentity = resolveUserIdentity(character.id);
    const userName = settings.userNickname.trim() || userIdentity?.name || "用户";
    const rel = getUserCharRelationPair(character.id, userIdentity?.id);
    const world = chatWorld(character, loadChatAppSettings().timeAware);

    const recentMsgs = forModel(loadChatMessages(sessionId, 10))
        .filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim())
        .slice(-8);

    const moodLines = settings.mood.enabled && settings.mood.entries.length > 0
        ? settings.mood.entries.map((m) => `${m.depth === "deep" ? "深层" : "浅层"}「${m.label}」`).join("、")
        : "";

    const blocks: string[] = [
        `你现在正在和${userName}打${mode === "video" ? "视频电话" : "语音电话"}。请完全以「${character.name}」的本人身份、口语化、自然地对话。`,
        character.persona ? `【你的人设】\n${character.persona}` : "",
        (userIdentity?.bio || userIdentity?.customSettings)
            ? `【对方信息（${userName}）】\n${[userIdentity.bio, userIdentity.customSettings].filter(Boolean).join("\n")}`
            : "",
        (rel.userToChar || rel.charToUser)
            ? `【你们的关系】对方视你为「${rel.userToChar || "未定"}」，你视对方为「${rel.charToUser || rel.userToChar || "未定"}」。`
            : "",
        world.time.timeContext,
        world.places,
        getChatLanguagePrompt(sessionId),
        moodLines ? `【你此刻的心境】${moodLines}` : "",
        recentMsgs.length > 0
            ? `【最近的文字聊天（含通话期间）】\n${recentMsgs
                .map((m) => `${m.role === "user" ? userName : character.name}：${m.content.slice(0, 120)}`)
                .join("\n")}`
            : "",
        [
            "【通话回复要求】",
            canForwardEmoji(character.id) ? "仅当对方本轮明确要求你给聊天发表情时，在口头回复末尾加 [CHAT_EMOJI:😊]，替换成你选的一个 emoji。系统会先发送再说话。没带该标记时不要声称已发送。" : "本聊天已关闭表情发送。",
            "1. 像真实打电话一样口语化、自然简短（通常 1~3 句）；如果一句话说完有自然停顿想接着补一句，可以用换行分成多条短句，不要写长篇大论、不要用 Markdown 列表、不要加舞台括号动作描写。",
            hasVideoFrame ? "2. 对方打开了摄像头，你可以自然结合画面里看到的内容回应，但不用像机器人一样逐项报景。" : "",
            allowAiHangup
                ? "3. 如果对话自然走到道别、你确实有急事、或语境里你决定先挂断电话，在说完最后一句话后于末尾附带隐藏标记 [HANGUP]，系统会自动挂断；平时不要随意附带。"
                : "3. 不要主动挂断电话，也不要输出 [HANGUP]。",
        ].filter(Boolean).join("\n"),
    ];

    return blocks.filter(Boolean).join("\n\n");
}

export async function requestCallReply(params: {
    character: Character;
    sessionId: string;
    mode: CallMode;
    turns: CallTurn[];
    trigger: "greeting" | "user" | "silence";
    silenceMinutes?: number;
    frameDataUrl?: string | null;
    toolsPrompt?: string;
    reserveRequest: () => boolean;
    signal?: AbortSignal;
}): Promise<{ text: string; shouldHangup: boolean; error?: string }> {
    const apiConfig = resolveCallApiConfig(params.character.id);
    if (!apiConfig || !apiConfig.apiKey) {
        return { text: "", shouldHangup: false, error: "请先在设置中配置可用的 API" };
    }

    const settings = getCallPreferences(params.character.id);
    const allowAiHangup = Boolean(settings.allowAiHangup);
    const systemPrompt = buildCallSystemPrompt({
        character: params.character,
        sessionId: params.sessionId,
        mode: params.mode,
        allowAiHangup,
        hasVideoFrame: Boolean(params.frameDataUrl),
    }) + (params.toolsPrompt ? "\n" + params.toolsPrompt : "");

    const historyMessages: Array<{ role: string; content: string }> = params.turns
        .filter((t) => t.role === "user" || t.role === "assistant")
        .slice(-16)
        .map((t) => ({ role: t.role, content: t.text }));

    if (params.trigger === "greeting") {
        historyMessages.push({
            role: "user",
            content: `（电话刚刚接通，请自然地说一声开场白，比如喂一声或打个招呼）`,
        });
    } else if (params.trigger === "silence") {
        const mins = params.silenceMinutes ?? 1;
        const waitDesc = mins < 1 ? "大概半分钟" : `大约 ${Math.max(1, Math.round(mins))} 分钟`;
        historyMessages.push({
            role: "user",
            content: `（电话一直挂着，两边安静陪着过了${waitDesc}，对方暂时没出声。请像真正挂着语音陪伴一样自然接一句：可以聊聊安静这会儿你脑海里冒出的念头、身边的小动静、突然想分享的小事，或轻声关心地问问对方在忙什么/怎么了——不要每次都机械追问“怎么不讲话”。）`,
        });
    }

    const temperature = settings.useCustomTemp ? settings.customTemp : 0.85;

    // 若视频通话开启摄像头且抓到了画面，先尝试 OpenAI 兼容多模态发送；失败自动降级纯文本
    if (params.frameDataUrl && apiConfig.provider !== "Anthropic" && apiConfig.provider !== "Google") {
        try {
            const baseUrl = determineBaseUrl(apiConfig);
            if (baseUrl) {
                const url = buildChatCompletionsUrl(baseUrl);
                const headers = buildRequestHeaders(apiConfig, baseUrl);
                const lastIdx = historyMessages.length - 1;
                const payloadMessages = [
                    { role: "system", content: systemPrompt },
                    ...historyMessages.map((m, idx) =>
                        idx === lastIdx && m.role === "user"
                            ? {
                                role: "user",
                                content: [
                                    { type: "text", text: m.content },
                                    { type: "image_url", image_url: { url: params.frameDataUrl } },
                                ],
                            }
                            : m
                    ),
                ];
                if (!params.reserveRequest()) return { text: "", shouldHangup: false, error: "自动接话额度已用完" };
                const res = await httpFetch(url, {
                    method: "POST",
                    headers,
                    body: JSON.stringify({
                        model: apiConfig.defaultModel,
                        messages: payloadMessages,
                        temperature,
                    }),
                    signal: params.signal,
                });
                if (res.ok) {
                    const json = await res.json();
                    const raw = extractLLMContent(json, apiConfig.provider);
                    if (raw) {
                        const shouldHangup = allowAiHangup && HANGUP_REGEX.test(raw);
                        return { text: raw.replace(HANGUP_REGEX, "").trim(), shouldHangup };
                    }
                }
            }
        } catch (err) {
            if (params.signal?.aborted) return { text: "", shouldHangup: false };
            console.warn("[PhoneCall] Vision frame request fallback to text:", err);
        }
    }

    if (params.signal?.aborted || !params.reserveRequest()) {
        return { text: "", shouldHangup: false, error: "已停止自动接话" };
    }
    const res = await simpleLLMCall(
        apiConfig,
        [{ role: "system", content: systemPrompt }, ...historyMessages],
        { temperature, signal: params.signal },
    );

    if (!res.content) {
        return { text: "", shouldHangup: false, error: res.error || "对方信号不太好，没有回应" };
    }

    const shouldHangup = allowAiHangup && HANGUP_REGEX.test(res.content);
    const cleanText = res.content.replace(HANGUP_REGEX, "").trim();
    return { text: cleanText, shouldHangup };
}

/** 播放通话语音（自动走角色绑定的 TTS / 11labs 音色；未配置或失败时静默降级为纯字幕，返回是否实际播放） */
export async function playCallSpeech(params: {
    characterId: string;
    text: string;
    muted: boolean;
    signal?: AbortSignal;
    onAudioCreated?: (audio: HTMLAudioElement | null) => void;
}): Promise<boolean> {
    const { characterId, text, muted, signal, onAudioCreated } = params;
    if (muted || !text.trim() || signal?.aborted) return false;

    const settings = getCallPreferences(characterId);
    if (!settings.callTtsEnabled) return false;

    const voiceConfig = resolveVoiceConfig(characterId, "chat");
    if (!voiceConfig) return false;

    try {
        const blob = await synthesizeSpeech(text, voiceConfig);
        if (!blob || signal?.aborted) return false;

        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        onAudioCreated?.(audio);

        return await new Promise<boolean>((resolve) => {
            let played = false;
            const cleanup = () => {
                onAudioCreated?.(null);
                URL.revokeObjectURL(url);
                resolve(played);
            };
            const onAbort = () => {
                audio.pause();
                audio.src = "";
                cleanup();
            };
            if (signal) {
                if (signal.aborted) {
                    onAbort();
                    return;
                }
                signal.addEventListener("abort", onAbort, { once: true });
            }
            audio.onended = () => {
                signal?.removeEventListener("abort", onAbort);
                cleanup();
            };
            audio.onerror = () => {
                signal?.removeEventListener("abort", onAbort);
                cleanup();
            };
            audio.play().then(() => {
                played = true;
            }).catch(() => {
                signal?.removeEventListener("abort", onAbort);
                cleanup();
            });
        });
    } catch (err) {
        console.warn("[PhoneCall] TTS playback skipped:", err);
        return false;
    }
}
