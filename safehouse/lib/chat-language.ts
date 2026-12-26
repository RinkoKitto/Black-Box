import { loadChatSettings } from "@/features/chat-settings/store";
import { findChatSessionById, loadChatContacts, type ChatSession } from "./chat-storage";

export const translationLanguages = ["中文", "English", "日本語"] as const;

export function chatLanguageSettings(session: ChatSession) {
    const key = session.isGroup ? `group:${session.id}`
        : loadChatContacts().find(c => c.id === session.contactId)?.characterId || session.contactId;
    const data = loadChatSettings(key);
    return {
        autoTranslate: session.bilingualTranslationEnabled ?? data.autoTranslate,
        autoExpandTranslate: session.collapseBilingualTranslation == null
            ? data.autoExpandTranslate : !session.collapseBilingualTranslation,
        outputLanguage: translationLanguages.find(l => l === data.outputLanguage) ?? "跟随人设",
        secondLanguage: translationLanguages.find(l => l === data.secondLanguage) ?? "无",
        translateTo: translationLanguages.find(l => l === data.translateTo) ?? "中文",
    };
}

export function getChatLanguagePrompt(sessionId: string): string {
    const session = findChatSessionById(sessionId);
    if (!session) return "";
    const { outputLanguage, secondLanguage } = chatLanguageSettings(session);
    return [
        outputLanguage === "跟随人设" ? "" : `角色说话时原文使用${outputLanguage}，保留角色的语气。`,
        secondLanguage === "无" || secondLanguage === outputLanguage ? "" : `可在合适的语境自然夹杂${secondLanguage}。`,
    ].filter(Boolean).join("\n");
}
