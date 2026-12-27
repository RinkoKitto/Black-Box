import { forModel } from "@/lib/ai-history";
// lib/short-term-assembler.ts
// Reads native app data (direct and group messages) and provides
// a unified timeline. Replaces the old ShortTermEvent IndexedDB approach.
// Used by: memory-bank-page (UI display), memory-summarizer (summarization input).

import { isReadingDiscussMessage, isSystemInstructionMessage, loadChatSessions, loadChatMessages, type ChatMessage } from "./chat-storage";
import { buildGroupAdminBracketText } from "./group-admin";
import { loadCharacters } from "./character-storage";
import { resolveUserIdentity } from "./settings-storage";
import { loadMemoryConfig } from "./memory-storage";
import type { MemoryConfig } from "./memory-types";
import { estimateTokens } from "./token-counter";
import { formatXiaohongshuShareForPrompt } from "./chat-share";
import { stripStateAndInnerForPrompt } from "./prompt-sanitizer";
import { formatPromptEventLabel, formatPromptTimestamp, resolvePromptTimeAware, type PromptTimestampOptions } from "./prompt-time";
import { groupMessageInvolvesCharacter, scopeGroupTextForPersonalMemory } from "./group-memory-scope";

function formatPhotoDirectiveForPrompt(msg: ChatMessage): string {
    const description = msg.mediaData?.label?.trim() || "图片";
    const mode = msg.mediaData?.useReferenceImage === true ? "使用参考图" : "不使用参考图";
    return `[照片:${mode}:${description}]`;
}

export type NativeTimelineEntry = {
    id: string;
    sourceApp: "chat" | "moments" | "story" | "vn" | "game" | "diary" | "xiaohongshu" | "cocreate" | "checkphone" | "custom_app";
    sourceDetail?: "direct" | "group" | "system" | "story" | "chat_offline" | "game" | "diary_entry" | "notewall" | "xiaohongshu" | "black_market_theater" | "cocreate_project" | "checkphone" | "custom_app_event"; // chat sub-type: 1:1 vs group chat vs system note
    authorType?: "user" | "character" | "npc"; // who authored this entry
    postAuthorType?: "user" | "character"; // for moments: who owns the parent post
    sessionId?: string;
    groupSessionId?: string; // for group chat: which group session
    groupName?: string;      // for group chat: display name of the group
    timestamp: string; // ISO date
    content: string;   // formatted content for display / summarization
    customAppId?: string;
    customAppName?: string;
    customAppLabel?: string;
};

/** A single feature's recent data block for prompt injection. */
export type RecentBlock = {
    tag: string;     // XML tag name, e.g. "recent_chat"
    content: string; // formatted text (empty string = this block wraps the actual history)
};

export type UnifiedRecentItem =
    | {
        kind: "event";
        timestamp: string;
        sourceApp: NativeTimelineEntry["sourceApp"];
        sourceTag: string;
        text: string;
    }
    | {
        kind: "history";
        timestamp: string;
        historyIndex: number;
    };

function isPromptHiddenChatMessage(
    msg: Pick<ChatMessage, "mediaType" | "nativeToolResult" | "nativeToolCalls">,
    options?: { includeNativeToolHistory?: boolean },
): boolean {
    // 文本协议的 tool_call / tool_result 是正常上下文。只有原生工具轮的
    // 结构化残留按 includeNativeToolHistory 开关控制。
    return (msg.nativeToolCalls?.length && !options?.includeNativeToolHistory)
        || (msg.mediaType === "tool_result" && !!msg.nativeToolResult && !options?.includeNativeToolHistory)
        || msg.mediaType === "tool_notice"
        || msg.mediaType === "memory_write_request";
}

/**
 * Load a unified timeline of native app data for a character.
 * Aggregates direct and group messages into a single sorted list.
 *
 * @param characterId - The character to load data for
 * @param options.afterTimestamp - Only include entries after this ISO timestamp
 */
