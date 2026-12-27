"use client";

import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { ChatMessage, isReadingDiscussMessage } from "@/lib/chat-storage";
import { parseAIResponse } from "@/lib/rich-message-parser";
import { normalizeTextBubbleContent } from "./message-bubble";

import { Character } from "@/lib/character-types";

import type { UserIdentity } from "@/components/settings/user-identity";
import { buildGroupAdminNoticeText } from "@/lib/group-admin";
import { isTransientMessage } from "./chat-message-window";

import { loadChatSettings } from "@/features/chat-settings/store";
import { onAppEvent } from "@/lib/core/event-bus";
import { noticeKind, type NoticePreferences } from "@/features/message-actions/notices";
import { CALL_NOTICE, isSystemAction } from "@/features/chat-history/model";

function messageText(content: unknown): string {
    return typeof content === "string" ? content : "";
}
// 拍一拍/群管理通知/通话留痕渲染成灰色系统小字，没有 💭 面板入口——
// 状态栏/内心独白/状态值挂上去会被显示层吞掉，挂载时必须跳过它们
export function canCarryFoldedPanel(part: { content?: string; mediaType?: ChatMessage["mediaType"] }): boolean {
    if (part.mediaType === "poke" || part.mediaType === "group_admin_notice") return false;
    return !CALL_NOTICE.test(part.content || "");
}
export function uiRole(msg: ChatMessage): string {
    return isSystemAction(msg) ? "system" : msg.role;
}

const CHAT_VISUAL_MEDIA_TYPES = new Set([
    "sticker",
    "dice",
    "red_packet",
    "transfer",
    "payment_request",
    "gift",
    "contact_card",
    "image",
    "location",
    "music_share",
    "xiaohongshu_note_share",
    "app_card",
    "audio",
    "video",
    "quote",
    "media_file",
]);
export function getChatFlowVisibleContent(msg: ChatMessage, displayContent?: string): string {
    return normalizeTextBubbleContent(messageText(displayContent ?? msg.content));
}

