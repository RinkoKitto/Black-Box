// features/chat-settings/types.ts — Safehouse 模块化聊天设定接口与类型定义

export type ChatSettingsViewMode = "category" | "native";

export type ChatSettingsSectionId =
    | "advanced"
    | "notices"
    | "mood"
    | "output"
    | "memory"
    | "worldbook"
    | "call"
    | "vision"
    | "scenario"
    | "autonomy"
    | "streak"
    | "stickers"
    | "listen"
    | "translation"
    | "world"
    | "voice"
    | "phonePeek"
    | "mascot"
    | "appearance";

export const DEFAULT_SECTION_ORDER: ChatSettingsSectionId[] = [
    "advanced",
    "mood",
    "output",
    "memory",
    "worldbook",
    "call",
    "vision",
    "scenario",
    "autonomy",
    "streak",
    "stickers",
    "listen",
    "translation",
    "world",
    "voice",
    "phonePeek",
    "notices",
    "mascot",
    "appearance",
];

export type MoodDepth = "shallow" | "medium" | "deep";
export type MoodDecaySpeed = "slow" | "standard" | "fast" | "very_fast";

export type MoodEntry = {
    id: string;
    label: string;
    depth: MoodDepth;
    strength: number;
    createdAt: string;
    updatedAt: string;
};

export type UnresolvedItem = {
    id: string;
    text: string;
    resolved: boolean;
    createdAt: string;
    resolvedAt?: string;
};

export type MoodSystemConfig = {
    enabled: boolean;
    decaySpeed: MoodDecaySpeed;
    maxActive: number;
    entries: MoodEntry[];
    unresolved: UnresolvedItem[];
    archive: MoodEntry[];
};

export type WorldCity = {
    label: string;
    zone: string;
    lat: number;
    lon: number;
};

export type WeatherSnapshot = {
    city: string;
    resolvedName: string;
    tempC: number;
    condition: string;
    icon: string;
    isDay: boolean;
    fetchedAt: string;
};

export type VoiceLibraryItem = {
    id: string;
    name: string;
    voiceId: string;
    provider: "ElevenLabs" | "Minimax" | "OpenAI" | "FishAudio" | "SoVITS";
};

export type ElevenLabsParams = {
    stability: number;
    similarityBoost: number;
    style: number;
    speakerBoost: boolean;
    autoEmotion: boolean;
    speed: number;
    pronunciationDict: string;
};

