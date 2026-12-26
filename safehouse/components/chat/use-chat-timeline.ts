"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
    ChatMessage,
    CHAT_INITIAL_VISIBLE_MESSAGE_COUNT,
    CHAT_LOAD_MORE_MESSAGE_COUNT,
    loadChatMessages,
    compareChatMessages,
} from "@/lib/chat-storage";
import { readWindow } from "@/features/chat-history/index";
import { historyRow, localDay } from "@/features/chat-history/model";
import { chatDb } from "@/lib/chat-db";
import { useLoadMoreOnScroll } from "./use-load-more-on-scroll";

import { scrollElementWithinContainer } from "@/lib/dom-scroll";
import { TRANSIENT_MESSAGE_PREFIX, selectStoredMessageWindow } from "./chat-message-window";

type ScrollAnchorSnapshot = {
    messageId: string;
    offsetDelta: number;
};

type PendingMessageJump = {
    messageId: string;
    fallbackMessageId?: string;
};

export function useChatTimeline(sessionId: string) {
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [transientMessages, setTransientMessages] = useState<ChatMessage[]>([]);
    const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [historyDay, setHistoryDay] = useState<string>();
    const [hasNewer, setHasNewer] = useState(false);
    const historical = useRef(false);
    const historyRequest = useRef(0);
    const newerSentinelRef = useRef<HTMLButtonElement | null>(null);
    const [historyError, setHistoryError] = useState("");
    const INITIAL_LOAD = CHAT_INITIAL_VISIBLE_MESSAGE_COUNT;
    const LOAD_MORE_COUNT = CHAT_LOAD_MORE_MESSAGE_COUNT;
    const scrollRef = useRef<HTMLDivElement>(null);
    const visibleMessagesRef = useRef<ChatMessage[]>([]);
    const hasMoreRef = useRef(false);
    useEffect(() => { visibleMessagesRef.current = messages; }, [messages]);
    useEffect(() => { hasMoreRef.current = hasMore; }, [hasMore]);

    const replaceWindow = useCallback((nextMessages: ChatMessage[], nextHasMore: boolean) => {
        visibleMessagesRef.current = nextMessages;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        setMessages(nextMessages);
    }, []);

    const applyStoredMessageWindow = useCallback((allMsgs: ChatMessage[]) => {
        if (historical.current) return;
        const { nextMessages, nextHasMore } = selectStoredMessageWindow(
            allMsgs, visibleMessagesRef.current, hasMoreRef.current, INITIAL_LOAD,
        );
        replaceWindow(nextMessages, nextHasMore);
    }, [replaceWindow]);

    const syncMessagesFromStorage = useCallback(() => {
        if (historical.current) {
            const current = visibleMessagesRef.current;
            void chatDb.messages.bulkGet(current.map(m => m.id)).then(rows => {
                if (historical.current && current === visibleMessagesRef.current) {
                    replaceWindow(rows.filter((m): m is ChatMessage => !!m && m.sessionId === sessionId), hasMoreRef.current);
                }
            }).catch(() => setHistoryError("读取失败，请重新定位"));
            return;
        }
        applyStoredMessageWindow(loadChatMessages(sessionId));
    }, [applyStoredMessageWindow, replaceWindow, sessionId]);

    const appendMessages = useCallback((...items: ChatMessage[]) => {
        if (!historical.current) setMessages(prev => [...prev, ...items]);
    }, []);

    const appendSavedMessage = useCallback((message: ChatMessage) => {
        if (!historical.current) setMessages(prev => prev.some(item => item.id === message.id) ? prev : [...prev, message]);
    }, []);

    const updateMessage = useCallback((id: string, update: (message: ChatMessage) => ChatMessage) => {
        setMessages(prev => prev.map(item => item.id === id ? update(item) : item));
    }, []);

    const updateMedia = useCallback((id: string, mediaData: ChatMessage["mediaData"]) => {
        updateMessage(id, item => ({ ...item, mediaData }));
    }, [updateMessage]);

    const retractMessages = (ids: Set<string>) => {
        setMessages(prev => prev.map(item => ids.has(item.id) ? { ...item, isRetracted: true } : item));
    };
    const truncateMessages = (index: number) => setMessages(prev => prev.slice(0, index));
    const removeMessages = (ids: string[]) => setMessages(prev => prev.filter(item => !ids.includes(item.id)));

    const appendTransientMessage = (
        role: ChatMessage["role"],
        content: string,
        mediaType?: ChatMessage["mediaType"],
        mediaData?: ChatMessage["mediaData"],
    ) => {
        const transientMsg: ChatMessage = {
            id: `${TRANSIENT_MESSAGE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            sessionId: sessionId,
            role,
            content,
            status: "sent",
            createdAt: new Date().toISOString(),
            ...(mediaType ? { mediaType } : {}),
            ...(mediaData ? { mediaData } : {}),
        };
        setTransientMessages(prev => [...prev, transientMsg]);
    };

    const updateTransientMessage = (msgId: string, updater: (msg: ChatMessage) => ChatMessage) => {
        setTransientMessages(prev => prev.map(msg => msg.id === msgId ? updater(msg) : msg));
    };

    const removeTransientMessage = (msgId: string) => {
        setTransientMessages(prev => prev.filter(msg => msg.id !== msgId));
    };

    const resetTransientMessages = () => setTransientMessages([]);

    const needsInitialScrollRef = useRef(true);
    const prevMsgCountRef = useRef(0);
    const loadingMoreRef = useRef(false);
    const loadMoreSentinelRef = useRef<HTMLButtonElement | null>(null);
    const loadMoreScrollRestoreRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
    const loadMoreAnchorRef = useRef<ScrollAnchorSnapshot | null>(null);
    const loadMoreResizeObserverRef = useRef<ResizeObserver | null>(null);
    const loadMoreAnchorTimerRef = useRef<number | null>(null);
    const initialScrollVersionRef = useRef(0);
    const pendingSearchJumpRef = useRef<PendingMessageJump | null>(null);
    const searchJumpHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const stopLoadMoreAnchorTracking = useCallback(() => {
        loadMoreResizeObserverRef.current?.disconnect();
        loadMoreResizeObserverRef.current = null;
        if (loadMoreAnchorTimerRef.current !== null) {
            window.clearTimeout(loadMoreAnchorTimerRef.current);
            loadMoreAnchorTimerRef.current = null;
        }
        loadMoreAnchorRef.current = null;
    }, []);

    useEffect(() => stopLoadMoreAnchorTracking, [stopLoadMoreAnchorTracking]);
    useEffect(() => () => {
        if (searchJumpHighlightTimerRef.current) clearTimeout(searchJumpHighlightTimerRef.current);
    }, []);

    const flashMessageHighlight = useCallback((messageId: string) => {
        setHighlightMessageId(messageId);
        if (searchJumpHighlightTimerRef.current) {
            clearTimeout(searchJumpHighlightTimerRef.current);
        }
        searchJumpHighlightTimerRef.current = setTimeout(() => {
            setHighlightMessageId(current => current === messageId ? null : current);
            searchJumpHighlightTimerRef.current = null;
        }, 2000);
    }, []);

    const captureScrollAnchor = useCallback((): ScrollAnchorSnapshot | null => {
        const el = scrollRef.current;
        if (!el) return null;
        const containerRect = el.getBoundingClientRect();
        const candidates = Array.from(el.querySelectorAll<HTMLElement>('[id^="message-"]'));
        for (const candidate of candidates) {
            const rect = candidate.getBoundingClientRect();
            if (rect.bottom <= containerRect.top) continue;
            if (rect.top >= containerRect.bottom) continue;
            return {
                messageId: candidate.id.replace(/^message-/, ""),
                offsetDelta: candidate.offsetTop - el.scrollTop,
            };
        }
        return null;
    }, []);

    const restoreScrollAnchor = useCallback((anchor: ScrollAnchorSnapshot | null): boolean => {
        const el = scrollRef.current;
        if (!el || !anchor) return false;
        const target = document.getElementById(`message-${anchor.messageId}`);
        if (!target) return false;
        el.scrollTop = target.offsetTop - anchor.offsetDelta;
        return true;
    }, []);

    const watchLoadMoreAnchorImages = useCallback((anchor: ScrollAnchorSnapshot | null) => {
        const el = scrollRef.current;
        if (!el || !anchor) {
            stopLoadMoreAnchorTracking();
            return;
        }
        const target = document.getElementById(`message-${anchor.messageId}`);
        if (!target) {
            stopLoadMoreAnchorTracking();
            return;
        }

        loadMoreResizeObserverRef.current?.disconnect();
        loadMoreResizeObserverRef.current = null;
        if (loadMoreAnchorTimerRef.current !== null) {
            window.clearTimeout(loadMoreAnchorTimerRef.current);
            loadMoreAnchorTimerRef.current = null;
        }

        const targetTop = target.getBoundingClientRect().top;
        const imagesAboveAnchor = Array.from(el.querySelectorAll("img"))
            .filter(img => img.getBoundingClientRect().top < targetTop);

        if (imagesAboveAnchor.length === 0) {
            stopLoadMoreAnchorTracking();
            return;
        }

        const restoreAfterImageResize = () => {
            if (loadMoreAnchorRef.current !== anchor) return;
            restoreScrollAnchor(anchor);
            requestAnimationFrame(() => restoreScrollAnchor(anchor));
        };

        if (typeof ResizeObserver !== "undefined") {
            const observer = new ResizeObserver(restoreAfterImageResize);
            imagesAboveAnchor.forEach(img => observer.observe(img));
            loadMoreResizeObserverRef.current = observer;
        }

        imagesAboveAnchor.forEach(img => {
            img.addEventListener("load", restoreAfterImageResize, { once: true });
            img.addEventListener("error", restoreAfterImageResize, { once: true });
            img.decode?.().then(restoreAfterImageResize).catch(() => {});
        });

        loadMoreAnchorTimerRef.current = window.setTimeout(() => {
            if (loadMoreAnchorRef.current === anchor) {
                stopLoadMoreAnchorTracking();
            }
        }, 3000);
    }, [restoreScrollAnchor, stopLoadMoreAnchorTracking]);

    // 初次滚底后图片/字体加载还会推高 scrollHeight；在短暂窗口内盯住底部，
    // 用户一旦接管滚动（触摸/滚轮）立即停手。
    const initialScrollPinCleanupRef = useRef<(() => void) | null>(null);
    const pinScrollToBottomUntilSettled = useCallback((el: HTMLElement, scrollVersion: number) => {
        initialScrollPinCleanupRef.current?.();
        let canceled = false;
        const repin = () => {
            if (canceled || initialScrollVersionRef.current !== scrollVersion) return;
            el.scrollTop = el.scrollHeight;
        };
        repin();
        const inner = (el.firstElementChild as HTMLElement | null) ?? el;
        const ro = new ResizeObserver(repin);
        ro.observe(inner);
        let frames = 0;
        const rafRepin = () => {
            repin();
            if (!canceled && ++frames < 6) requestAnimationFrame(rafRepin);
        };
        requestAnimationFrame(rafRepin);
        const cancel = () => {
            if (canceled) return;
            canceled = true;
            ro.disconnect();
            window.clearTimeout(timer);
            el.removeEventListener("pointerdown", cancel, true);
            el.removeEventListener("wheel", cancel, true);
            el.removeEventListener("touchmove", cancel, true);
        };
        const timer = window.setTimeout(cancel, 1200);
        el.addEventListener("pointerdown", cancel, { capture: true });
        el.addEventListener("wheel", cancel, { capture: true });
        el.addEventListener("touchmove", cancel, { capture: true });
        initialScrollPinCleanupRef.current = cancel;
    }, []);

    const shiftHistory = useCallback(async (forward: boolean) => {
        if (loadingMoreRef.current || !historical.current) return;
        const current = visibleMessagesRef.current;
        const focus = forward ? current.at(-1) : current[0];
        if (!focus) return;
        loadingMoreRef.current = true;
        const request = ++historyRequest.current;
        try {
            const window = await readWindow(sessionId, focus.id,
                forward ? INITIAL_LOAD : LOAD_MORE_COUNT, forward ? LOAD_MORE_COUNT : INITIAL_LOAD);
            if (request !== historyRequest.current) return;
            if (!window) {
                setHistoryError("消息已删除，请返回刷新");
                return;
            }
            stopLoadMoreAnchorTracking();
            const el = scrollRef.current;
            if (el) {
                loadMoreAnchorRef.current = captureScrollAnchor();
                loadMoreScrollRestoreRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
            }
            setHasNewer(window.newer);
            replaceWindow(window.messages, window.older);
        } catch {
            setHistoryError("读取失败，请重新定位");
        } finally {
            if (request === historyRequest.current) loadingMoreRef.current = false;
        }
    }, [captureScrollAnchor, replaceWindow, sessionId, stopLoadMoreAnchorTracking]);

    const loadNewer = useCallback(() => void shiftHistory(true), [shiftHistory, messages]);
    useLoadMoreOnScroll({rootRef: scrollRef, sentinelRef: newerSentinelRef, enabled: hasNewer, onLoadMore: loadNewer});

    const loadMore = useCallback(() => {
        if (!hasMore || loadingMoreRef.current) return;
        if (historical.current) return void shiftHistory(false);
        stopLoadMoreAnchorTracking();
        loadingMoreRef.current = true;
        initialScrollVersionRef.current += 1;
        const el = scrollRef.current;
        if (el) {
            loadMoreAnchorRef.current = captureScrollAnchor();
            loadMoreScrollRestoreRef.current = {
                scrollHeight: el.scrollHeight,
                scrollTop: el.scrollTop,
            };
        }
        const currentCount = messages.length;
        const allMsgs = loadChatMessages(sessionId, currentCount + LOAD_MORE_COUNT + 1);
        const nextCount = Math.min(currentCount + LOAD_MORE_COUNT, allMsgs.length);
        if (nextCount <= currentCount) {
            hasMoreRef.current = false;
            setHasMore(false);
            stopLoadMoreAnchorTracking();
            loadMoreScrollRestoreRef.current = null;
            loadingMoreRef.current = false;
            return;
        }
        const nextMessages = allMsgs.slice(-nextCount);
        const nextHasMore = nextCount < allMsgs.length;
        replaceWindow(nextMessages, nextHasMore);
    }, [captureScrollAnchor, hasMore, messages, sessionId, replaceWindow, stopLoadMoreAnchorTracking, shiftHistory]);
    // 滚到接近顶部时自动加载更早的消息（按钮仍然保留，可点可滚）
    useLoadMoreOnScroll({
        rootRef: scrollRef,
        sentinelRef: loadMoreSentinelRef,
        enabled: hasMore,
        onLoadMore: loadMore,
    });

    // useLayoutEffect: runs synchronously after DOM mutation, before browser paint
    // Prevents flash of wrong scroll position, works reliably under transform: scale()
    const displayMessages = useMemo(() => {
        if (historyDay) return messages;
        return [...messages, ...transientMessages]
            .map((msg, index) => ({ msg, index }))
            .sort((a, b) => {
                const orderDiff = compareChatMessages(a.msg, b.msg);
                return orderDiff !== 0 ? orderDiff : a.index - b.index;
            })
            .map(item => item.msg);
    }, [messages, transientMessages, historyDay]);

    useLayoutEffect(() => {
        const el = scrollRef.current;
        const anchor = loadMoreAnchorRef.current;
        const loadMoreRestore = loadMoreScrollRestoreRef.current;
        if (loadMoreRestore) {
            if (el && !restoreScrollAnchor(anchor)) {
                el.scrollTop = loadMoreRestore.scrollTop + (el.scrollHeight - loadMoreRestore.scrollHeight);
            }
            loadMoreScrollRestoreRef.current = null;
            loadingMoreRef.current = false;
            prevMsgCountRef.current = displayMessages.length;
            watchLoadMoreAnchorImages(anchor);
            return;
        }

        const pendingJump = pendingSearchJumpRef.current;
        if (pendingJump && el) {
            const jumpIds = pendingJump.fallbackMessageId && pendingJump.fallbackMessageId !== pendingJump.messageId
                ? [pendingJump.messageId, pendingJump.fallbackMessageId]
                : [pendingJump.messageId];
            const targetId = jumpIds.find(id => document.getElementById(`message-${id}`));
            const target = targetId ? document.getElementById(`message-${targetId}`) as HTMLElement | null : null;
            if (targetId && target) {
                pendingSearchJumpRef.current = null;
                scrollElementWithinContainer(el, target, { behavior: "instant", block: "center" });
                const snapshot = { messageId: targetId, offsetDelta: target.offsetTop - el.scrollTop };
                loadMoreAnchorRef.current = snapshot;
                watchLoadMoreAnchorImages(snapshot);
                flashMessageHighlight(targetId);
            } else {
                pendingSearchJumpRef.current = null;
            }
            prevMsgCountRef.current = displayMessages.length;
            return;
        }

        if (needsInitialScrollRef.current && displayMessages.length > 0 && el) {
            needsInitialScrollRef.current = false;
            prevMsgCountRef.current = displayMessages.length;
            const scrollVersion = ++initialScrollVersionRef.current;

            // Wait for all images inside the scroll container to finish loading, then scroll once
            const imgs = Array.from(el.querySelectorAll("img"));
            const pending = imgs.filter(img => !img.complete);
            console.log(`[SCROLL] imgs total=${imgs.length}, pending=${pending.length}`);

            if (pending.length === 0) {
                pinScrollToBottomUntilSettled(el, scrollVersion);
                console.log(`[SCROLL] done (no pending), sH=${el.scrollHeight}`);
            } else {
                let loaded = 0;
                const onDone = () => {
                    loaded++;
                    if (loaded >= pending.length) {
                        if (initialScrollVersionRef.current !== scrollVersion || loadingMoreRef.current) return;
                        pinScrollToBottomUntilSettled(el, scrollVersion);
                        console.log(`[SCROLL] done (all loaded), sH=${el.scrollHeight}`);
                    }
                };
                for (const img of pending) {
                    img.addEventListener("load", onDone, { once: true });
                    img.addEventListener("error", onDone, { once: true });
                }
            }
        } else if (!historical.current && displayMessages.length > prevMsgCountRef.current && el) {
            el.scrollTop = el.scrollHeight;
        }
        prevMsgCountRef.current = displayMessages.length;
    }, [displayMessages, flashMessageHighlight, restoreScrollAnchor, watchLoadMoreAnchorImages, pinScrollToBottomUntilSettled]);
    const jumpToStoredMessage = useCallback(async (messageId: string) => {
        const request = ++historyRequest.current;
        const window = await readWindow(sessionId, messageId, 25, 25);
        if (request !== historyRequest.current || !window) return false;
        const nextMessages = window.messages;
        const targetMsg = nextMessages.find(m => m.id === messageId);
        if (!targetMsg || !historyRow(targetMsg)) return false;
        historical.current = true;
        initialScrollPinCleanupRef.current?.();
        setHistoryDay(localDay(new Date(targetMsg.createdAt)));
        setHistoryError("");
        setHasNewer(window.newer);
        const batchKey = targetMsg?.role === "assistant" && targetMsg.responseBatchId && targetMsg.rawResponseText?.trim()
            ? `${targetMsg.responseRoundId || ""}\x1f${targetMsg.responseBatchId}\x1f${targetMsg.rawResponseText}`
            : "";
        const fallbackMessageId = batchKey
            ? nextMessages.find(msg => (
                msg.role === "assistant" &&
                msg.responseBatchId &&
                msg.rawResponseText?.trim() &&
                `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}` === batchKey
            ))?.id
            : undefined;

        stopLoadMoreAnchorTracking();
        loadMoreScrollRestoreRef.current = null;
        loadingMoreRef.current = false;
        initialScrollVersionRef.current += 1;
        needsInitialScrollRef.current = false;
        pendingSearchJumpRef.current = {
            messageId,
            ...(fallbackMessageId && fallbackMessageId !== messageId ? { fallbackMessageId } : {}),
        };

        replaceWindow(nextMessages, window.older);
        return true;
    }, [sessionId, replaceWindow, stopLoadMoreAnchorTracking]);

    function prepareInitialWindow() {
        historyRequest.current++;
        loadingMoreRef.current = false;
        historical.current = false;
        setHistoryDay(undefined);
        setHasNewer(false);
        setHistoryError("");
        setHighlightMessageId(null);
        pendingSearchJumpRef.current = null;
        const all = loadChatMessages(sessionId, INITIAL_LOAD + 1);
        const initial = all.length > INITIAL_LOAD ? all.slice(-INITIAL_LOAD) : all;
        hasMoreRef.current = all.length > INITIAL_LOAD;
        setHasMore(hasMoreRef.current);
        return initial;
    }

    function showInitialWindow(initial: ChatMessage[]) {
        if (historical.current) return;
        needsInitialScrollRef.current = true;
        prevMsgCountRef.current = 0;
        visibleMessagesRef.current = initial;
        setMessages(initial);
    }

    useEffect(() => () => { historyRequest.current++; }, [sessionId]);

    function leaveHistory() {
        stopLoadMoreAnchorTracking();
        loadMoreScrollRestoreRef.current = null;
        showInitialWindow(prepareInitialWindow());
    }

    return {
        historyDay, historyError, leaveHistory, newerSentinelRef, hasNewer, loadNewer,
        messages, displayMessages, hasMore, scrollRef, loadMore, loadMoreSentinelRef,
        highlightMessageId, jumpToStoredMessage, prepareInitialWindow, showInitialWindow,
        syncMessagesFromStorage, applyStoredMessageWindow, appendMessages, appendSavedMessage,
        updateMessage, updateMedia, removeMessages, retractMessages, truncateMessages,
        appendTransientMessage, updateTransientMessage, removeTransientMessage, resetTransientMessages,
    };
}
