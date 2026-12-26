// Narrow public interface for consumers outside the settings screens.
import { loadChatSettings, saveChatSettings } from "./store";
import type { SafehouseChatSettingsData } from "./types";

export function getCallPreferences(characterId: string) {
    const { callSilenceMode, callTtsEnabled, allowAiHangup, useCustomApi,
        customApiKey, customApiUrl, customModel, userNickname, mood,
        useCustomTemp, customTemp } = loadChatSettings(characterId);
    return { callSilenceMode, callTtsEnabled, allowAiHangup, useCustomApi,
        customApiKey, customApiUrl, customModel, userNickname, mood, useCustomTemp, customTemp };
}

export function setCallSilenceMode(characterId: string, mode: SafehouseChatSettingsData["callSilenceMode"]) {
    saveChatSettings(characterId, { ...loadChatSettings(characterId), callSilenceMode: mode });
}