export function loadNativeTimeline(
    characterId: string,
    options?: {
        afterTimestamp?: string;
        userName?: string;
        appId?: import("./settings-types").ContentAppId;
        excludeOfflineSessionId?: string;
        timeAware?: boolean;
        promptTimestampOptions?: PromptTimestampOptions;
        /**
         * 长期记忆总结用。群聊只保留这个角色的亲历，不把同群其他人的生活写进他的记忆。
         * 聊天提示词的近期上下文不要开这个开关。
         */
        forPersonalMemory?: boolean;
    }
): NativeTimelineEntry[] {
    const entries: NativeTimelineEntry[] = [];
    const chars = loadCharacters();
    const userName = options?.userName ?? resolveUserIdentity(characterId, options?.appId)?.name ?? "用户";
    const charName = chars.find(c => c.id === characterId)?.name ?? "角色";
    const timeAware = resolvePromptTimeAware(options?.timeAware);
    const timestampOptions = options?.promptTimestampOptions;

    // ── Chat messages ──
    const sessions = loadChatSessions();
    // Include direct chat session AND group sessions where this character participates
    const session = sessions.find(s => !s.isGroup && s.contactId === characterId);
    const groupSessions = sessions.filter(s => options?.appId !== "group_chat" && s.isGroup
        && !s.isSpectator && s.groupLinks?.shareMemory && s.participantIds?.includes(characterId));

    const personalMemory = options?.forPersonalMemory === true;
    const partyNames = [charName.trim()].filter(Boolean);
    const otherNames = chars
        .filter(character => character.id !== characterId)
        .map(character => character.name.trim())
        .filter(name => name && !partyNames.includes(name));
    const soloGroupIds = new Set(
        groupSessions
            .filter(gs => (gs.participantIds?.length ?? 0) <= 1)
            .map(gs => gs.id),
    );

    // Process group sessions
    for (const gs of groupSessions) {
        const messages = forModel(loadChatMessages(gs.id));
        const soloCharacterGroup = soloGroupIds.has(gs.id);
        const senderByMessageId = new Map<string, { characterId?: string; senderName?: string }>();
        if (personalMemory && !soloCharacterGroup) {
            for (const msg of messages) {
                senderByMessageId.set(msg.id, {
                    characterId: msg.senderCharacterId,
                    senderName: msg.senderName,
                });
            }
        }
        for (const msg of messages) {
            if (msg.isRetracted) continue;
            if (isPromptHiddenChatMessage(msg)) continue;
            if (options?.afterTimestamp && msg.createdAt <= options.afterTimestamp) continue;
            if (personalMemory && !groupMessageInvolvesCharacter(msg, { characterId, names: partyNames }, {
                soloCharacterGroup,
                senderByMessageId,
                otherNames,
            })) continue;

            let sender: string;
            if (msg.role === "user") sender = userName;
            else if (msg.role === "tool") sender = "工具";
            else if (isSystemInstructionMessage(msg)) sender = "系统指令";
            else if (msg.role === "system") continue; // skip system messages in group timeline
            else sender = msg.senderName || "未知";

            const msgLabel = formatPromptEventLabel(`群聊「${gs.groupName || "群聊"}」`, msg.createdAt, timeAware, timestampOptions);
            let content = stripStateAndInnerForPrompt(msg.content || "");

            // Action notifications: group format with names
            if (msg.mediaType === "accept_red_packet") content = `[${msg.mediaData?.claimer || ""}领取了${msg.mediaData?.owner || ""}的红包]`;
            else if (msg.mediaType === "decline_red_packet") content = `[${msg.mediaData?.claimer || ""}退回了${msg.mediaData?.owner || ""}的红包]`;
            else if (msg.mediaType === "accept_transfer") content = `[${msg.mediaData?.claimer || ""}领取了${msg.mediaData?.owner || ""}的转账]`;
            else if (msg.mediaType === "decline_transfer") content = `[${msg.mediaData?.claimer || ""}退回了${msg.mediaData?.owner || ""}的转账]`;
            else if (msg.mediaType === "accept_payment_request") content = `[${msg.mediaData?.claimer || ""}接受了${msg.mediaData?.owner || ""}的代付]`;
            else if (msg.mediaType === "decline_payment_request") content = `[${msg.mediaData?.claimer || ""}拒绝了${msg.mediaData?.owner || ""}的代付]`;
            else if (msg.mediaType === "poke") content = `[${msg.mediaData?.pokeSender || ""}拍了拍${msg.mediaData?.pokeTarget || ""}]`;
            else if (msg.mediaType === "group_admin_notice" && msg.mediaData?.adminAction) {
                content = buildGroupAdminBracketText(
                    msg.mediaData.adminAction,
                    msg.mediaData.adminActorName || "",
                    msg.mediaData.adminTargetName || "",
                    msg.mediaData.adminMuteMinutes,
                );
            }
            // Represent rich media as text when content is empty
            else if (!content && msg.mediaType) {
                if (msg.mediaType === "sticker") content = `[表情包:${msg.mediaData?.label || "贴纸"}]`;
                else if (msg.mediaType === "audio") content = `[语音条:${msg.mediaData?.label || "语音消息"}]`;
                else if (msg.mediaType === "image") content = formatPhotoDirectiveForPrompt(msg);
                else if (msg.mediaType === "red_packet") {
                    const cnt = msg.mediaData?.count;
                    content = cnt && cnt > 1
                        ? `[红包:${msg.mediaData?.amount ?? 0}:${cnt}:${msg.mediaData?.label || "恭喜发财"}]`
                        : `[红包:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "恭喜发财"}]`;
                }
                else if (msg.mediaType === "transfer") {
                    const sn = msg.mediaData?.senderName;
                    const rn = msg.mediaData?.recipientName;
                    content = sn && rn
                        ? `[转账:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "转账"}:${sn}:${rn}]`
                        : `[转账:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "转账"}]`;
                }
                else if (msg.mediaType === "contact_card") {
                    content = `[名片:${msg.mediaData?.contactCardName || msg.mediaData?.label || "联系人"}]`;
                }
                else if (msg.mediaType === "gift") {
                    const giftName = msg.mediaData?.giftName || msg.mediaData?.label || "礼物";
                    content = msg.mediaData?.recipientName
                        ? `[礼物:${giftName}:${msg.mediaData.recipientName}]`
                        : `[礼物:${giftName}]`;
                }
                else if (msg.mediaType === "payment_request") content = `[代付请求:${msg.mediaData?.paymentRequestAmountLabel || (msg.mediaData?.amount != null ? `¥${msg.mediaData.amount}` : "待支付")}]`;
                else if (msg.mediaType === "music_share") content = `[音乐分享:${msg.mediaData?.musicTitle || ""}]`;
                else if (msg.mediaType === "xiaohongshu_note_share") content = formatXiaohongshuShareForPrompt({
                    author: msg.mediaData?.xiaohongshuAuthor,
                    title: msg.mediaData?.xiaohongshuTitle,
                    body: msg.mediaData?.xiaohongshuBody,
                    description: msg.mediaData?.xiaohongshuDescription,
                });
                else if (msg.mediaType === "location") content = `[位置:${msg.mediaData?.label || ""}]`;
            }

            if (!content.trim()) continue;
            if (personalMemory) {
                content = scopeGroupTextForPersonalMemory(content, msg, { characterId, names: partyNames }, {
                    soloCharacterGroup,
                    senderByMessageId,
                    otherNames,
                });
            }
            if (!content.trim()) continue;

            entries.push({
                id: msg.id,
                sourceApp: "chat",
                sourceDetail: "group",
                groupSessionId: gs.id,
                groupName: gs.groupName || "群聊",
                timestamp: msg.createdAt,
                content: `${msgLabel} ${sender}: ${content}`,
            });
        }
    }

    if (session) {
        const messages = forModel(loadChatMessages(session.id));
        for (const msg of messages) {
            if (msg.isRetracted) continue;
            if (isPromptHiddenChatMessage(msg)) continue;
            if (options?.afterTimestamp && msg.createdAt <= options.afterTimestamp) continue;

            const msgLabel = formatPromptEventLabel("私聊", msg.createdAt, timeAware, timestampOptions);

            if (msg.role === "system") {
                // UI-only notification — skip from prompt
                if (msg.mediaType === "music_notify") continue;
                if (msg.mediaType === "tool_notice") continue;
                if (msg.mediaType === "memory_write_request") continue;
                if (isSystemInstructionMessage(msg)) {
                    entries.push({
                        id: msg.id,
                        sourceApp: "chat",
                        sourceDetail: "system",
                        timestamp: msg.createdAt,
                        content: `${msgLabel} [系统指令] ${msg.content || ""}`,
                    });
                    continue;
                }
                // Music not found — reformat for prompt
                if (msg.mediaType === "music_not_found") {
                    const mTitle = msg.mediaData?.musicTitle || "未知歌曲";
                    entries.push({
                        id: msg.id,
                        sourceApp: "chat",
                        sourceDetail: "system",
                        timestamp: msg.createdAt,
                        content: `${msgLabel} ${mTitle}未被检索到，播放失败`,
                    });
                    continue;
                }
                entries.push({
                    id: msg.id,
                    sourceApp: "chat",
                    sourceDetail: "system",
                    timestamp: msg.createdAt,
                    content: `${msgLabel} ${msg.content || ""}`,
                });
                continue;
            }

            const sender = msg.role === "user" ? userName : msg.role === "tool" ? "工具" : charName;
            let content = stripStateAndInnerForPrompt(msg.content || "");

            // Action notifications: always override content to bracket format (stored content is natural language for UI)
            if (msg.mediaType === "accept_red_packet") content = "[领取红包]";
            else if (msg.mediaType === "decline_red_packet") content = "[拒收红包]";
            else if (msg.mediaType === "accept_transfer") content = "[领取转账]";
            else if (msg.mediaType === "decline_transfer") content = "[拒收转账]";
            else if (msg.mediaType === "accept_payment_request") content = "[接受代付]";
            else if (msg.mediaType === "decline_payment_request") content = "[拒绝代付]";
            else if (msg.mediaType === "poke") content = `[我拍了拍${msg.mediaData?.pokeTarget || ""}]`;
            // Represent rich media as text when content is empty
            else if (!content && msg.mediaType) {
                if (msg.mediaType === "sticker") content = `[表情包:${msg.mediaData?.label || "贴纸"}]`;
                else if (msg.mediaType === "audio") content = `[语音条:${msg.mediaData?.label || "语音消息"}]`;
                else if (msg.mediaType === "image") content = formatPhotoDirectiveForPrompt(msg);
                else if (msg.mediaType === "red_packet") content = `[红包:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "恭喜发财"}]`;
                else if (msg.mediaType === "transfer") content = `[转账:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "转账"}]`;
                else if (msg.mediaType === "contact_card") {
                    content = `[名片:${msg.mediaData?.contactCardName || msg.mediaData?.label || "联系人"}]`;
                }
                else if (msg.mediaType === "gift") {
                    const giftName = msg.mediaData?.giftName || msg.mediaData?.label || "礼物";
                    content = msg.mediaData?.recipientName
                        ? `[礼物:${giftName}:${msg.mediaData.recipientName}]`
                        : `[礼物:${giftName}]`;
                }
                else if (msg.mediaType === "payment_request") content = `[代付请求:${msg.mediaData?.paymentRequestAmountLabel || (msg.mediaData?.amount != null ? `¥${msg.mediaData.amount}` : "待支付")}]`;
                else if (msg.mediaType === "app_card") {
                    const appName = msg.mediaData?.appName || "APP";
                    const title = msg.mediaData?.appCardTitle || msg.mediaData?.label || "应用卡片";
                    const body = msg.mediaData?.appCardBody || msg.mediaData?.appCardSummary || msg.content;
                    content = body ? `[${appName}卡片:${title}]${body}` : `[${appName}卡片:${title}]`;
                }
                else if (msg.mediaType === "voice_call" || msg.mediaType === "video_call") content = `[我发起了${msg.mediaType === "voice_call" ? "语音" : "视频"}通话]`;
                else if (msg.mediaType === "location") content = `[位置:${msg.mediaData?.label || ""}]`;
                else if (msg.mediaType === "music_share") content = `[音乐分享:${msg.mediaData?.musicTitle || ""}]`;
                else if (msg.mediaType === "xiaohongshu_note_share") content = formatXiaohongshuShareForPrompt({
                    author: msg.mediaData?.xiaohongshuAuthor,
                    title: msg.mediaData?.xiaohongshuTitle,
                    body: msg.mediaData?.xiaohongshuBody,
                    description: msg.mediaData?.xiaohongshuDescription,
                });
                else if (msg.mediaType === "media_file") {
                    const ft = msg.mediaData?.fileType;
                    const label = msg.mediaData?.fileName || "文件";
                    if (ft === "image") content = `[工具生成的图片:${label}]`;
                    else if (ft === "audio") content = `[工具生成的音频:${label}]`;
                    else if (ft === "video") content = `[工具生成的视频:${label}]`;
                    else content = `[工具生成的文件:${label}]`;
                }
            }

            if (!content.trim()) continue;

            entries.push({
                id: msg.id,
                sourceApp: "chat",
                sourceDetail: "direct",
                timestamp: msg.createdAt,
                content: `${msgLabel} ${sender}: ${content}`,
            });
        }
    }

    // Sort by timestamp ascending
    entries.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    return entries;
}

