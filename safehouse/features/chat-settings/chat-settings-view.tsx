import { GroupControls } from "@/features/group-chat/controls";
"use client";

// features/chat-settings/chat-settings-view.tsx — 唯一聊天设定页（私聊双视图分类/原生 + 群聊精简设置，彻底替代旧 chat-settings-panel.tsx）

import { useEffect, useMemo, useRef, useState } from "react";
import { chatLanguageSettings } from "@/lib/chat-language";
import { scheduleWorldSync } from "@/lib/cloud-sync";
import { stickerPreset } from "@/features/stickers/settings";
import { StickerManager } from "@/components/chat/sticker-manager";
import { ChevronLeft, Search, X, Download, Upload, Trash2, Sparkles, User, Users } from "lucide-react";
import {
    type ChatMessage,
    type ChatSession,
    clearChatSessionMessages,
    deleteChatMessagesByIds,
    loadChatContacts,
    loadChatMessages,
    loadChatSessions,
    pushChatMessage,
    saveChatSessions,
} from "@/lib/chat-storage";
import { HistorySearch } from "@/features/chat-history/search";
import type { JumpToHistory } from "@/features/chat-history/use-history";
import { loadCharacters, saveCharacters } from "@/lib/character-storage";
import { getUserCharRelationPair, setRosterRelationOrClear } from "@/lib/roster-relations-store";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { createChatRecordExport, importChatRecordFile } from "@/lib/chat-record-transfer";
import { downloadFile } from "@/lib/download-utils";
import { deleteCharacterMemories } from "@/lib/memory-storage";
import { emitAppEvent } from "@/lib/core/event-bus";
import { PageShell } from "@/components/ui/page-shell";
import { ConfirmDialog } from "@/components/ui/modal";
import {
    createDefaultMoodConfig,
    loadChatSettings,
    loadChatSettingsUiState,
    saveChatSettings,
    saveChatSettingsUiState,
} from "./store";
import { noticeLabels } from "@/features/message-actions/notices";
import type { ChatSettingsSectionId, ChatSettingsUiState, SafehouseChatSettingsData } from "./types";
import { CategoryListRow, SettingCard, SettingSwitchRow } from "./shared-ui";
import {
    AdvancedSection,
    CallSection,
    MemorySection,
    MoodSection,
    OutputSection,
    VisionSection,
    WorldbookSection,
} from "./sections-core";
import {
    AppearanceSection,
    AutonomySection,
    ListenSection,
    MascotSection,
    PhonePeekSection,
    ScenarioSection,
    StickersSection,
    StreakSection,
    TranslationSection,
    VoiceSection,
    WorldSection,
} from "./sections-play";

export type SafehouseChatSettingsProps = {
    session: ChatSession;
    onClose: () => void;
    onJumpToMessage: JumpToHistory;
    onDeleteFriend?: () => void;
    onSessionDeleted?: () => void;
    onToolHistoryCleared?: () => void;
};

type SectionMeta = {
    id: ChatSettingsSectionId;
    title: string;
    keywords: string;
    badge?: string;
    getSubtitle?: (d: SafehouseChatSettingsData) => string;
    getQuickToggle?: (d: SafehouseChatSettingsData) => boolean | undefined;
    setQuickToggle?: (d: SafehouseChatSettingsData, v: boolean) => Partial<SafehouseChatSettingsData>;
};