export type SafehouseChatSettingsData = {
    // 1. 头部与关系
    charNickname: string; // 备注名（仅你可见）
    userNickname: string; // 我的昵称（TA 对你的称呼）
    allowCharEditUserNickname: boolean;
    userPerceivedRelation: string;
    charPerceivedRelation: string;
    allowCharEditRelation: boolean;
    syncRosterRelation: boolean;

    // 2. 进阶控制
    notices?: import("@/features/message-actions/notices").NoticePreferences;
    muteBanner: boolean;
    rerollVersionPicker: boolean;
    showConsoleToken: boolean;
    showThinkingChain: boolean;
    presetId: string;
    useCustomApi: boolean;
    customApiUrl: string;
    customApiKey: string;
    customModel: string;
    useCustomTemp: boolean;
    customTemp: number;
    enableCharImageGen: boolean;
    enableMomentsImageGen: boolean;
    streamMode: "global" | "on" | "off";

    // 3. 心情系统
    mood: MoodSystemConfig;

    // 4. 输出设定
    minSentencesEnabled: boolean;
    minSentences: number;
    maxSentencesEnabled: boolean;
    maxSentences: number;
    customTypingSpeed: boolean;
    secPerChar: number;
    msgIntervalSec: number;
    maxWaitSec: number;

    // 5. 世界书与自定义 App 供稿
    customAppFeedEnabled: boolean;

    // 6. 电话设置
    callEnabled: boolean;
    callTtsEnabled: boolean;
    allowAiHangup: boolean;
    callSilenceMode: "off" | "30s" | "1m" | "2m" | "5m" | "10m" | "random";

    // 7. 视觉能力
    imageQuality: "auto" | "low" | "high";
    saveVisionSummary: boolean;
    letCharSeeUserAvatar: boolean;
    allowCharChangeAvatar: boolean;

    // 8. 场景与玩法
    fileAttachments: boolean;
    onlineActionDesc: boolean;
    npcLinkageEnabled: boolean;
    npcMessageMode: "merge" | "independent";
    autoOfflineInvite: boolean;
    delayedAutoReply: boolean;
    delayMinMinutes: number;
    delayMaxMinutes: number;
    charSendContactCard: boolean;
    charSubtext: boolean;
    keywordEffectsEnabled: boolean;
    letCharKnowEffects: boolean;
    pokeEnabled: boolean;
    pokeShowNickname: boolean;
    pokeUserTemplates: string[];
    pokeAiImprov: boolean;

    // 9. 角色自主行为
    allowEditOwnSchedule: boolean;
    allowEditUserSchedule: boolean;
    allowEmojiReact: boolean;
    allowShareMusic: boolean;
    socialSimEnabled: boolean;

    // 10. 互动标识（续火花）
    streakEnabled: boolean;
    shipThreshold: number;
    streakIcon: string;
    interactionBadges: Record<
        "spark" | "big_spark" | "hot_chat" | "boat" | "ship" | "bond_space",
        { enabled: boolean; customIcon?: string }
    >;

    // 11. 表情包库
    stickersEnabled: boolean;
    stickerScope: "all" | "exclusive" | "shared";
    stickerReadAll: boolean;
    stickerGroups: "all" | string[];
    stickerSuggestions: boolean;
    stickerVision: boolean;
    stickerVisionName: boolean;
    useMyStickers: boolean;
    allowStealMyStickers: boolean;
    stickerVisionCache: boolean;

    // 12. 一起听
    allowCharChangeSong: boolean;
    charChangeSongScope: "playlist" | "all";

    // 13. 翻译设定
    autoTranslate: boolean;
    autoExpandTranslate: boolean;
    outputLanguage: string;
    secondLanguage: string;
    translateTo: string;

    // 14. 世界与感知
    timeMode: "real" | "off" | "custom";
    customTimeText: string;
    longDistanceEnabled: boolean;
    userVirtualPlace: string;
    userRealCity: string;
    charVirtualPlace: string;
    charRealCity: string;
    weatherOnlyNoTimezone: boolean;
    userCity?: WorldCity;
    charCity?: WorldCity;
    userWeather?: WeatherSnapshot;
    charWeather?: WeatherSnapshot;

    // 15. 语音设定
    voiceEnabled: boolean;
    autoGenerateVoice: boolean;
    voiceLanguage: string;
    voiceProvider: "ElevenLabs" | "Minimax" | "OpenAI" | "FishAudio" | "SoVITS";
    voiceId: string;
    elevenLabs: ElevenLabsParams;

    // 16. 谁能翻我的手机
    phonePeekEnabled: boolean;
    peekApps: {
        messages: boolean;
        calendar: boolean;
        moments: boolean;
        wallet: boolean;
        forum: boolean;
    };
    peekAskFirst: boolean;
    peekAllowActions: boolean;
    lockedSessionIds: string[];

    // 17. 桌宠设置（入口）
    mascotEnabled: boolean;

    // 18. 外观设定
    showReadStatus: boolean;
    myBubbleBg: string;
    myBubbleText: string;
    theirBubbleBg: string;
    theirBubbleText: string;
    myBubbleCss: string;
    theirBubbleCss: string;
    quoteShowMyName: boolean;
    fontSize: number;
    avatarSize: number;
    showChatAvatars: boolean;
};

export type ChatSettingsPreset = {
    id: string;
    name: string;
    savedAt: string;
    data: Partial<SafehouseChatSettingsData>;
};

export type ChatSettingsUiState = {
    viewMode: ChatSettingsViewMode;
    sectionOrder: ChatSettingsSectionId[];
    voiceLibrary: VoiceLibraryItem[];
    presets: ChatSettingsPreset[];
};
