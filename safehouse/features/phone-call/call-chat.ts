// One explicit user request can deliver one emoji to this conversation only.
export async function resolveCallChatReply(raw: string, utterance: string, send: (emoji: string) => Promise<boolean>) {
    const tag = raw.match(/\[CHAT_EMOJI:([^\]\n]*)\]/i);
    const spoken = raw.replace(/\[CHAT_EMOJI:[^\]\n]*\]/gi, "").trim();
    const requested = /(?:发|传|send).{0,20}(?:表情|emoji)/i.test(utterance)
        && !/(?:不|别|停|取消|勿|禁止|don.t|not).{0,8}(?:发|传|send)/i.test(utterance);
    if (!tag) {
        if (requested && /发了|发好|发给你了|发过去|发完|发到|已发|sent it/i.test(raw)) {
            const explicit = raw.match(/\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?/u)?.[0];
            const thumb = /大拇指|点赞|竖拇指/.test(raw + utterance);
            const fallback = explicit || (thumb ? "👍" : "");
            if (fallback && await send(fallback).catch(() => false)) return "发了，你看看聊天。";
            return "这次还没发表情。";
        }
        return raw;
    }
    const emoji = tag[1].trim();
    if (!requested || !/^\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?(?:\u200D\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)*$/u.test(emoji)
        || emoji.length > 32) return "我没发表情。";
    const sent = await send(emoji).catch(() => false);
    return sent ? spoken || "发了，看看聊天。" : "这次没能确认发送成功。";
}