// Fixed order — lower = further from LLM output (appears higher in prompt)
const FEATURE_ORDER: Record<string, number> = { game: 0.5, moments: 1, xiaohongshu: 1.5, checkphone: 1.7, story: 2, vn: 2, theater: 2.2, cocreate: 2.4, diary_entry: 2.45, notewall: 2.5, custom_app: 2.6, group_chat: 3, chat: 4 };
// Map appId → XML tag name for the "current feature" wrapper
const FEATURE_TAG: Record<string, string> = {
    chat: "recent_chat",
    group_chat: "recent_group_chat",
    moments: "recent_moments",
    story: "recent_events",
    vn: "recent_events",
    game: "recent_game",
    diary: "recent_notewall",
    xiaohongshu: "recent_xiaohongshu",
    checkphone: "recent_checkphone",
    cocreate: "recent_cocreate",
};

function getFeatureTag(appId: string): string {
    return appId === "custom_app" || appId.startsWith("custom_app:") ? "recent_custom_app" : FEATURE_TAG[appId] ?? FEATURE_TAG.chat;
}

function formatCoReadingTimestamp(isoStr: string, timeAware: boolean, timestampOptions?: PromptTimestampOptions): string {
    if (!timeAware) return "";
    const ts = formatPromptTimestamp(isoStr, timestampOptions);
    return ts ? ts.replace("(", "（").replace(")", "）") : "";
}