export function isChatVisualMedia(msg: ChatMessage): boolean {
    return !!msg.mediaType && CHAT_VISUAL_MEDIA_TYPES.has(msg.mediaType);
}
/** 思维链触发条的单行摘要：取首个非空行并剥离 markdown 标记（**、`、# 等），避免星号原样显示 */
export function reasoningPreviewLine(text: string): string {
    for (const rawLine of text.split("\n")) {
        const line = rawLine
            .replace(/```+/g, "")
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/\*\*([^*]+)\*\*/g, "$1")
            .replace(/__([^_]+)__/g, "$1")
            .replace(/\*([^*]+)\*/g, "$1")
            .replace(/`([^`]+)`/g, "$1")
            .replace(/^\s*#{1,6}\s+/, "")
            .replace(/^\s*>\s+/, "")
            .replace(/^\s*[-*+]\s+/, "")
            .replace(/[*`]+/g, "")
            .trim();
        if (line) return line;
    }
    return "思考过程";
}

export function isHiddenChatFlowMessage(msg: ChatMessage, displayContent?: string): boolean {
    if (msg.mediaType === "tool_result" || msg.mediaType === "tool_call") return true;
    return !isChatVisualMedia(msg)
        && !getChatFlowVisibleContent(msg, displayContent)
        && uiRole(msg) !== "system"
        && !msg.statusPanel
        && !msg.innerMonologue
        && !msg.reasoningText;
}
const TIME_GAP = 1 * 60 * 1000;

export function shouldShowTimestamp(currentMsg: string, prevMsg: string | null): boolean {
    if (!prevMsg) return true; // First message always shows time
    return new Date(currentMsg).getTime() - new Date(prevMsg).getTime() > TIME_GAP;
}
export type RenderChatMessage = ChatMessage & {
    displayProjected?: boolean;
    displaySourceId?: string;
};

type DisplayText = (text: string, placement: 1 | 2 | 5 | 6, isOffline?: boolean) => string;

export function useChatProjection(
    displayMessages: ChatMessage[],
    renderDisplayText: DisplayText,
    character: Character | null,
    userIdentity: UserIdentity | null,
    noticeOwner: string,
) {
    const getMessageDisplayContent = useCallback((message: RenderChatMessage): string => {
        const content = messageText(message.content);
        return message.displayProjected
            ? content
            : renderDisplayText(content, message.role === "user" ? 1 : 2, false);
    }, [renderDisplayText]);
    const normalizeDisplayParts = useCallback((parts: ReturnType<typeof parseAIResponse>["parts"]) => {
        const charN = character?.name || "对方";
        const userN = userIdentity?.name || "你";
        return parts.flatMap(part => {
            if (
                part.mediaType === "voice_call" ||
                part.mediaType === "video_call" ||
                part.mediaType === "accept_red_packet" ||
                part.mediaType === "decline_red_packet" ||
                part.mediaType === "accept_transfer" ||
                part.mediaType === "decline_transfer" ||
                part.mediaType === "accept_payment_request" ||
                part.mediaType === "decline_payment_request"
            ) {
                return [];
            }
            if (part.mediaType === "music") {
                const title = part.mediaData?.musicTitle || part.mediaData?.label;
                return title ? [{ content: `[音乐:${title}]` }] : [];
            }
            if (part.mediaType === "group_admin_notice") {
                const d = part.mediaData;
                if (!d?.adminAction || !d.adminActorName) return [];
                return [{
                    content: buildGroupAdminNoticeText(d.adminAction, d.adminActorName, d.adminTargetName || "", d.adminMuteMinutes),
                    mediaType: "group_admin_notice" as const,
                    mediaData: d,
                }];
            }
            if (part.mediaType === "poke") {
                const pokeSender = (part.mediaData?.pokeSender === "我" ? charN : part.mediaData?.pokeSender) || charN;
                const pokeAction = part.mediaData?.pokeAction?.trim();
                if (pokeAction) {
                    return [{
                        content: `${pokeSender}${pokeAction}`,
                        mediaType: "poke" as const,
                        mediaData: { pokeSender, pokeAction },
                    }];
                }
                const pokeTarget = part.mediaData?.pokeTarget || userN;
                return [{
                    content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                    mediaType: "poke" as const,
                    mediaData: { pokeSender, pokeTarget },
                }];
            }
            return [part];
        }).filter(part => part.mediaType || part.content.trim());
    }, [character?.name, userIdentity?.name]);
    // ── Voice call message grouping ──────────────────
    // Deduplicate messages (staggered timeouts + concurrent reloads can cause duplicates)
    const [prefs, setPrefs] = useState<NoticePreferences>(() => loadChatSettings(noticeOwner).notices ?? {});
    useEffect(() => {
        if (!noticeOwner) {
            setPrefs({});
            return;
        }
        const refresh = () => setPrefs(loadChatSettings(noticeOwner).notices ?? {});
        refresh();
        return onAppEvent("chat-settings-updated", ({ characterId }) => {
            if (characterId === noticeOwner) refresh();
        });
    }, [noticeOwner]);
    const dedupedMessages = useMemo(() => {
        const seen = new Set<string>();
        return displayMessages.filter(m => {
            const kind=noticeKind(m);
            if(kind && prefs[kind]===false)return false;
            if (isReadingDiscussMessage(m)) return false;
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
        });
    }, [displayMessages, prefs]);

    // 批次解析缓存见下方 projectedMessages；正则/解析参数变化时整体失效。
    const batchProjectionCacheRef = useRef<Map<string, { parsed: ReturnType<typeof parseAIResponse>; parts: ReturnType<typeof normalizeDisplayParts> } | null>>(new Map());
    // 投影行缓存：批次成员引用没变就整组复用投影出的消息对象——否则每次 memo 重跑
    // 都产生新对象引用，下游 MessageBubble 的 memo 全部被击穿。成员对象本身是
    // 不可变更新的（编辑/语音状态都会换新对象），逐引用比较即可保证正确。
    const projectedRowsCacheRef = useRef<Map<string, { members: ChatMessage[]; rows: RenderChatMessage[] }>>(new Map());
    // 同 displayTextCache：memo 在 useEffect 之前执行，依赖身份变了要当场失效缓存。
    const batchProjectionCacheForRef = useRef<{ rd: typeof renderDisplayText; np: typeof normalizeDisplayParts } | null>(null);
    useEffect(() => {
        batchProjectionCacheRef.current.clear();
        projectedRowsCacheRef.current.clear();
    }, [renderDisplayText, normalizeDisplayParts]);

    const projectedMessages = useMemo<RenderChatMessage[]>(() => {
        const cacheFor = batchProjectionCacheForRef.current;
        if (!cacheFor || cacheFor.rd !== renderDisplayText || cacheFor.np !== normalizeDisplayParts) {
            batchProjectionCacheRef.current.clear();
            projectedRowsCacheRef.current.clear();
            batchProjectionCacheForRef.current = { rd: renderDisplayText, np: normalizeDisplayParts };
        }
        const batches = new Map<string, ChatMessage[]>();
        for (const msg of dedupedMessages) {
            if (msg.role !== "assistant" || !msg.responseBatchId || !msg.rawResponseText?.trim()) continue;
            const key = `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}`;
            const batch = batches.get(key) || [];
            batch.push(msg);
            batches.set(key, batch);
        }

        const projected: RenderChatMessage[] = [];
        const consumedBatchKeys = new Set<string>();
        for (const msg of dedupedMessages) {
            const batchKey = msg.role === "assistant" && msg.responseBatchId && msg.rawResponseText?.trim()
                ? `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}`
                : "";
            if (!batchKey) {
                projected.push(msg);
                continue;
            }
            if (consumedBatchKeys.has(batchKey)) continue;
            consumedBatchKeys.add(batchKey);

            const batch = batches.get(batchKey) || [msg];
            const raw = batch[0]?.rawResponseText?.trim();
            if (!raw) {
                projected.push(...batch);
                continue;
            }
            // 整组投影行复用：成员引用全等 → 直接吐出上次投影的消息对象，
            // 下游 MessageBubble memo 才不会被新引用击穿。
            const cachedRows = projectedRowsCacheRef.current.get(batchKey);
            if (cachedRows
                && cachedRows.members.length === batch.length
                && cachedRows.members.every((m, i) => m === batch[i])) {
                projected.push(...cachedRows.rows);
                continue;
            }
            // 批次解析缓存：新增一条消息会整体重跑这个 memo；raw→displayRaw→parseAIResponse
            // →normalizeDisplayParts 是全量正则+结构解析，对同一 batchKey 完全重复。缓存解析
            // 结果（不缓存投影出的消息对象，保证 mediaData 等存储侧字段始终取最新）。
            let batchParsed = batchProjectionCacheRef.current.get(batchKey);
            if (batchParsed === undefined) {
                const displayRaw = renderDisplayText(raw, 2, false);
                batchParsed = displayRaw === raw
                    ? null
                    : (() => {
                        const parsed = parseAIResponse(displayRaw, []);
                        return { parsed, parts: normalizeDisplayParts(parsed.parts) };
                    })();
                if (batchProjectionCacheRef.current.size > 500) batchProjectionCacheRef.current.clear();
                batchProjectionCacheRef.current.set(batchKey, batchParsed);
            }
            if (!batchParsed) {
                projected.push(...batch);
                continue;
            }
            const { parsed, parts } = batchParsed;
            const batchRows: RenderChatMessage[] = [];
            // 面板投影到第一条能显示它的消息上（拍一拍/通话留痕是系统小字，没有面板入口）
            const displayMetaIdx = parts.findIndex(canCarryFoldedPanel);
            const storedMeta = batch.find(m => m.statusPanel || m.innerMonologue || m.reasoningText || (m.stateValues && m.stateValues.length > 0));
            let metaProjected = false;
            parts.forEach((part, index) => {
                const base = batch[Math.min(index, batch.length - 1)] || batch[0];
                if (!base) return;
                const sourceId = base.id;
                const id = index < batch.length ? sourceId : `${batch[0].id}__display_${index}`;
                const isMetaSlot = index === displayMetaIdx;
                const statusPanelHere = isMetaSlot ? (parsed.statusPanel || storedMeta?.statusPanel) : undefined;
                // 面板从 storedMeta 挪到了别的槽位，戳要跟着面板走：光靠 ...base 展开会取到
                // 槽位那条消息的戳（多半是空的），投影后状态栏就退回原生渲染了。
                const statusRegionModeHere = isMetaSlot && statusPanelHere
                    ? (storedMeta?.statusRegionMode ?? base.statusRegionMode)
                    : undefined;
                const innerMonologueHere = isMetaSlot ? (parsed.innerMonologue || storedMeta?.innerMonologue) : undefined;
                const reasoningTextHere = isMetaSlot ? storedMeta?.reasoningText : undefined;
                const stateValuesHere = isMetaSlot ? storedMeta?.stateValues : undefined;
                const freshStateValuesHere = isMetaSlot ? storedMeta?.freshStateValues : undefined;
                if (isMetaSlot && (statusPanelHere || innerMonologueHere || reasoningTextHere || (stateValuesHere && stateValuesHere.length > 0))) {
                    metaProjected = true;
                }
                // 语音条的 mediaData 里存着播放必需的状态（synthesizedFromText/voiceDuration），
                // 直接用重解析结果整体替换会把它们丢掉，导致气泡永远判定"待重合成"而点不响。
                // 双方都是语音条时按存储值打底、重解析字段覆盖。
                const mediaData = part.mediaType === "audio" && base.mediaType === "audio" && base.mediaData
                    ? { ...base.mediaData, ...part.mediaData }
                    : part.mediaData;
                // 手动译文挂在存储消息的 mediaData 上，重解析的 part.mediaData 没有它——按槽位带回。
                // index >= batch.length 的行共享最后一个 base，不能带回，否则同一译文会显示到多个气泡
                const mediaDataWithTranslation = index < batch.length && !mediaData?.manualTranslation && base.mediaData?.manualTranslation
                    ? { ...(mediaData ?? {}), manualTranslation: base.mediaData.manualTranslation }
                    : mediaData;
                batchRows.push({
                    ...base,
                    id,
                    content: part.content,
                    mediaType: part.mediaType,
                    mediaData: mediaDataWithTranslation,
                    statusPanel: statusPanelHere,
                    statusRegionMode: statusRegionModeHere,
                    innerMonologue: innerMonologueHere,
                    reasoningText: reasoningTextHere,
                    stateValues: stateValuesHere,
                    freshStateValues: freshStateValuesHere,
                    displayProjected: true,
                    displaySourceId: sourceId,
                });
            });
            // 投影后没有任何消息驮面板（比如整段只剩拍一拍/通话留痕）→ 补一条空投影消息
            if (!metaProjected && storedMeta) {
                batchRows.push({
                    ...storedMeta,
                    id: `${batch[0].id}__display_meta`,
                    content: "",
                    mediaType: undefined,
                    mediaData: undefined,
                    displayProjected: true,
                    displaySourceId: storedMeta.id,
                });
            }
            projected.push(...batchRows);
            if (projectedRowsCacheRef.current.size > 500) projectedRowsCacheRef.current.clear();
            projectedRowsCacheRef.current.set(batchKey, { members: batch.slice(), rows: batchRows });
        }
        return projected;
    }, [dedupedMessages, normalizeDisplayParts, renderDisplayText]);

    // Build a map: startMsgId → { startIdx, endIdx, duration }
    // and a set of all message indices that belong to a voice call group
    const voiceCallGroups = useMemo(() => {
        const groups: { startId: string; startIdx: number; endIdx: number; duration: string; callType: "voice" | "video" }[] = [];
        const memberSet = new Set<number>();

        let i = 0;
        while (i < projectedMessages.length) {
            const msg = projectedMessages[i];
            if (uiRole(msg) !== "system") { i++; continue; }
            // Detect call START precisely: "发起了语音通话" / "发起了视频通话"
            const content = messageText(msg.content);
            const isVoiceStart = content.includes("发起了语音通话");
            const isVideoStart = content.includes("发起了视频通话");
            if (isVoiceStart || isVideoStart) {
                const callType = isVideoStart ? "video" : "voice";
                const kw = isVideoStart ? "视频通话" : "语音通话";
                let endIdx = -1;
                let duration = "";
                for (let j = i + 1; j < projectedMessages.length; j++) {
                    if (uiRole(projectedMessages[j]) !== "system") continue;
                    const c = messageText(projectedMessages[j].content);
                    // Another call start → separate call, stop
                    if (c.includes("发起了语音通话") || c.includes("发起了视频通话")) break;
                    // Call end: 挂断/拒绝/取消（兼容"群语音通话"/"群视频通话"）
                    if (c.includes(`挂断了${kw}`) || c.includes(`挂断了群${kw}`) || c.includes(`拒绝了${kw}`) || c.includes(`拒绝了群${kw}`) || c.includes(`取消了${kw}`) || c.includes(`取消了群${kw}`)) {
                        endIdx = j;
                        const match = c.match(/时长\s*(\d+:\d+)/);
                        duration = match ? match[1] : "";
                        break;
                    }
                }
                if (endIdx > i) {
                    groups.push({ startId: msg.id, startIdx: i, endIdx, duration, callType });
                    for (let k = i; k <= endIdx; k++) memberSet.add(k);
                    i = endIdx + 1;
                    continue;
                }
            }
            i++;
        }
        return { byStart: new Map(groups.map(group => [group.startIdx, group])), memberSet };
    }, [projectedMessages]);

    const getSelectableStoredMessageId = useCallback((msg: RenderChatMessage): string | null => {
        const id = msg.displaySourceId || msg.id;
        if (!id || id.startsWith("vc-") || isTransientMessage(id)) return null;
        return id;
    }, []);

    // 每行需要"上一条可见消息"来判定时间戳/连续气泡。原来在 JSX map 里逐行倒扫，
    // 近似 O(n²)；这里一次性正向扫出数组。
    const prevVisibleByIndex = useMemo<(RenderChatMessage | null)[]>(() => {
        const arr: (RenderChatMessage | null)[] = new Array(projectedMessages.length).fill(null);
        let prev: RenderChatMessage | null = null;
        for (let i = 0; i < projectedMessages.length; i++) {
            arr[i] = prev;
            const candidate = projectedMessages[i];
            if (voiceCallGroups.memberSet.has(i)) continue;
            const candidateDisplayContent = getMessageDisplayContent(candidate);
            if (isHiddenChatFlowMessage(candidate, candidateDisplayContent)) continue;
            prev = candidate;
        }
        return arr;
    }, [projectedMessages, voiceCallGroups, getMessageDisplayContent]);

    const visibleSelectableMessageIds = useMemo(() => {
        const ids: string[] = [];
        const seen = new Set<string>();
        projectedMessages.forEach((msg, idx) => {
            if (voiceCallGroups.memberSet.has(idx)) return;
            const storedId = getSelectableStoredMessageId(msg);
            if (!storedId || seen.has(storedId)) return;
            const displayContent = getMessageDisplayContent(msg);
            if (isHiddenChatFlowMessage(msg, displayContent)) return;
            seen.add(storedId);
            ids.push(storedId);
        });
        return ids;
    }, [getMessageDisplayContent, getSelectableStoredMessageId, projectedMessages, voiceCallGroups.memberSet]);

    return {
        projectedMessages, voiceCallGroups, prevVisibleByIndex,
        getMessageDisplayContent, getSelectableStoredMessageId, visibleSelectableMessageIds,
    };
}
