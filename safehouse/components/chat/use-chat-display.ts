"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { ChatSession } from "@/lib/chat-storage";
import { type ParsedMessagePart } from "@/lib/rich-message-parser";
import { isKnownStickerLabel } from "@/lib/sticker-data";

import { loadCharacters } from "@/lib/character-storage";
import { Character } from "@/lib/character-types";

import { loadBindingConfig, loadRegexes, resolveBinding } from "@/lib/settings-storage";
import { applyDisplayRegex, applyEditRegex } from "@/lib/llm-prompt-assembler";
import type { UserIdentity } from "@/components/settings/user-identity";
import type { RegexConfig } from "@/lib/settings-types";
import { MacroEngine } from "@/lib/macro-engine";

export function useChatDisplay(
    session: ChatSession, character: Character | null, userIdentity: UserIdentity | null, regexRevision: number,
) {
    // Group chat: map of characterId → Character for quick lookup
    const groupCharMap = useMemo(() => {
        if (!session.isGroup) return new Map<string, Character>();
        const chars = loadCharacters();
        const map = new Map<string, Character>();
        for (const id of session.participantIds || []) {
            const c = chars.find(ch => ch.id === id);
            if (c) map.set(id, c);
        }
        return map;
    }, [session.isGroup, session.participantIds]);

    // Flat array of group characters for components that need it
    const groupCharacters = useMemo(() => [...groupCharMap.values()], [groupCharMap]);
    const groupCharacterNames = useMemo(() => groupCharacters.map(item => item.name).filter(Boolean).join("、"), [groupCharacters]);

    const activeRegexes = useMemo<RegexConfig[]>(() => {
        const bindings = loadBindingConfig();
        const activeSlot = resolveBinding(bindings, session.isGroup ? undefined : session.contactId, session.isGroup ? "group_chat" : "chat");
        const allRegexes = loadRegexes();
        return (activeSlot.regexIds || [])
            .map(id => allRegexes.find(regex => regex.id === id))
            .filter((regex): regex is RegexConfig => Boolean(regex));
    }, [regexRevision, session.contactId, session.isGroup]);

    const displayRegexMacroEngine = useMemo(() => {
        const charName = session.isGroup
            ? (session.groupName || groupCharacterNames || "群聊")
            : (character?.name || "对方");
        const engine = new MacroEngine(charName, userIdentity?.name || "你");
        engine.group = groupCharacterNames || (session.isGroup ? (session.groupName || "群聊") : "");
        return engine;
    }, [character?.name, groupCharacterNames, session.groupName, session.isGroup, userIdentity?.name]);

    const getRegexActiveTags = useCallback((isOffline: boolean) => (
        session.isGroup
            ? ["group_chat", isOffline ? "offline" : "text"]
            : ["chat", isOffline ? "offline" : "text"]
    ), [session.isGroup]);

    // 显示正则结果缓存：每条消息每次渲染都会跑一遍用户正则管道（含正则编译与宏展开），
    // 长列表 + 频繁更新消息 时是全列表卡顿的主因。结果对 (placement,offline,text) 是
    // 纯函数，regex/宏引擎变化时整体清空即可。
    const displayTextCacheRef = useRef<Map<string, string>>(new Map());
    // 渲染期同步失效：regexes/宏引擎变化后的那一帧渲染发生在 useEffect 清理之前，
    // 不清掉会读到旧规则的产物且再无人触发重算。比较上下文身份，变了就清。
    const displayTextCacheCtxRef = useRef<{ regexes: RegexConfig[]; engine: typeof displayRegexMacroEngine } | null>(null);
    useEffect(() => {
        displayTextCacheRef.current.clear();
    }, [activeRegexes, displayRegexMacroEngine, session.isGroup]);

    const renderDisplayText = useCallback((
        text: string,
        placement: 1 | 2 | 5 | 6,
        isOffline = false,
    ) => {
        if (!text || activeRegexes.length === 0) return text;
        const ctx = displayTextCacheCtxRef.current;
        if (!ctx || ctx.regexes !== activeRegexes || ctx.engine !== displayRegexMacroEngine) {
            displayTextCacheRef.current.clear();
            displayTextCacheCtxRef.current = { regexes: activeRegexes, engine: displayRegexMacroEngine };
        }
        const cache = displayTextCacheRef.current;
        const key = `${placement}\x1f${isOffline ? 1 : 0}\x1f${text}`;
        if (cache.has(key)) return cache.get(key)!;
        const out = applyDisplayRegex(text, activeRegexes, placement, {
            macroEngine: displayRegexMacroEngine,
            activeTags: getRegexActiveTags(isOffline),
        });
        if (cache.size > 4000) cache.clear();
        cache.set(key, out);
        return out;
    }, [activeRegexes, displayRegexMacroEngine, getRegexActiveTags]);

    const applyEditTextRegex = useCallback((
        text: string,
        placement: 1 | 2 | 5 | 6,
        isOffline = false,
    ) => {
        if (!text || activeRegexes.length === 0) return text;
        return applyEditRegex(text, activeRegexes, placement, {
            macroEngine: displayRegexMacroEngine,
            activeTags: getRegexActiveTags(isOffline),
        });
    }, [activeRegexes, displayRegexMacroEngine, getRegexActiveTags]);

    // 「丢弃角色输出的无效表情包」开关：滤除名称不在角色表情包/内置表情中的 sticker part
    const stripInvalidStickerParts = useCallback((parts: ParsedMessagePart[], senderCharacterId?: string): ParsedMessagePart[] => {
        if (session.discardInvalidStickers !== true) return parts;
        const characterIds = senderCharacterId
            ? [senderCharacterId]
            : (session.isGroup ? (session.participantIds ?? []) : [session.contactId]);
        return parts.filter(part => part.mediaType !== "sticker"
            || isKnownStickerLabel(part.mediaData?.label || "", characterIds));
    }, [session.discardInvalidStickers, session.isGroup, session.participantIds, session.contactId]);

    return { groupCharMap, groupCharacters, renderDisplayText, applyEditTextRegex, stripInvalidStickerParts };
}