function getReadingBookTitle(msg: ChatMessage, fallback = "当前书籍"): string {
    return msg.mediaData?.readingBookTitle?.trim() || fallback;
}

function buildCoReadingBoundaryEntries(
    history: ChatMessage[],
    params: { characterName: string; userName: string; timeAware: boolean; timestampOptions?: PromptTimestampOptions },
): NativeTimelineEntry[] {
    const entries: NativeTimelineEntry[] = [];
    let lastMode: "chat" | "reading" | null = null;
    let activeBookTitle = "";

    for (const msg of history) {
        if (msg.isRetracted) continue;
        if (isPromptHiddenChatMessage(msg)) continue;
        const mode = isReadingDiscussMessage(msg) ? "reading" : "chat";
        const bookTitle = mode === "reading" ? getReadingBookTitle(msg, activeBookTitle || "当前书籍") : activeBookTitle || "当前书籍";

        if (mode !== lastMode) {
            if (mode === "reading") {
                activeBookTitle = bookTitle;
                entries.push({
                    id: `coreading_start_${msg.id}`,
                    sourceApp: "chat",
                    sourceDetail: "direct",
                    sessionId: msg.sessionId,
                    timestamp: msg.createdAt,
                    content: `[共读${formatCoReadingTimestamp(msg.createdAt, params.timeAware, params.timestampOptions)}]${params.userName}和${params.characterName}开始了共读《${activeBookTitle}》`,
                });
            } else if (lastMode === "reading") {
                entries.push({
                    id: `coreading_end_${msg.id}`,
                    sourceApp: "chat",
                    sourceDetail: "direct",
                    sessionId: msg.sessionId,
                    timestamp: msg.createdAt,
                    content: `[共读${formatCoReadingTimestamp(msg.createdAt, params.timeAware, params.timestampOptions)}]${params.userName}和${params.characterName}结束了共读《${activeBookTitle || "当前书籍"}》`,
                });
            }
            lastMode = mode;
        }

        if (mode === "reading") activeBookTitle = bookTitle;
    }

    return entries;
}

