// features/chat-settings/store.ts — 基于 lib/core/kv-store 与 event-bus 的聊天设定持久化接口

import { createKvStore } from "@/lib/core/kv-store";
import { DEFAULT_SHIP_THRESHOLD } from "@/features/chat-history/model";
import { emitAppEvent } from "@/lib/core/event-bus";
import {
    DEFAULT_SECTION_ORDER,
    type ChatSettingsSectionId,
    type ChatSettingsUiState,
    type MoodSystemConfig,
    type SafehouseChatSettingsData,
} from "./types";

const perCharacterStore = createKvStore<Record<string, Partial<SafehouseChatSettingsData>>>(
    "safehouse-chat-settings-v2",
    {},
);

const globalUiStore = createKvStore<ChatSettingsUiState>("safehouse-chat-settings-ui-v2", {
    viewMode: "category",
    sectionOrder: [...DEFAULT_SECTION_ORDER],
    voiceLibrary: [],
    presets: [],
});

export function createDefaultMoodConfig(): MoodSystemConfig {
    return {
        enabled: true,
        decaySpeed: "standard",
        maxActive: 0,
        entries: [],
        unresolved: [],
        archive: [],
    };
}

export function createDefaultChatSettings(): SafehouseChatSettingsData {
    return {
        charNickname: "",
        userNickname: "",
        allowCharEditUserNickname: true,
        userPerceivedRelation: "",
        charPerceivedRelation: "",
        allowCharEditRelation: true,
        syncRosterRelation: true,

        muteBanner: false,
        rerollVersionPicker: true,
        showConsoleToken: false,
        showThinkingChain: false,
        presetId: "",
        useCustomApi: false,
        customApiUrl: "",
        customApiKey: "",
        customModel: "",
        useCustomTemp: false,
        customTemp: 0.85,
        enableCharImageGen: true,
        enableMomentsImageGen: true,
        streamMode: "global",

        mood: createDefaultMoodConfig(),

        minSentencesEnabled: false,
        minSentences: 2,
        maxSentencesEnabled: false,
        maxSentences: 6,
        customTypingSpeed: false,
        secPerChar: 0.15,
        msgIntervalSec: 1.4,
        maxWaitSec: 12,

        customAppFeedEnabled: true,

        callEnabled: true,
        callTtsEnabled: true,
        allowAiHangup: true,
        callSilenceMode: "random",

        imageQuality: "auto",
        saveVisionSummary: true,
        letCharSeeUserAvatar: true,
        allowCharChangeAvatar: false,

        fileAttachments: true,
        onlineActionDesc: false,
        npcLinkageEnabled: true,
        npcMessageMode: "merge",
        autoOfflineInvite: false,
        delayedAutoReply: false,
        delayMinMinutes: 1,
        delayMaxMinutes: 10,
        charSendContactCard: false,
        charSubtext: false,
        keywordEffectsEnabled: true,
        letCharKnowEffects: true,
        pokeEnabled: true,
        pokeShowNickname: false,
        pokeUserTemplates: ["拍了拍{char}的脑袋"],
        pokeAiImprov: true,

        allowEditOwnSchedule: true,
        allowEditUserSchedule: false,
        allowEmojiReact: true,
        allowShareMusic: true,
        socialSimEnabled: false,

        streakEnabled: true,
        shipThreshold: DEFAULT_SHIP_THRESHOLD,
        streakIcon: "🔥",
        interactionBadges: {
            spark: { enabled: true },
            big_spark: { enabled: true },
            hot_chat: { enabled: false },
            boat: { enabled: false },
            ship: { enabled: true },
            bond_space: { enabled: false },
        },

        stickersEnabled: true,
        stickerScope: "all",
        stickerReadAll: false,
        stickerGroups: "all",
        stickerSuggestions: true,
        stickerVision: false,
        stickerVisionName: false,
        useMyStickers: true,
        allowStealMyStickers: true,
        stickerVisionCache: true,

        allowCharChangeSong: true,
        charChangeSongScope: "all",

        autoTranslate: false,
        autoExpandTranslate: true,
        outputLanguage: "跟随人设",
        secondLanguage: "无",
        translateTo: "中文",

        timeMode: "real",
        customTimeText: "",
        longDistanceEnabled: false,
        userVirtualPlace: "",
        userRealCity: "",
        charVirtualPlace: "",
        charRealCity: "",
        weatherOnlyNoTimezone: true,

        voiceEnabled: false,
        autoGenerateVoice: false,
        voiceLanguage: "自动",
        voiceProvider: "ElevenLabs",
        voiceId: "",
        elevenLabs: {
            stability: 0.35,
            similarityBoost: 0.65,
            style: 0.0,
            speakerBoost: true,
            autoEmotion: true,
            speed: 1.0,
            pronunciationDict: "",
        },

        phonePeekEnabled: false,
        peekApps: {
            messages: true,
            calendar: true,
            moments: false,
            wallet: false,
            forum: false,
        },
        peekAskFirst: true,
        peekAllowActions: false,
        lockedSessionIds: [],

        mascotEnabled: false,

        showReadStatus: true,
        myBubbleBg: "#3b82f6",
        myBubbleText: "#ffffff",
        theirBubbleBg: "#ffffff",
        theirBubbleText: "#1e293b",
        myBubbleCss: "",
        theirBubbleCss: "",
        quoteShowMyName: true,
        fontSize: 15,
        avatarSize: 38,
        showChatAvatars: false,
    };
}