const SECTION_METAS: Record<ChatSettingsSectionId, SectionMeta> = {
    notices: { id: "notices", title: "系统提示", keywords: Object.values(noticeLabels).join(" ") },
    advanced: { id: "advanced", title: "进阶控制", keywords: "静音 重Roll token 思维链 预设 api 模型 温度 生图 流式" },
    mood: {
        id: "mood",
        title: "心情系统",
        keywords: "心情 情绪 演技 还没解决 待办",
        getSubtitle: (d) =>
            d.mood.entries.length > 0
                ? `${d.mood.entries[0].label}${d.mood.entries.length > 1 ? ` 等 ${d.mood.entries.length} 条` : ""}`
                : "平静 · 按需记录",
        getQuickToggle: (d) => d.mood.enabled,
        setQuickToggle: (d, v) => ({ mood: { ...d.mood, enabled: v } }),
    },
    output: { id: "output", title: "输出设定", keywords: "句数 打字 速度 一次发出" },
    memory: { id: "memory", title: "记忆卡片（黑匣子）", keywords: "记忆 黑匣子 宫殿", badge: "黑匣子" },
    worldbook: { id: "worldbook", title: "世界书与自定义供稿", keywords: "世界书 自定义 app 供稿" },
    call: { id: "call", title: "电话设置", keywords: "电话 语音通话 视频通话 沉默 挂断" },
    vision: { id: "vision", title: "视觉能力 (Vision)", keywords: "图片 质量 识图 头像" },
    scenario: { id: "scenario", title: "场景与玩法 (Scenario)", keywords: "文件 动作 npc 线下 延迟 回复 名片 潜台词 特效 拍一拍" },
    autonomy: { id: "autonomy", title: "角色自主行为", keywords: "日程 emoji 分享歌 社交模拟" },
    streak: {
        id: "streak",
        title: "互动标识（续火花）",
        keywords: "火花 续火花 连续 天数",
        getSubtitle: (d) => (d.streakEnabled ? `${d.streakIcon} 已开启` : "已关闭"),
        getQuickToggle: (d) => d.streakEnabled,
        setQuickToggle: (_, v) => ({ streakEnabled: v }),
    },
    stickers: {
        id: "stickers",
        title: "表情包库 (Sticker Library)",
        keywords: "表情包 偷用 识图 缓存",
        getSubtitle: d => d.stickersEnabled ? "允许发送表情包" : "已关闭角色发送",
        getQuickToggle: (d) => d.stickersEnabled,
        setQuickToggle: (_, v) => ({ stickersEnabled: v }),
    },
    listen: { id: "listen", title: "一起听", keywords: "网易云 换歌 听歌" },
    translation: {
        id: "translation",
        title: "翻译设定 (Translation)",
        keywords: "翻译 双语 语言 外语",
        getSubtitle: () => "自动翻译",
        getQuickToggle: (d) => d.autoTranslate,
        setQuickToggle: (_, v) => ({ autoTranslate: v }),
    },
    world: {
        id: "world",
        title: "世界与感知 (World)",
        keywords: "时间 异地 天气 城市 映射",
        getSubtitle: (d) => [d.timeMode === "off" ? "时间关闭" : d.timeMode === "custom" ? "固定时间" : "真实时间", d.longDistanceEnabled && "异地"].filter(Boolean).join(" · "),
        getQuickToggle: (d) => d.longDistanceEnabled,
        setQuickToggle: (_, v) => ({ longDistanceEnabled: v }),
    },
    voice: {
        id: "voice",
        title: "语音设定 (Voice)",
        keywords: "语音 11labs elevenlabs 音色 稳定性 语速 多音字",
        getSubtitle: (d) => `${d.voiceProvider}${d.voiceId ? " · 已填音色" : ""}`,
        getQuickToggle: (d) => d.voiceEnabled,
        setQuickToggle: (_, v) => ({ voiceEnabled: v }),
    },
    phonePeek: { id: "phonePeek", title: "查手机", keywords: "翻手机 查手机 锁屏 密码" },
    mascot: {
        id: "mascot",
        title: "桌宠设置",
        keywords: "桌宠 shimeji 悬浮球",
        badge: "入口",
        getQuickToggle: (d) => d.mascotEnabled,
        setQuickToggle: (_, v) => ({ mascotEnabled: v }),
    },
    appearance: { id: "appearance", title: "外观设定 (Appearance)", keywords: "外观 背景 气泡 颜色 字体 头像 已读 css" },
};