/**
 * Drop timeline entries whose source app the user has switched off in
 * 记忆来源 settings. Applies to every consumer of the timeline — the
 * short-term context assembler as well as long-term summarization.
 */
export function filterTimelineByAllowedSources(
    entries: NativeTimelineEntry[],
    allowed?: MemoryConfig["shortTermAllowedSources"],
): NativeTimelineEntry[] {
    const rules = allowed ?? loadMemoryConfig().shortTermAllowedSources ?? {};
    return entries.filter(entry => {
        const source = entry.sourceApp;
        if (source === "chat") {
            if (entry.sourceDetail === "group") return rules.group_chat !== false;
            return rules.chat !== false;
        }
        if (source === "story") return rules.story !== false;
        if (source === "vn") return rules.vn !== false;
        return (rules as Record<string, boolean | undefined>)[source] !== false;
    });
}

/**
 * Unified interface for all modules to get short-term memory context.
 *
 * Returns `RecentBlock[]` + `truncatedHistory`.
 * All short-term content (timeline entries + history messages) is merged into one
 * timestamped pool and truncated from the oldest until total tokens ≤ shortTermTokenBudget.
 *
 * For history-style appIds, the current feature's block has empty content because
 * the actual content is the history turns (wrapped by the assembler).
 */
export function prepareShortTermContext(
    characterId: string,
    appId: string,
    options?: {
        userName?: string;
        history?: ChatMessage[];
        excludeGroupSessionId?: string;
        excludeOfflineSessionId?: string;
        includeNativeToolHistory?: boolean;
        includeDirectChatEntries?: boolean;
        /** 只读取该时间之后的跨应用最近事件；剧情分线用它隔离创建前的短期记忆。 */
        afterTimestamp?: string;
        timeAware?: boolean;
        promptTimestampOptions?: PromptTimestampOptions;
    },
): {
    recentBlocks: RecentBlock[];
    truncatedHistory: ChatMessage[];
    wbActivationContext: string;
    unifiedRecentItems: UnifiedRecentItem[];
} {
    const timeAware = resolvePromptTimeAware(options?.timeAware);
    let timeline = loadNativeTimeline(characterId, {
        userName: options?.userName,
        appId: appId as import("./settings-types").ContentAppId,
        excludeOfflineSessionId: options?.excludeOfflineSessionId,
        afterTimestamp: options?.afterTimestamp,
        timeAware,
        promptTimestampOptions: options?.promptTimestampOptions,
    });

    const memConfig = loadMemoryConfig();
    if (appId === "group_chat" && !loadChatSessions().find(s => s.id === options?.excludeGroupSessionId)?.groupLinks?.shareMemory) {
        timeline = timeline.filter(e => e.sourceApp !== "chat");
    }
    timeline = filterTimelineByAllowedSources(timeline, memConfig.shortTermAllowedSources);

    // Activation context: full timeline for keyword matching (not truncated)
    const wbActivationContext = timeline.slice(-10).map(e => e.content).join("\n");
    const budget = memConfig.shortTermTokenBudget;
    const currentTag = getFeatureTag(appId);
    const history = options?.history ?? [];
    const characterName = loadCharacters().find(c => c.id === characterId)?.name ?? "角色";
    const wrapsCurrentHistory = appId === "chat" || appId === "group_chat" || appId === "story" || appId === "vn";
    const skipDirectChatEntries = appId === "chat" && !options?.includeDirectChatEntries;

    // ── Collect non-history entries per block ──
    const raw: { tag: string; order: number; entries: NativeTimelineEntry[] }[] = [];

    const groupChatEntries = timeline.filter(e =>
        e.sourceApp === "chat"
        && e.sourceDetail === "group"
        && e.groupSessionId !== options?.excludeGroupSessionId
    );
    if (groupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: groupChatEntries });
    }

    // Direct chat from timeline — skipped only when the current history already comes from chat/group_chat.
    if (!skipDirectChatEntries) {
        const chatEntries = timeline.filter(e => e.sourceApp === "chat" && e.sourceDetail === "direct");
        if (chatEntries.length > 0) {
            raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: chatEntries });
        }
    }

    const coReadingEntries = buildCoReadingBoundaryEntries(history, {
        characterName,
        userName: options?.userName ?? "用户",
        timeAware,
        timestampOptions: options?.promptTimestampOptions,
    });
    if (coReadingEntries.length > 0) {
        raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: coReadingEntries });
    }

    // Sort blocks: by order ascending, current feature always last
    raw.sort((a, b) => {
        const aCur = a.tag === currentTag ? 1 : 0;
        const bCur = b.tag === currentTag ? 1 : 0;
        if (aCur !== bCur) return aCur - bCur;
        return a.order - b.order;
    });

    // ── Unified truncation: merge entries + history by timestamp, truncate from oldest ──
    type PoolItem =
        | { kind: "entry"; timestamp: string; tokens: number; entryId: string; sourceTag: string }
        | { kind: "history"; timestamp: string; tokens: number; msgIdx: number };

    const pool: PoolItem[] = [];
    const entryMeta = new Map<string, { entry: NativeTimelineEntry; sourceTag: string }>();
    for (const r of raw) {
        for (const e of r.entries) {
            entryMeta.set(e.id, { entry: e, sourceTag: r.tag });
            pool.push({ kind: "entry", timestamp: e.timestamp, tokens: estimateTokens(e.content) + 4, entryId: e.id, sourceTag: r.tag });
        }
    }
    for (let i = 0; i < history.length; i++) {
        if (isPromptHiddenChatMessage(history[i], { includeNativeToolHistory: options?.includeNativeToolHistory })) continue;
        pool.push({ kind: "history", timestamp: history[i].createdAt, tokens: estimateTokens(history[i].content) + 4, msgIdx: i });
    }

    pool.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    // Truncate from oldest until within budget
    let total = pool.reduce((sum, p) => sum + p.tokens, 0);
    let startIdx = 0;
    if (budget > 0) {
        while (total > budget && startIdx < pool.length) {
            total -= pool[startIdx].tokens;
            startIdx++;
        }
    }

    // Determine survivors
    const survivingEntryIds = new Set<string>();
    const survivingMsgIndices = new Set<number>();
    for (let i = startIdx; i < pool.length; i++) {
        const p = pool[i];
        if (p.kind === "entry") survivingEntryIds.add(p.entryId);
        else survivingMsgIndices.add(p.msgIdx);
    }

    // Build truncated history (preserve original order)
    const truncatedHistoryWithOrigIdx = history
        .map((msg, idx) => ({ msg, idx }))
        .filter(item => survivingMsgIndices.has(item.idx));
    const truncatedHistory = truncatedHistoryWithOrigIdx.map(item => item.msg);
    const historyIndexMap = new Map<number, number>();
    truncatedHistoryWithOrigIdx.forEach((item, idx) => {
        historyIndexMap.set(item.idx, idx);
    });

    // Build recentBlocks from surviving entries
    const recentBlocks: RecentBlock[] = [];
    for (const r of raw) {
        const surviving = r.entries.filter(e => survivingEntryIds.has(e.id));
        if (surviving.length === 0) continue;
        recentBlocks.push({ tag: r.tag, content: surviving.map(e => e.content).join("\n\n") });
    }

    // History-style apps use an empty wrapper block around the real history turns.
    if (wrapsCurrentHistory && truncatedHistory.length > 0) {
        recentBlocks.push({ tag: currentTag, content: "" });
    }

    const unifiedRecentItems: UnifiedRecentItem[] = [];
    for (let i = startIdx; i < pool.length; i++) {
        const item = pool[i];
        if (item.kind === "entry") {
            const meta = entryMeta.get(item.entryId);
            if (!meta) continue;
            unifiedRecentItems.push({
                kind: "event",
                timestamp: item.timestamp,
                sourceApp: meta.entry.sourceApp,
                sourceTag: meta.sourceTag,
                text: meta.entry.content,
            });
            continue;
        }

        const historyIndex = historyIndexMap.get(item.msgIdx);
        if (historyIndex === undefined) continue;
        unifiedRecentItems.push({
            kind: "history",
            timestamp: item.timestamp,
            historyIndex,
        });
    }

    return { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems };
}