// 旧备份和预设可能含有已下线的开关，读入时一并丢弃。
function currentSettings<T extends Partial<SafehouseChatSettingsData>>(input: T): T {
    const result = { ...input };
    delete (result as Record<string, unknown>).autoTranslateMyMsg;
    delete (result as Record<string, unknown>).streakDays;
    delete (result as Record<string, unknown>).lastChatDate;
    delete (result as Record<string, unknown>).avatarShape;
    delete (result as Record<string, unknown>).keyboardDeleteSense;
    delete (result as Record<string, unknown>).keyboardDeleteThreshold;
    if (result.notices) {
        const {favorite,thought,nickname,relation,avatar,tools} = result.notices;
        result.notices = {favorite,thought,nickname,relation,avatar,tools};
        for (const key of Object.keys(result.notices) as (keyof typeof result.notices)[]) {
            if (result.notices[key] !== false) delete result.notices[key];
        }
    }
    return result;
}

export function loadChatSettings(characterId: string): SafehouseChatSettingsData {
    const def = createDefaultChatSettings();
    if (!characterId) return def;
    const all = perCharacterStore.load();
    const raw = all[characterId];
    if (!raw || typeof raw !== "object") return def;
    return {
        ...def,
        ...currentSettings(raw),
        shipThreshold: DEFAULT_SHIP_THRESHOLD,
        interactionBadges: {
            ...def.interactionBadges,
            ...(raw.interactionBadges || {}),
        },
        mood: {
            ...def.mood,
            ...(raw.mood || {}),
            entries: Array.isArray(raw.mood?.entries) ? raw.mood.entries : [],
            unresolved: Array.isArray(raw.mood?.unresolved) ? raw.mood.unresolved : [],
            archive: Array.isArray(raw.mood?.archive) ? raw.mood.archive : [],
        },
        elevenLabs: {
            ...def.elevenLabs,
            ...(raw.elevenLabs || {}),
        },
        peekApps: {
            ...def.peekApps,
            ...(raw.peekApps || {}),
        },
        pokeUserTemplates: Array.isArray(raw.pokeUserTemplates)
            ? raw.pokeUserTemplates
            : def.pokeUserTemplates,
        lockedSessionIds: Array.isArray(raw.lockedSessionIds)
            ? raw.lockedSessionIds
            : [],
    };
}

export function saveChatSettings(characterId: string, data: SafehouseChatSettingsData): void {
    if (!characterId) return;
    perCharacterStore.update((all) => ({
        ...all,
        [characterId]: currentSettings(data),
    }));
    queueMicrotask(() => {
        emitAppEvent("chat-settings-updated", { characterId });
    });
}

export function loadChatSettingsUiState(): ChatSettingsUiState {
    const raw = globalUiStore.load();
    const valid = new Set<string>(DEFAULT_SECTION_ORDER);
    const savedOrder = Array.isArray(raw.sectionOrder)
        ? raw.sectionOrder.filter((id): id is ChatSettingsSectionId => valid.has(id))
        : [];
    // Preserve custom orders. Move only the former default and older layouts missing this section.
    const previous: ChatSettingsSectionId[] = DEFAULT_SECTION_ORDER.filter(id => id !== "notices");
    previous.splice(1, 0, "notices");
    if (savedOrder.length === previous.length && savedOrder.every((id,i) => previous[i] === id)) {
        savedOrder.splice(1,1);
    }
    if (!savedOrder.includes("notices") && savedOrder.includes("phonePeek")) {
        savedOrder.splice(savedOrder.indexOf("phonePeek")+1,0,"notices");
    }
    for (const id of DEFAULT_SECTION_ORDER) {
        if (!savedOrder.includes(id)) savedOrder.push(id);
    }
    return {
        viewMode: raw.viewMode === "native" ? "native" : "category",
        sectionOrder: savedOrder,
        voiceLibrary: Array.isArray(raw.voiceLibrary) ? raw.voiceLibrary : [],
        presets: Array.isArray(raw.presets) ? raw.presets.map(p => ({ ...p, data: currentSettings(p.data) })) : [],
    };
}

export function saveChatSettingsUiState(state: ChatSettingsUiState): void {
    globalUiStore.save({ ...state, presets: state.presets.map(p => ({ ...p, data: currentSettings(p.data) })) });
}