export function SafehouseChatSettings({
    session,
    onClose,
    onJumpToMessage,
}: SafehouseChatSettingsProps) {
    const contact = useMemo(() => loadChatContacts().find((c) => c.id === session.contactId), [session.contactId]);
    const characterId = session.isGroup ? "" : (contact?.characterId || session.contactId || "");
    const allChars = useMemo(() => loadCharacters(), []);
    const [character, setCharacter] = useState(() => allChars.find((c) => c.id === characterId));
    const userIdentity = useMemo(() => resolveUserIdentity(characterId), [characterId]);

    const [data, setData] = useState<SafehouseChatSettingsData>(() => {
        const loaded = loadChatSettings(session.isGroup ? "group:" + session.id : characterId);
        const rel = characterId ? getUserCharRelationPair(characterId, userIdentity?.id) : null;
        // 一次性兼容旧数据：若聊天设置曾存过旧关系且档案墙为空，迁入档案墙并清空旧字段，避免删边后复活
        let userRel = rel?.userToChar || "";
        let charRel = rel?.charToUser || "";
        if (characterId && rel) {
            let migrated = false;
            if (!userRel && loaded.userPerceivedRelation.trim()) {
                setRosterRelationOrClear(rel.userNodeId, characterId, loaded.userPerceivedRelation);
                userRel = loaded.userPerceivedRelation.trim();
                migrated = true;
            }
            if (!charRel && loaded.charPerceivedRelation.trim()) {
                setRosterRelationOrClear(characterId, rel.userNodeId, loaded.charPerceivedRelation);
                charRel = loaded.charPerceivedRelation.trim();
                migrated = true;
            }
            if (migrated || loaded.userPerceivedRelation || loaded.charPerceivedRelation) {
                saveChatSettings(characterId, { ...loaded, userPerceivedRelation: "", charPerceivedRelation: "" });
            }
        }
        return {
            ...loaded,
            charNickname: loaded.charNickname || session.alias || "",
            userNickname: loaded.userNickname || userIdentity?.name || "",
            userPerceivedRelation: userRel,
            charPerceivedRelation: charRel,
            voiceId: loaded.voiceId || character?.voiceId || "",
            ...chatLanguageSettings(loadChatSessions().find(s => s.id === session.id) ?? session),
        };
    });

    const [uiState, setUiState] = useState<ChatSettingsUiState>(() => loadChatSettingsUiState());
    const [searchQuery, setSearchQuery] = useState("");
    const [activeCategory, setActiveCategory] = useState<ChatSettingsSectionId | null>(null);
    const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
    const [bgImage, setBgImage] = useState<string | undefined>(session.backgroundImage);
    const [isBlacklisted, setIsBlacklisted] = useState(Boolean(session.isBlacklisted));
    const [groupName, setGroupName] = useState(session.groupName || "群聊");
    const [isPinned, setIsPinned] = useState(Boolean(session.isPinned));
    const [isMuted, setIsMuted] = useState(Boolean(session.isMuted));
    const [toast, setToast] = useState("");

    // Modals
    const [showStickerManager, setShowStickerManager] = useState(false);
    const [showPresetsModal, setShowPresetsModal] = useState(false);
    const [presetNameInput, setPresetNameInput] = useState("");
    const [showSearchModal, setShowSearchModal] = useState(false);
    const [repairFile, setRepairFile] = useState<Blob>();
    const [importSummary, setImportSummary] = useState("");
    const [showBatchDeleteModal, setShowBatchDeleteModal] = useState(false);
    const [batchSelectedIds, setBatchSelectedIds] = useState<Set<string>>(new Set());
    const [confirmClearChat, setConfirmClearChat] = useState(false);
    const [confirmClearMemory, setConfirmClearMemory] = useState(false);
    const [confirmBlacklist, setConfirmBlacklist] = useState(false);

    const importInputRef = useRef<HTMLInputElement>(null);
    const committed = useRef({
        charNickname: data.charNickname, userNickname: data.userNickname,
        userPerceivedRelation: data.userPerceivedRelation, charPerceivedRelation: data.charPerceivedRelation,
    });
    const commitChange = (key: keyof typeof committed.current) => {
        const value = data[key].trim();
        if (session.isGroup || committed.current[key].trim() === value) return;
        committed.current[key] = value;
        const labels = {
            charNickname: `你把 ${charDisplayName} 的备注`,
            userNickname: `${charDisplayName} 把你的备注`,
            userPerceivedRelation: `你把与 ${charDisplayName} 的关系`,
            charPerceivedRelation: `${charDisplayName} 把与你的关系`,
        };
        pushChatMessage({
            sessionId: session.id, role: "system",
            noticeKind: key.endsWith("Nickname") ? "nickname" : "relation",
            content: labels[key] + (value ? `改成了「${value}」` : "清空了"),
        });
    };

    const showNotice = (msg: string) => {
        setToast(msg);
        window.setTimeout(() => setToast(""), 2400);
    };

    const patchSession = (updater: (s: ChatSession) => ChatSession) => {
        const sessions = loadChatSessions();
        const idx = sessions.findIndex((s) => s.id === session.id);
        if (idx >= 0) {
            sessions[idx] = updater(sessions[idx]);
            saveChatSessions(sessions);
        }
    };

    const updateData = (patch: Partial<SafehouseChatSettingsData>) => {
        const next = { ...data, ...patch };
        // Pre-mapping presets only contain city strings. Never inherit the previous city's coordinates.
        if ("userRealCity" in patch && !("userCity" in patch)) delete next.userCity;
        if ("charRealCity" in patch && !("charCity" in patch)) delete next.charCity;
        setData(next);
        if (characterId) {
            // 关系已统一由档案墙存储，聊天设置 store 内不再重复留存旧字段
            saveChatSettings(characterId, { ...next, userPerceivedRelation: "", charPerceivedRelation: "" });
            if (Object.keys(patch).some(key => /^(timeMode|customTimeText|longDistanceEnabled|weatherOnlyNoTimezone|outputLanguage|secondLanguage|(user|char)(VirtualPlace|RealCity|City))$/.test(key)))
                scheduleWorldSync(characterId);
        }

        if (session.isGroup) saveChatSettings(`group:${session.id}`, next);
        patchSession((s) => ({
            ...s,
            ...(patch.charNickname !== undefined ? { alias: patch.charNickname || undefined } : {}),
            ...(patch.muteBanner !== undefined ? { isMuted: patch.muteBanner } : {}),
            ...(patch.streamMode !== undefined
                ? { streamOnline: patch.streamMode === "on" ? true : patch.streamMode === "off" ? false : undefined }
                : {}),
            ...(patch.autoTranslate !== undefined ? { bilingualTranslationEnabled: patch.autoTranslate } : {}),
            ...(patch.autoExpandTranslate !== undefined ? { collapseBilingualTranslation: !patch.autoExpandTranslate } : {}),
        }));

        if (characterId && (patch.userPerceivedRelation !== undefined || patch.charPerceivedRelation !== undefined)) {
            const { userNodeId } = getUserCharRelationPair(characterId, userIdentity?.id);
            if (patch.userPerceivedRelation !== undefined) {
                setRosterRelationOrClear(userNodeId, characterId, patch.userPerceivedRelation);
            }
            if (patch.charPerceivedRelation !== undefined) {
                setRosterRelationOrClear(characterId, userNodeId, patch.charPerceivedRelation);
            }
        }

        if (patch.voiceId !== undefined && characterId) {
            const chars = loadCharacters();
            const idx = chars.findIndex((c) => c.id === characterId);
            if (idx >= 0) {
                chars[idx] = { ...chars[idx], voiceId: patch.voiceId };
                saveCharacters(chars);
                setCharacter(chars[idx]);
            }
        }
    };

    const updateUiState = (next: ChatSettingsUiState) => {
        setUiState(next);
        saveChatSettingsUiState(next);
    };

    const toggleWorldBook = (wbId: string) => {
        if (!characterId) return;
        const chars = loadCharacters();
        const idx = chars.findIndex((c) => c.id === characterId);
        if (idx < 0) return;
        const cur = chars[idx].worldBookIds || [];
        chars[idx] = { ...chars[idx], worldBookIds: cur.includes(wbId) ? cur.filter((x) => x !== wbId) : [...cur, wbId] };
        saveCharacters(chars);
        setCharacter(chars[idx]);
    };

    const updateBackground = (url: string | undefined) => {
        setBgImage(url);
        patchSession((s) => ({ ...s, backgroundImage: url }));
    };

    const moveSection = (id: ChatSettingsSectionId, dir: -1 | 1) => {
        const order = [...uiState.sectionOrder];
        const idx = order.indexOf(id);
        const target = idx + dir;
        if (idx < 0 || target < 0 || target >= order.length) return;
        [order[idx], order[target]] = [order[target], order[idx]];
        updateUiState({ ...uiState, sectionOrder: order });
    };

    const filteredSectionIds = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return uiState.sectionOrder;
        return uiState.sectionOrder.filter((id) => {
            const meta = SECTION_METAS[id];
            return meta.title.toLowerCase().includes(q) || meta.keywords.toLowerCase().includes(q);
        });
    }, [uiState.sectionOrder, searchQuery]);

    // 底部操作
    const [sessionMessages, setSessionMessages] = useState<ChatMessage[]>([]);
    useEffect(() => {
        if (showBatchDeleteModal) {
            setSessionMessages(loadChatMessages(session.id, 80));
        }
    }, [showBatchDeleteModal, session.id]);

    const handleExportChat = async () => {
        try {
            const name = session.isGroup ? groupName : (character?.name || session.alias || "chat");
            const blob = await createChatRecordExport(session, name);
            await downloadFile(blob, `safehouse-chat-${name}-${new Date().toISOString().slice(0, 10)}.json`);
            showNotice("已导出聊天记录");
        } catch (err) {
            showNotice(err instanceof Error ? err.message : "导出失败");
        }
    };

    const handleImportChat = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            const res = await importChatRecordFile(file, session);
            setRepairFile(res.repairFile);
            setImportSummary(`已导入 ${res.inserted} 条，跳过 ${res.skipped} 条。缺少时间 ${res.missingTime} 条，时间无效 ${res.invalidTime} 条。`);
            showNotice(`已导入 ${res.inserted} 条记录`);
        } catch (err) {
            showNotice(err instanceof Error ? err.message : "导入失败");
        } finally {
            e.target.value = "";
        }
    };

    const handleBatchDelete = async () => {
        const ids = Array.from(batchSelectedIds);
        if (ids.length === 0) return;
        deleteChatMessagesByIds(session.id, ids);
        setSessionMessages((prev) => prev.filter((m) => !batchSelectedIds.has(m.id)));
        setBatchSelectedIds(new Set());
        setShowBatchDeleteModal(false);
        showNotice(`已删除 ${ids.length} 条聊天记录`);
    };

    const handleClearChat = () => {
        clearChatSessionMessages(session.id);
        setConfirmClearChat(false);
        showNotice("已清除聊天记录");
    };

    const handleClearMemory = async () => {
        if (characterId) {
            await deleteCharacterMemories(characterId);
            updateData({ mood: createDefaultMoodConfig() });
        }
        setConfirmClearMemory(false);
        showNotice("已清除该角色本地记忆与心情状态");
    };

    const handleToggleBlacklist = () => {
        const next = !isBlacklisted;
        setIsBlacklisted(next);
        patchSession((s) => ({ ...s, isBlacklisted: next }));
        setConfirmBlacklist(false);
        showNotice(next ? `已拉黑 ${character?.name || "该角色"}` : "已取消拉黑");
    };

    const openApp = (appId: string) => {
        emitAppEvent("open-app", { appId });
        onClose();
    };

    const charDisplayName = character?.name || "角色";

    const renderSectionBody = (id: ChatSettingsSectionId) => {
        const coreProps = {
            characterId,
            characterName: charDisplayName,
            data,
            onChange: updateData,
            onOpenBlackbox: () => openApp("resources"),
            worldBookIds: character?.worldBookIds || [],
            onToggleWorldBook: toggleWorldBook,
        };
        const playProps = {
            charAvatarUrl: character?.avatar || undefined,
            data,
            onChange: updateData,
            uiState,
            onUpdateUiState: updateUiState,
            backgroundImage: bgImage,
            onChangeBackgroundImage: updateBackground,
        };
        switch (id) {
            case "notices": return <>
                <p className="px-4 py-3 text-xs text-slate-500">只影响与这位角色的聊天。关闭后仍保留记录，错误和操作确认始终显示。</p>
                {(Object.keys(noticeLabels) as (keyof typeof noticeLabels)[]).map(key => (
                    <SettingSwitchRow key={key} label={noticeLabels[key]} checked={data.notices?.[key] !== false}
                        onChange={value => updateData({ notices: { ...data.notices, [key]: value } })} />
                ))}
            </>;
            case "advanced": return <AdvancedSection {...coreProps} />;
            case "mood": return <MoodSection {...coreProps} />;
            case "output": return <OutputSection {...coreProps} />;
            case "memory": return <MemorySection {...coreProps} />;
            case "worldbook": return <WorldbookSection {...coreProps} />;
            case "call": return <CallSection {...coreProps} />;
            case "vision": return <VisionSection {...coreProps} />;
            case "scenario": return <ScenarioSection {...playProps} />;
            case "autonomy": return <AutonomySection {...playProps} />;
            case "streak": return <StreakSection {...playProps} sessionId={session.id} />;
            case "stickers": return <StickersSection {...playProps} sessionId={session.id} openManager={() => setShowStickerManager(true)} />;
            case "listen": return <ListenSection {...playProps} />;
            case "translation": return <TranslationSection {...playProps} />;
            case "world": return <WorldSection {...playProps} characterId={characterId} roleZone={character?.timeZone} />;
            case "voice": return <VoiceSection {...playProps} />;
            case "phonePeek": return <PhonePeekSection actor={characterId} />;
            case "mascot": return <MascotSection {...playProps} />;
            case "appearance": return <AppearanceSection {...playProps} />;
        }
    };

    if (showStickerManager) return <StickerManager characterId={characterId} sessionId={session.id} onBack={() => setShowStickerManager(false)} />;

    // 分类子页
    if (!session.isGroup && activeCategory && !showPresetsModal) {
        const meta = SECTION_METAS[activeCategory];
        return (
            <PageShell className="bg-[#f4f6fa] flex flex-col h-full">
                <div className="shrink-0 flex items-center justify-between px-3 py-2.5 bg-white/95 backdrop-blur border-b border-slate-200/70">
                    <button type="button" onClick={() => setActiveCategory(null)} className="flex items-center gap-0.5 text-slate-700 text-[14px] px-1 py-1">
                        <ChevronLeft className="w-5 h-5" /> 返回
                    </button>
                    <div className="text-[15px] font-semibold text-slate-800 truncate">{meta.title}</div>
                    {(activeCategory === "world" || activeCategory === "stickers") && <button type="button" className="text-[13px] text-[#405782] px-2 py-1" onClick={() => setShowPresetsModal(true)}>预设</button>}
                    <button type="button" onClick={onClose} className="text-[14px] font-medium text-[#576b95] px-2 py-1">完成</button>
                </div>
                <div className="flex-1 overflow-y-auto p-3.5 pb-12">
                    <SettingCard>{renderSectionBody(activeCategory)}</SettingCard>
                </div>
            </PageShell>
        );
    }

    return (
        <PageShell className="bg-[#f4f6fa] flex flex-col h-full">
            {/* 顶栏 */}
            <div className="shrink-0 flex items-center justify-between px-3 py-2.5 bg-white/95 backdrop-blur border-b border-slate-200/70">
                <button type="button" onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100" aria-label="返回">
                    <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="text-[15.5px] font-semibold text-slate-800">{session.isGroup ? "群聊设定" : "聊天设定"}</div>
                <div className="flex items-center gap-1.5">
                    {!session.isGroup && (
                        <button type="button" onClick={() => setShowPresetsModal(true)} className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200/80 text-[#576b95] text-[12.5px] font-medium">
                            预设
                        </button>
                    )}
                    <button type="button" onClick={onClose} className="px-2 py-1 text-[14px] font-semibold text-[#576b95]">完成</button>
                </div>
            </div>

            {toast && (
                <div className="fixed top-14 left-1/2 -translate-x-1/2 z-[120] px-4 py-1.5 rounded-full bg-slate-900/90 text-white text-[12.5px] shadow-lg">
                    {toast}
                </div>
            )}

            <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3.5 pb-14">
                {session.isGroup ? (
                    /* 群聊精简设定 */
                    <SettingCard title="群聊信息">
            <GroupControls sessionId={session.id}/>
                        <div className="flex items-center justify-between gap-3 px-4 py-3">
                            <span className="text-[13.5px] text-slate-700 shrink-0">群聊名称</span>
                            <input
                                type="text"
                                value={groupName}
                                onChange={(e) => {
                                    setGroupName(e.target.value);
                                    patchSession((s) => ({ ...s, groupName: e.target.value }));
                                }}
                                className="text-right text-[13.5px] text-slate-800 bg-transparent outline-none flex-1"
                            />
                        </div>
                        <div className="px-4 py-3 space-y-2">
                            <div className="flex items-center gap-1.5 text-[12.5px] text-slate-500">
                                <Users className="w-3.5 h-3.5" /> 群成员 ({(session.participantIds || []).length})
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {(session.participantIds || []).map((pid) => {
                                    const ch = allChars.find((c) => c.id === pid);
                                    return (
                                        <span key={pid} className="px-2.5 py-1 rounded-lg bg-slate-100 text-[12px] text-slate-700">
                                            {ch?.name || pid}
                                        </span>
                                    );
                                })}
                            </div>
                        </div>
                        {renderSectionBody("streak")}
                        {renderSectionBody("translation")}
                        <SettingSwitchRow label="置顶群聊" checked={isPinned} onChange={(v) => { setIsPinned(v); patchSession((s) => ({ ...s, isPinned: v })); }} />
                        <SettingSwitchRow label="消息免打扰" checked={isMuted} onChange={(v) => { setIsMuted(v); patchSession((s) => ({ ...s, isMuted: v })); }} />
                    </SettingCard>
                ) : (
                    /* 私聊完整双视图设定 */
                    <>
                        <div className="flex items-center gap-2">
                            <div className="relative flex-1">
                                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="搜索设置项"
                                    className="w-full pl-9 pr-8 py-2 rounded-xl bg-white border border-slate-200/80 text-[13px] text-slate-800 placeholder:text-slate-400"
                                />
                                {searchQuery && (
                                    <button type="button" onClick={() => setSearchQuery("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400">
                                        <X className="w-3.5 h-3.5" />
                                    </button>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => updateUiState({ ...uiState, viewMode: uiState.viewMode === "category" ? "native" : "category" })}
                                className="shrink-0 px-3 py-2 rounded-xl bg-white border border-slate-200/80 text-[12.5px] font-medium text-slate-700 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                            >
                                {uiState.viewMode === "category" ? "原生" : "分类"}
                            </button>
                        </div>

                        {!searchQuery && (
                            <div className="space-y-3">
                                <div className="flex flex-col items-center pt-1 pb-1">
                                    <div className="relative flex items-center justify-center px-7 py-2">
                                        {/* 后半圈虚线金环（穿过头像背后） */}
                                        <svg
                                            aria-hidden="true"
                                            viewBox="0 0 220 76"
                                            className="pointer-events-none absolute inset-0 w-full h-full z-0"
                                            fill="none"
                                        >
                                            <path
                                                d="M 16 40 A 94 22 0 0 1 204 40"
                                                stroke="#f5c95c"
                                                strokeOpacity="0.55"
                                                strokeWidth="1.5"
                                                strokeDasharray="4 5"
                                            />
                                        </svg>
                                        <div className="w-16 h-16 rounded-full border-2 border-white shadow-md overflow-hidden bg-slate-200 -mr-2.5 z-10">
                                            {character?.avatar ? (
                                                <img src={character.avatar} alt={charDisplayName} className="w-full h-full object-cover" />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center text-slate-500 font-semibold">{charDisplayName.slice(0, 1)}</div>
                                            )}
                                        </div>
                                        <div className="w-16 h-16 rounded-full border-2 border-white shadow-md overflow-hidden bg-slate-200 -ml-2.5 z-[11]">
                                            {userIdentity?.avatarUrl ? (
                                                <img src={userIdentity.avatarUrl} alt={userIdentity.name || "我"} className="w-full h-full object-cover" />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center text-slate-500 font-semibold">{(userIdentity?.name || "我").slice(0, 1)}</div>
                                            )}
                                        </div>
                                        {/* 前半圈发光星轨 + 四芒星（穿过头像前方） */}
                                        <svg
                                            aria-hidden="true"
                                            viewBox="0 0 220 76"
                                            className="pointer-events-none absolute inset-0 w-full h-full z-20"
                                            fill="none"
                                        >
                                            <defs>
                                                <linearGradient id="sh-halo-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                                                    <stop offset="0%" stopColor="#fde68a" stopOpacity="0.2" />
                                                    <stop offset="25%" stopColor="#fcd34d" stopOpacity="0.9" />
                                                    <stop offset="50%" stopColor="#fef9c3" stopOpacity="1" />
                                                    <stop offset="75%" stopColor="#fcd34d" stopOpacity="0.9" />
                                                    <stop offset="100%" stopColor="#fde68a" stopOpacity="0.2" />
                                                </linearGradient>
                                            </defs>
                                            <path
                                                d="M 16 40 A 94 22 0 0 0 204 40"
                                                stroke="url(#sh-halo-grad)"
                                                strokeWidth="2.2"
                                                style={{ filter: "drop-shadow(0 0 4px rgba(251,191,36,0.55))" }}
                                            />
                                            {/* 左/中/右 三颗淡淡四芒星 */}
                                            <path d="M52 49 L54 54 L59 56 L54 58 L52 63 L50 58 L45 56 L50 54 Z" fill="#fde047" fillOpacity="0.9" />
                                            <path d="M110 57 L111.5 60.5 L115 62 L111.5 63.5 L110 67 L108.5 63.5 L105 62 L108.5 60.5 Z" fill="#fef9c3" />
                                            <path d="M168 49 L170 54 L175 56 L170 58 L168 63 L166 58 L161 56 L166 54 Z" fill="#facc15" fillOpacity="0.95" />
                                        </svg>
                                    </div>
                                    <div className="flex items-center gap-4 mt-2 text-[13px] font-semibold text-slate-800">
                                        <span>{charDisplayName}</span>
                                        <span className="text-slate-300">·</span>
                                        <span>{userIdentity?.name || "我"}</span>
                                    </div>
                                    <button type="button" onClick={() => openApp("characters")} className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-[11px] text-[#576b95] hover:bg-slate-50">
                                        <User className="w-3 h-3" /> 切换我的面具 / 档案
                                    </button>
                                </div>

                                <SettingCard>
                                    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                                        <div>
                                            <div className="text-[13.5px] text-slate-700">备注名</div>
                                            <div className="text-[11px] text-slate-400">修改后会发一条提示（TA 可见但不能改）</div>
                                        </div>
                                        <input
                                            type="text"
                                            value={data.charNickname}
                                            onChange={(e) => updateData({ charNickname: e.target.value })}
                                            onBlur={() => commitChange("charNickname")}
                                            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                                            placeholder={charDisplayName}
                                            className="text-right text-[13.5px] text-slate-800 bg-transparent outline-none flex-1"
                                        />
                                    </div>
                                    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                                        <div>
                                            <div className="text-[13.5px] text-slate-700">我的昵称</div>
                                            <div className="text-[11px] text-slate-400">TA 对你的称呼，聊天中可由 TA 随时更换</div>
                                        </div>
                                        <input type="text" value={data.userNickname} onBlur={() => commitChange("userNickname")} onChange={(e) => updateData({ userNickname: e.target.value })} placeholder={userIdentity?.name || "你的名字"} className="text-right text-[13.5px] text-slate-800 bg-transparent outline-none flex-1" />
                                    </div>
                                    <SettingSwitchRow label="允许 TA 在聊天中自主换称呼" checked={data.allowCharEditUserNickname} onChange={(v) => updateData({ allowCharEditUserNickname: v })} />
                                    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                                        <span className="text-[13.5px] text-slate-700 shrink-0">你认为的关系</span>
                                        <input type="text" value={data.userPerceivedRelation} onBlur={() => commitChange("userPerceivedRelation")} onChange={(e) => updateData({ userPerceivedRelation: e.target.value })} placeholder="例如：恋人 / 搭档" className="text-right text-[13.5px] text-slate-800 bg-transparent outline-none flex-1" />
                                    </div>
                                    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                                        <span className="text-[13.5px] text-slate-700 shrink-0">角色认为的关系</span>
                                        <input type="text" value={data.charPerceivedRelation} onBlur={() => commitChange("charPerceivedRelation")} onChange={(e) => updateData({ charPerceivedRelation: e.target.value })} placeholder="例如：恋人 / 搭档" className="text-right text-[13.5px] text-slate-800 bg-transparent outline-none flex-1" />
                                    </div>
                                    <SettingSwitchRow label="允许角色自主更改关系" checked={data.allowCharEditRelation} onChange={(v) => updateData({ allowCharEditRelation: v })} />
                                </SettingCard>
                            </div>
                        )}

                        {uiState.viewMode === "category" ? (
                            <div className="space-y-1.5">
                                <div className="px-1 text-[11.5px] text-slate-400">点进去修改，点右侧 ↑ ↓ 调整分组顺序</div>
                                <div className="bg-white rounded-2xl border border-slate-200/80 divide-y divide-slate-100 overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                                    {filteredSectionIds.map((id, idx) => {
                                        const meta = SECTION_METAS[id];
                                        return (
                                            <CategoryListRow
                                                key={id}
                                                title={meta.title}
                                                subtitle={meta.getSubtitle?.(data)}
                                                badge={meta.badge}
                                                quickToggle={meta.getQuickToggle?.(data)}
                                                onQuickToggle={meta.setQuickToggle ? (v) => updateData(meta.setQuickToggle!(data, v)) : undefined}
                                                onOpen={() => setActiveCategory(id)}
                                                onMoveUp={() => moveSection(id, -1)}
                                                onMoveDown={() => moveSection(id, 1)}
                                                canMoveUp={!searchQuery && idx > 0}
                                                canMoveDown={!searchQuery && idx < filteredSectionIds.length - 1}
                                            />
                                        );
                                    })}
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-3">
                                {filteredSectionIds.map((id) => {
                                    const meta = SECTION_METAS[id];
                                    return (
                                        <SettingCard
                                            key={id}
                                            title={meta.title}
                                            collapsed={Boolean(collapsedSections[id])}
                                            onToggleCollapse={() => setCollapsedSections((p) => ({ ...p, [id]: !p[id] }))}
                                        >
                                            {renderSectionBody(id)}
                                        </SettingCard>
                                    );
                                })}
                            </div>
                        )}
                    </>
                )}

                {/* 底部 7 项操作 */}
                <div className="space-y-1.5 pt-2">
                    <div className="px-1 text-[12px] text-slate-400">操作</div>
                    <div className="bg-white rounded-2xl border border-slate-200/80 divide-y divide-slate-100 overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                        <button type="button" onClick={() => setShowSearchModal(true)} className="w-full py-3.5 text-[14px] font-medium text-[#2563eb] hover:bg-slate-50">搜索对话</button>
                        <button type="button" onClick={handleExportChat} className="w-full py-3.5 text-[14px] font-medium text-[#2563eb] hover:bg-slate-50 flex items-center justify-center gap-1.5">
                            <Download className="w-4 h-4" /> 导出聊天记录
                        </button>
                        <button type="button" onClick={() => importInputRef.current?.click()} className="w-full py-3.5 text-[14px] font-medium text-emerald-600 hover:bg-slate-50 flex items-center justify-center gap-1.5">
                            <Upload className="w-4 h-4" /> 导入聊天记录
                        </button>
                        {importSummary && <div role="status" className="p-3 text-xs text-slate-700">
                            {importSummary}
                            {repairFile && <div className="mt-2">修正文件内的 createdAt（带时区的 ISO 时间）后，重新导入。
                                <button type="button" className="underline text-blue-700 p-2" onClick={() =>
                                    downloadFile(repairFile, "safehouse-repair-times.json").catch(() => showNotice("下载失败，请重试"))}>
                                    导出待修复记录
                                </button>
                            </div>}
                        </div>}
                        <input ref={importInputRef} type="file" accept=".json" className="hidden" onChange={handleImportChat} />
                        <button type="button" onClick={() => { setBatchSelectedIds(new Set()); setShowBatchDeleteModal(true); }} className="w-full py-3.5 text-[14px] font-medium text-rose-500 hover:bg-rose-50/50">批量删除聊天记录</button>
                        <button type="button" onClick={() => setConfirmClearChat(true)} className="w-full py-3.5 text-[14px] font-medium text-rose-500 hover:bg-rose-50/50">清除聊天记录</button>
                        {!session.isGroup && (
                            <>
                                <button type="button" onClick={() => setConfirmClearMemory(true)} className="w-full py-3.5 text-[14px] font-medium text-rose-500 hover:bg-rose-50/50">清除所有记忆</button>
                                <button type="button" onClick={() => setConfirmBlacklist(true)} className="w-full py-3.5 text-[14px] font-medium text-rose-500 hover:bg-rose-50/50">
                                    {isBlacklisted ? `取消拉黑 ${charDisplayName}` : `拉黑 ${charDisplayName}`}
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </div>

            {/* 预设弹窗 */}
            {showPresetsModal && (
                <div className="fixed inset-0 z-[100] bg-black/40 flex items-end sm:items-center justify-center p-3">
                    <div className="w-full max-w-md bg-white rounded-2xl p-4 space-y-3 shadow-xl">
                        <div className="flex items-center justify-between">
                            <div className="text-[15px] font-semibold text-slate-800 flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-[#576b95]" /> 聊天设定预设</div>
                            <button type="button" onClick={() => setShowPresetsModal(false)} className="text-slate-400"><X className="w-4 h-4" /></button>
                        </div>
                        <div className="flex gap-1.5">
                            <input type="text" value={presetNameInput} onChange={(e) => setPresetNameInput(e.target.value)} placeholder="把当前设定存为预设名称..." className="flex-1 text-[13px] bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5" />
                            <button
                                type="button"
                                onClick={() => {
                                    const name = presetNameInput.trim();
                                    if (!name) return;
                                    updateUiState({ ...uiState, presets: [{ id: `cp_${Date.now().toString(36)}`, name, savedAt: new Date().toISOString(), data: activeCategory === "stickers" ? stickerPreset(data) : data }, ...uiState.presets] });
                                    setPresetNameInput("");
                                    showNotice(`已保存预设「${name}」`);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-[#576b95] text-white text-[12.5px]"
                            >
                                保存
                            </button>
                        </div>
                        <div className="max-h-56 overflow-y-auto space-y-1.5">
                            {uiState.presets.length === 0 ? (
                                <div className="text-[12px] text-slate-400 text-center py-4">还没有保存过设定预设</div>
                            ) : (
                                uiState.presets.map((p) => (
                                    <div key={p.id} className="flex items-center justify-between bg-slate-50 rounded-xl px-3 py-2">
                                        <span className="text-[13px] font-medium text-slate-700 truncate">{p.name}</span>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <button type="button" onClick={() => { updateData(activeCategory === "stickers" ? stickerPreset(p.data) : p.data); setShowPresetsModal(false); showNotice(`已套用预设「${p.name}」`); }} className="text-[12px] text-[#576b95] font-medium">套用</button>
                                            <button type="button" onClick={() => updateUiState({ ...uiState, presets: uiState.presets.filter((x) => x.id !== p.id) })} className="text-slate-400 hover:text-rose-500"><Trash2 className="w-3.5 h-3.5" /></button>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {showSearchModal && <HistorySearch sessionId={session.id} name={session.alias || charDisplayName}
                onJump={onJumpToMessage} onClose={() => setShowSearchModal(false)} />}

            {/* 批量删除弹窗 */}
            {showBatchDeleteModal && (
                <div className="fixed inset-0 z-[100] bg-black/40 flex items-end sm:items-center justify-center p-3">
                    <div className="w-full max-w-md bg-white rounded-2xl p-4 space-y-3 shadow-xl max-h-[80vh] flex flex-col">
                        <div className="flex items-center justify-between">
                            <div className="text-[15px] font-semibold text-slate-800">批量删除聊天记录（已选 {batchSelectedIds.size}）</div>
                            <button type="button" onClick={() => setShowBatchDeleteModal(false)} className="text-slate-400"><X className="w-4 h-4" /></button>
                        </div>
                        <div className="flex-1 overflow-y-auto space-y-1.5">
                            {sessionMessages.slice(-80).reverse().map((m) => {
                                const checked = batchSelectedIds.has(m.id);
                                return (
                                    <label key={m.id} className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer ${checked ? "bg-rose-50/70 border-rose-200" : "bg-slate-50 border-transparent"}`}>
                                        <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() => setBatchSelectedIds((prev) => { const next = new Set(prev); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; })}
                                            className="mt-1 accent-rose-500"
                                        />
                                        <div className="min-w-0 flex-1">
                                            <div className="text-[11px] text-slate-400">{m.role === "user" ? "我" : charDisplayName} · {new Date(m.createdAt).toLocaleTimeString()}</div>
                                            <div className="text-[12.5px] text-slate-700 line-clamp-2">{m.content || "[媒体消息]"}</div>
                                        </div>
                                    </label>
                                );
                            })}
                        </div>
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setShowBatchDeleteModal(false)} className="flex-1 py-2 rounded-xl bg-slate-100 text-slate-700 text-[13px]">取消</button>
                            <button type="button" disabled={batchSelectedIds.size === 0} onClick={handleBatchDelete} className="flex-1 py-2 rounded-xl bg-rose-500 text-white text-[13px] font-medium disabled:opacity-40">删除所选 ({batchSelectedIds.size})</button>
                        </div>
                    </div>
                </div>
            )}

            {confirmClearChat && (
                <ConfirmDialog title="清除聊天记录" message="确定要清空当前会话的全部聊天记录吗？此操作不可撤销（记忆不会被清空）。" confirmLabel="确认清除" variant="danger" onConfirm={handleClearChat} onCancel={() => setConfirmClearChat(false)} />
            )}
            {confirmClearMemory && (
                <ConfirmDialog title="清除所有记忆" message={`确定要清空 ${charDisplayName} 在本地黑匣子记忆宫殿里的全部记忆和当前心情状态吗？`} confirmLabel="确认清除" variant="danger" onConfirm={handleClearMemory} onCancel={() => setConfirmClearMemory(false)} />
            )}
            {confirmBlacklist && (
                <ConfirmDialog title={isBlacklisted ? `取消拉黑 ${charDisplayName}` : `拉黑 ${charDisplayName}`} message={isBlacklisted ? "取消拉黑后将恢复正常收发消息。" : "拉黑后将不再接收对方的消息。"} confirmLabel="确定" variant="danger" onConfirm={handleToggleBlacklist} onCancel={() => setConfirmBlacklist(false)} />
            )}
        </PageShell>
    );
}