function buildNativeTimelineKey(entry: NativeTimelineEntry): string {
    return [entry.sourceApp, entry.sourceDetail ?? "", entry.groupSessionId ?? "", entry.id].join(":");
}

export function prepareGroupShortTermContext(
    characterIds: string[],
    history: ChatMessage[],
    options?: {
        userName?: string;
        excludeGroupSessionId?: string;
        excludeOfflineSessionId?: string;
        includeNativeToolHistory?: boolean;
        timeAware?: boolean;
        promptTimestampOptions?: PromptTimestampOptions;
    },
): {
    truncatedHistory: ChatMessage[];
    wbActivationContext: string;
    unifiedRecentItems: UnifiedRecentItem[];
} {
    const uniqueCharacterIds = [...new Set(characterIds)];
    const timelineByKey = new Map<string, NativeTimelineEntry>();
    const timeAware = resolvePromptTimeAware(options?.timeAware);
    const memConfig = loadMemoryConfig();
    const allowed = memConfig.shortTermAllowedSources ?? {};

    for (const characterId of uniqueCharacterIds) {
        let timeline = loadNativeTimeline(characterId, {
            userName: options?.userName,
            appId: "group_chat",
            excludeOfflineSessionId: options?.excludeOfflineSessionId,
            timeAware,
            promptTimestampOptions: options?.promptTimestampOptions,
        });
        timeline = filterTimelineByAllowedSources(timeline, allowed);
        for (const entry of timeline) {
            if (entry.sourceApp === "chat") continue;
            timelineByKey.set(buildNativeTimelineKey(entry), entry);
        }
    }

    const timeline = [...timelineByKey.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const activationPool = [
        ...timeline.map(entry => ({ timestamp: entry.timestamp, content: entry.content })),
        ...history.filter(msg => msg.mediaType !== "tool_notice").map(msg => ({ timestamp: msg.createdAt, content: msg.content })),
    ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const wbActivationContext = activationPool.slice(-10).map(item => item.content).join("\n");

    const budget = memConfig.shortTermTokenBudget;

    const raw: { tag: string; order: number; entries: NativeTimelineEntry[] }[] = [];

    const groupChatEntries = timeline.filter(e => e.sourceApp === "chat" && e.sourceDetail === "group");
    if (groupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: groupChatEntries });
    }

    // 私聊(线上+线下)不进群聊合并时间线：所有成员的私聊混在一起没有归属框架，
    // 模型分不清哪句是谁和用户私聊说的。私聊改由群引擎按成员各自的
    // <private_chat_with_user> 块注入（group-chat-engine 的 member loop）。

    type PoolItem =
        | { kind: "entry"; timestamp: string; tokens: number; entryId: string }
        | { kind: "history"; timestamp: string; tokens: number; msgIdx: number };

    const pool: PoolItem[] = [];
    const entryMeta = new Map<string, NativeTimelineEntry>();
    for (const block of raw) {
        for (const entry of block.entries) {
            const key = buildNativeTimelineKey(entry);
            entryMeta.set(key, entry);
            pool.push({
                kind: "entry",
                timestamp: entry.timestamp,
                tokens: estimateTokens(entry.content) + 4,
                entryId: key,
            });
        }
    }
    for (let i = 0; i < history.length; i++) {
        if (isPromptHiddenChatMessage(history[i], { includeNativeToolHistory: options?.includeNativeToolHistory })) continue;
        pool.push({
            kind: "history",
            timestamp: history[i].createdAt,
            tokens: estimateTokens(history[i].content) + 4,
            msgIdx: i,
        });
    }

    pool.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    let total = pool.reduce((sum, item) => sum + item.tokens, 0);
    let startIdx = 0;
    if (budget > 0) {
        while (total > budget && startIdx < pool.length) {
            total -= pool[startIdx].tokens;
            startIdx++;
        }
    }

    const survivingMsgIndices = new Set<number>();
    for (let i = startIdx; i < pool.length; i++) {
        const item = pool[i];
        if (item.kind === "history") {
            survivingMsgIndices.add(item.msgIdx);
        }
    }
    const truncatedHistoryWithOrigIdx = history
        .map((msg, idx) => ({ msg, idx }))
        .filter((item) => survivingMsgIndices.has(item.idx));
    const truncatedHistory = truncatedHistoryWithOrigIdx.map(item => item.msg);
    const historyIndexMap = new Map<number, number>();
    truncatedHistoryWithOrigIdx.forEach((item, idx) => {
        historyIndexMap.set(item.idx, idx);
    });

    const unifiedRecentItems: UnifiedRecentItem[] = [];
    for (let i = startIdx; i < pool.length; i++) {
        const item = pool[i];
        if (item.kind === "entry") {
            const entry = entryMeta.get(item.entryId);
            if (!entry) continue;
            unifiedRecentItems.push({
                kind: "event",
                timestamp: item.timestamp,
                sourceApp: entry.sourceApp,
                sourceTag: entry.sourceDetail === "group" ? "recent_group_chat" : (
                    entry.sourceApp === "moments" ? "recent_moments" :
                            entry.sourceApp === "game" ? "recent_game" :
                                entry.sourceApp === "xiaohongshu" ? "recent_xiaohongshu" :
                                    entry.sourceApp === "checkphone" ? "recent_checkphone" :
                                                entry.sourceApp === "cocreate" ? "recent_cocreate" :
                                                    entry.sourceApp === "custom_app" ? "recent_custom_app" :
                                                        entry.sourceApp === "story" && entry.sourceDetail === "black_market_theater" ? "recent_theater" :
                                                            entry.sourceApp === "diary" && entry.sourceDetail === "diary_entry" ? "recent_diary" :
                                                                entry.sourceApp === "diary" && entry.sourceDetail === "notewall" ? "recent_notewall" :
                                                                    entry.sourceApp === "chat" ? "recent_chat" : "recent_events"
                ),
                text: entry.content,
            });
            continue;
        }

        const historyIndex = historyIndexMap.get(item.msgIdx);
        if (historyIndex === undefined) continue;
        unifiedRecentItems.push({
            kind: "history",
            timestamp: item.timestamp,
            historyIndex,
        });
    }

    return { truncatedHistory, wbActivationContext, unifiedRecentItems };
}
