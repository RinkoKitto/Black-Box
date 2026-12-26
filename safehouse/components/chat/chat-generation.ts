"use client";

import {
    ChatMessage,
    loadChatMessages,
    pushChatMessage,
    createResponseBatchId,
    createResponseRoundId,
    getLatestCharacterStateValues,
} from "@/lib/chat-storage";
import { parseAIResponse } from "@/lib/rich-message-parser";
import { autoTranslateUnbilingualReplies } from "@/lib/chat-auto-translate";
import { generateChatCompletion, flattenCompletionResult } from "@/lib/chat-engine";

import { Character } from "@/lib/character-types";

import { loadChatSettings } from "@/features/chat-settings/store";
import { generateGroupChatCompletion, parseGroupChatResponse } from "@/lib/group-chat-engine";
import { scheduleFollowUp, cancelBackgroundGeneration } from "@/lib/follow-up-service";
import type { ToolResult } from "@/lib/tool-executor";
import { parseActionTags } from "@/lib/action-parser";
import { setGenerationLock, clearGenerationLock } from "@/lib/chat-generation-lock";
import {
    GenerationRunGuard,
    createGenerationRun,
    isGenerationRunActive,
    finishGenerationRun,
    trackNativeToolCalls,
    resolveNativeToolCall,
    cancelGenerationRun,
    throwIfGenerationStopped,
    hasActiveRun,
} from "./chat-generation-run";
import { isAbortError as isAbortLikeError } from "@/lib/abort-utils";
import { createReplyWriter, type ReplyContext } from "./chat-reply-writer";

// ── Background generation tracking ──────────────────────────
export const CHAT_BG_COMPLETE = "chat-bg-complete";
type ManagedGenerationOptions = {
    history: ChatMessage[];
    errorPrefix?: string;
    onDecline?: () => void | Promise<void>;
    /** 重 roll 附带的用户指示，仅注入本轮生成（不落库） */
    regenerationHint?: string;
};

type GenerationContext = ReplyContext & {
    groupCharacters: Character[];
    theaterMode: boolean;
    isGeneratingRef: { current: boolean };
    mountedRef: { current: boolean };
    pendingReplyRequestRef: { current: boolean };
    setIsGenerating: (value: boolean) => void;
    setPendingGenerate: (value: boolean) => void;
    setActiveCall: (call: { mode: "voice" | "video"; incoming: boolean }) => void;
    showChatToast: (text: string) => void;
};

export function createChatGeneration(context: GenerationContext) {
    const {
        session, character, groupCharacters, theaterMode, customStatusActive, stripInvalidStickerParts,
        isGeneratingRef, mountedRef, pendingReplyRequestRef, setIsGenerating, setPendingGenerate,
        setActiveCall, showChatToast, timeline,
    } = context;
    const { appendMessages, appendTransientMessage, syncMessagesFromStorage, applyStoredMessageWindow } = timeline;
    const {
        processGroupParts, splitAndSaveAIMessages, buildAssistantMessageDraft, scheduleGeneratedImageReplacement,
    } = createReplyWriter(context);

    const clearStuckGeneration = () => {
        const cancelledRun = cancelGenerationRun(session.id);
        cancelBackgroundGeneration(session.id);
        if (cancelledRun?.pendingNativeToolCalls.length) {
            for (const call of cancelledRun.pendingNativeToolCalls) {
                pushChatMessage({
                    sessionId: session.id,
                    role: "tool",
                    content: "本次动作已被用户取消。",
                    mediaType: "tool_result",
                    nativeToolResult: {
                        toolCallId: call.id,
                        name: call.name,
                        content: "本次动作已被用户取消。",
                    },
                });
            }
        }
        isGeneratingRef.current = false;
        setIsGenerating(false);
        clearGenerationLock(session.id);
        setPendingGenerate(true);
        syncMessagesFromStorage();
        showChatToast("已停止本轮生成");
    };

    const stripEditableToolTags = (text: string) => text
        .replace(/\[[^\]]*?(?:获取指令|获取工具)[:：][^\]]*\]/g, "")
        .replace(/\[[^\]]*?(?:执行动作|工具调用)[:：][^\]]*?[（(][\s\S]*?[)）]\]/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

    const cleanEditableAssistantText = (text: string) => {
        const { cleanText } = parseActionTags(text);
        return stripEditableToolTags(cleanText);
    };
    const handleCallTrigger = (triggerCall?: "voice" | "video") => {
        if (!triggerCall || session.isGroup || !character) return;
        const cs = loadChatSettings(character.id);
        if (!cs.callEnabled) return;
        setActiveCall({ mode: triggerCall, incoming: true });
    };

    const persistHiddenToolResult = (content?: string, toolExecutionId?: string) => {
        if (!content) return;
        pushChatMessage({
            sessionId: session.id,
            role: "tool",
            content,
            mediaType: "tool_result",
            toolExecutionId,
        });
    };

    const persistHiddenAssistantToolCall = (content?: string, options?: {
        responseBatchId?: string;
        responseRoundId?: string;
        senderCharacterId?: string;
        senderName?: string;
    }) => {
        if (!content) return;
        pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content,
            mediaType: "tool_call",
            responseBatchId: options?.responseBatchId,
            responseRoundId: options?.responseRoundId,
            senderCharacterId: options?.senderCharacterId,
            senderName: options?.senderName,
        });
    };

    const persistToolNotice = (content?: string) => {
        if (!content) return;
        const msg = pushChatMessage({
            sessionId: session.id,
            role: "system",
            content,
            mediaType: "tool_notice",
        });
        appendMessages(msg);
    };

    const handleToolExecution = (results: ToolResult[], guard?: GenerationRunGuard, toolExecutionId?: string) => {
        throwIfGenerationStopped(guard);
        const pending = results.find(result => result.pendingApproval && result.pendingRequest);
        if (pending?.pendingRequest) {
            throwIfGenerationStopped(guard);
            appendTransientMessage("system", pending.pendingRequest.content, "memory_write_request", {
                memoryContent: pending.pendingRequest.content,
                memoryReason: pending.pendingRequest.reason,
                memoryImportance: pending.pendingRequest.importance,
                memoryRequestStatus: "pending",
            });
        }
        for (const result of results) {
            for (const att of result.mediaAttachments || []) {
                throwIfGenerationStopped(guard);
                const msg = pushChatMessage({
                    sessionId: session.id,
                    role: "assistant",
                    content: att.title || "",
                    mediaType: "media_file",
                    mediaUrl: att.url,
                    mediaData: { fileType: att.type, fileName: att.title },
                    toolExecutionId,
                    ...(session.isGroup ? {
                        senderCharacterId: result.actorCharacterId,
                        senderName: result.actorName,
                    } : {}),
                });
                appendMessages(msg);
            }
        }
    };

    function beginGeneration(consumePending: boolean) {
        if (isGeneratingRef.current) {
            if (hasActiveRun(session.id)) return;
            // 上一轮被外部取消/顶替后收尾提前返回过，标记已是陈旧状态：复位后继续本次请求
            isGeneratingRef.current = false;
            setIsGenerating(false);
            clearGenerationLock(session.id);
        }

        const generationRun = createGenerationRun(session.id);
        const generationRunId = generationRun.runId;
        const isCurrentGeneration = () => isGenerationRunActive(session.id, generationRunId);
        const generationGuard: GenerationRunGuard = { signal: generationRun.controller.signal, isActive: isCurrentGeneration };
        const genStartMs = Date.now();
        isGeneratingRef.current = true;
        setIsGenerating(true);
        if (consumePending) setPendingGenerate(false);
        setGenerationLock(session.id);
        return { generationRun, generationRunId, isCurrentGeneration, generationGuard, genStartMs };
    }

    function endGeneration(runId: string) {
        const completed = finishGenerationRun(session.id, runId);
        // A superseded reply must never unlock its successor.
        if (!completed && hasActiveRun(session.id)) return false;
        isGeneratingRef.current = false;
        setIsGenerating(false);
        clearGenerationLock(session.id);
        if (completed && !mountedRef.current) {
            window.dispatchEvent(new CustomEvent(CHAT_BG_COMPLETE, { detail: { sessionId: session.id } }));
        }
        return completed;
    }

    const runManagedGeneration = async ({
        history,
        errorPrefix = "发送失败",
        onDecline,
        regenerationHint,
    }: ManagedGenerationOptions) => {
        const run = beginGeneration(false);
        if (!run) return;
        const { generationRun, generationRunId, isCurrentGeneration, generationGuard, genStartMs } = run;
        let shouldRunDeclineReply = false;
        try {
            if (session.isGroup) {
                let roundReasoning: string | undefined;
                const results = await generateGroupChatCompletion(
                    session,
                    history,
                    { onReasoning: (t) => { roundReasoning = t; } },
                    {
                        signal: generationRun.controller.signal,
                        appTags: theaterMode ? ["group_chat"] : undefined,
                        regenerationHint,
                    },
                );
                if (!isCurrentGeneration()) return;
                if (results.length === 0) {
                    showChatToast("群聊回复没有标出是谁说的，这条没有记到任何人身上");
                }
                await processGroupParts(results, generationGuard, roundReasoning);
            } else {
                let capturedReasoning: string | undefined;
                const cr = await generateChatCompletion(
                    session,
                    history,
                    {
                        appTags: theaterMode ? ["chat"] : ["chat", "text"],
                        signal: generationRun.controller.signal,
                        regenerationHint,
                    },
                    { onReasoning: (t) => { capturedReasoning = t; } },
                );
                if (!isCurrentGeneration()) return;
                const result = await splitAndSaveAIMessages(flattenCompletionResult(cr), { ...generationGuard, reasoningText: capturedReasoning });
                if (!isCurrentGeneration()) return;
                scheduleFollowUp(session.id, 0, result.stateValues);
                handleCallTrigger(result.triggerCall);
                shouldRunDeclineReply = Boolean(result.hasDecline);
            }
        } catch (error: any) {
            if (!isCurrentGeneration() || isAbortLikeError(error)) return;
            const errorMsg = pushChatMessage({
                sessionId: session.id,
                role: "system",
                content: `⚠️ ${errorPrefix}: ${error?.message || String(error)}`,
            });
            appendMessages(errorMsg);
        } finally {
            endGeneration(generationRunId);
            // 双语兜底:本轮落库的气泡里没出 原文|译文 格式的自动补译(排队异步,不阻塞)
            autoTranslateUnbilingualReplies(session.id, genStartMs);
        }

        if (shouldRunDeclineReply && onDecline) await onDecline();
    };

    // Helper: trigger one AI reply based on current chat history (for events like call connect/hangup, decline)
    const triggerReply = async () => {
        const latestMessages = loadChatMessages(session.id);
        applyStoredMessageWindow(latestMessages);
        await runManagedGeneration({ history: latestMessages });
    };

    const triggerAIResponse = async () => {
        const run = beginGeneration(true);
        if (!run) return;
        const { generationRun, generationRunId, isCurrentGeneration, generationGuard, genStartMs } = run;
        let shouldRunDeclineReply = false;
        try {
            const latestMessages = loadChatMessages(session.id);
            if (session.isGroup) {
                const streamedImageReplacementTasks: Promise<unknown>[] = [];
                // 每轮 LLM 调用的思维链：中间轮挂到该轮首条气泡，最终轮传给 processGroupParts
                let pendingGroupReasoning: string | undefined;
                const results = await generateGroupChatCompletion(session, latestMessages, {
                    onReasoning: (t) => { pendingGroupReasoning = t; },
                    onTextPart: async (text, senderInfo, options) => {
                        if (!isCurrentGeneration()) return;
                        if (!text.trim() || !senderInfo) return;
                        const cleanedEditableText = cleanEditableAssistantText(text);
                        if (!cleanedEditableText) return;
                        const roundReasoning = pendingGroupReasoning;
                        pendingGroupReasoning = undefined;
                        const responseBatchId = options?.responseBatchId || createResponseBatchId();
                        const rawResponseText = options?.rawResponseText ?? text;
                        const responseRoundId = senderInfo.responseRoundId || createResponseRoundId();
                        const editableResponseText = senderInfo.editableResponseText || `[${senderInfo.characterName}]: ${cleanedEditableText}`;
                        const previousState = getLatestCharacterStateValues(senderInfo.characterId);
                        const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(text, previousState);
                        const parts = stripInvalidStickerParts(rawParts, senderInfo.characterId);
                        let attachedState = false;
                        let savedAnyPart = false;
                        for (const part of parts) {
                            throwIfGenerationStopped(generationGuard);
                            if (!part.content.trim() && !part.mediaType) continue;
                            const draft = buildAssistantMessageDraft(part, {
                                sessionId: session.id,
                                role: "assistant",
                                content: part.content,
                                mediaType: part.mediaType,
                                mediaData: part.mediaData,
                                responseBatchId,
                                rawResponseText,
                                responseRoundId,
                                editableResponseText,
                                statusPanel: !attachedState && statusPanel ? statusPanel : undefined,
                                statusRegionMode: customStatusActive && !attachedState && statusPanel ? "custom" as const : undefined,
                                innerMonologue: !attachedState && innerMonologue ? innerMonologue : undefined,
                                reasoningText: !attachedState ? roundReasoning : undefined,
                                stateValues: !attachedState && stateValues.length > 0 ? stateValues : undefined,
                                freshStateValues: !attachedState ? freshStateValues : undefined,
                                senderCharacterId: senderInfo.characterId,
                                senderName: senderInfo.characterName,
                            }, generationGuard);
                            throwIfGenerationStopped(generationGuard);
                            const msg = pushChatMessage(draft);
                            streamedImageReplacementTasks.push(scheduleGeneratedImageReplacement(msg, senderInfo.characterId, generationGuard));
                            attachedState = true;
                            savedAnyPart = true;
                            appendMessages(msg);
                        }
                        if (!savedAnyPart && (statusPanel || innerMonologue || roundReasoning)) {
                            throwIfGenerationStopped(generationGuard);
                            const msg = pushChatMessage({
                                sessionId: session.id,
                                role: "assistant",
                                content: "",
                                mediaType: undefined,
                                responseBatchId,
                                rawResponseText,
                                responseRoundId,
                                editableResponseText,
                                statusPanel,
                                statusRegionMode: customStatusActive && statusPanel ? "custom" as const : undefined,
                                innerMonologue,
                                reasoningText: roundReasoning,
                                stateValues: stateValues.length > 0 ? stateValues : undefined,
                                freshStateValues,
                                senderCharacterId: senderInfo.characterId,
                                senderName: senderInfo.characterName,
                            });
                            appendMessages(msg);
                        }
                    },
                    onToolNotice: (notice) => {
                        if (!isCurrentGeneration()) return;
                        persistToolNotice(notice);
                    },
                    onToolResult: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        pushChatMessage({
                            sessionId: session.id,
                            role: "tool",
                            content,
                            mediaType: "tool_result",
                            toolExecutionId: options?.toolExecutionId,
                        });
                    },
                    onToolAssistantTurn: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        persistHiddenAssistantToolCall(content, options);
                    },
                    onToolExecution: (results, _historyContent, options) => {
                        if (!isCurrentGeneration()) return;
                        handleToolExecution(results, generationGuard, options?.toolExecutionId);
                    },
                    onNativeToolAssistantTurn: async ({ content, rawContent, reasoning, openRouterReasoningDetails, toolCalls }) => {
                        if (!isCurrentGeneration()) return;
                        const nameToId = new Map(groupCharacters.map(item => [item.name, item.id]));
                        const visibleResults = parseGroupChatResponse(content, nameToId)
                            .filter(item => item.responseText.trim());
                        if (visibleResults.length > 0) {
                            await processGroupParts(visibleResults, generationGuard, reasoning);
                        }

                        throwIfGenerationStopped(generationGuard);
                        const firstActorName = typeof toolCalls[0]?.args?.actorName === "string"
                            ? toolCalls[0].args.actorName.trim()
                            : "";
                        const firstActor = groupCharacters.find(item => item.name === firstActorName);
                        pushChatMessage({
                            sessionId: session.id,
                            role: "assistant",
                            content: "",
                            rawResponseText: rawContent,
                            nativeToolCalls: toolCalls,
                            nativeToolReasoning: reasoning,
                            nativeToolOpenRouterReasoningDetails: openRouterReasoningDetails,
                            senderCharacterId: firstActor?.id,
                            senderName: firstActorName || firstActor?.name,
                        });
                        trackNativeToolCalls(session.id, generationRunId, toolCalls.map(call => ({ id: call.id, name: call.name })));
                    },
                    onNativeToolResult: ({ toolCallId, name, content, toolExecutionId }) => {
                        if (!isCurrentGeneration()) return;
                        pushChatMessage({
                            sessionId: session.id,
                            role: "tool",
                            content,
                            mediaType: "tool_result",
                            toolExecutionId,
                            nativeToolResult: { toolCallId, name, content },
                        });
                        resolveNativeToolCall(session.id, generationRunId, toolCallId);
                    },
                }, {
                    signal: generationRun.controller.signal,
                    appTags: theaterMode ? ["group_chat"] : undefined,
                });
                if (!isCurrentGeneration()) return;
                if (results.length === 0) {
                    showChatToast("群聊回复没有标出是谁说的，这条没有记到任何人身上");
                }
                if (streamedImageReplacementTasks.length > 0) {
                    await Promise.allSettled(streamedImageReplacementTasks);
                    throwIfGenerationStopped(generationGuard);
                }
                await processGroupParts(results, generationGuard, pendingGroupReasoning);
            } else {
                let lastSendResult: Awaited<ReturnType<typeof splitAndSaveAIMessages>> | undefined;
                // 每轮 LLM 调用的思维链，onReasoning 先于该轮 onTextPart 触发
                let pendingReasoning: string | undefined;

                await generateChatCompletion(session, latestMessages, {
                    appTags: theaterMode ? ["chat"] : ["chat", "text"],
                    signal: generationRun.controller.signal,
                }, {
                    onReasoning: (t) => { pendingReasoning = t; },
                    onTextPart: async (text, _senderInfo, options) => {
                        if (!isCurrentGeneration()) return;
                        if (text.trim()) {
                            const reasoningText = pendingReasoning;
                            pendingReasoning = undefined;
                            lastSendResult = await splitAndSaveAIMessages(text, { ...options, ...generationGuard, reasoningText });
                        }
                    },
                    onToolNotice: (notice) => {
                        if (!isCurrentGeneration()) return;
                        persistToolNotice(notice);
                    },
                    onToolResult: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        // Persist to history for future LLM context, hidden from UI
                        persistHiddenToolResult(content, options?.toolExecutionId);
                    },
                    onToolAssistantTurn: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        persistHiddenAssistantToolCall(content, options);
                    },
                    onNativeToolAssistantTurn: async ({ content, rawContent, reasoning, openRouterReasoningDetails, toolCalls }) => {
                        if (!isCurrentGeneration()) return;
                        // Publish the visible turn (text + stickers / images / red packets /
                        // etc.) through the same splitter as normal replies, so rich media
                        // isn't dropped and blank-line-separated text becomes separate
                        // bubbles. The native tool-call metadata then rides on a separate
                        // empty carrier message — mirroring the group-chat path above.
                        if (content.trim()) {
                            await splitAndSaveAIMessages(content, { ...generationGuard, reasoningText: reasoning });
                        }
                        if (!isCurrentGeneration()) return;
                        const carrier = pushChatMessage({
                            sessionId: session.id,
                            role: "assistant",
                            content: "",
                            rawResponseText: rawContent,
                            nativeToolCalls: toolCalls,
                            nativeToolReasoning: reasoning,
                            nativeToolOpenRouterReasoningDetails: openRouterReasoningDetails,
                        });
                        appendMessages(carrier);
                        trackNativeToolCalls(session.id, generationRunId, toolCalls.map(call => ({ id: call.id, name: call.name })));
                    },
                    onNativeToolResult: ({ toolCallId, name, content, toolExecutionId }) => {
                        if (!isCurrentGeneration()) return;
                        const msg = pushChatMessage({
                            sessionId: session.id,
                            role: "tool",
                            content,
                            mediaType: "tool_result",
                            toolExecutionId,
                            nativeToolResult: { toolCallId, name, content },
                        });
                        appendMessages(msg);
                        resolveNativeToolCall(session.id, generationRunId, toolCallId);
                    },
                    onToolExecution: (results, _historyContent, options) => {
                        if (!isCurrentGeneration()) return;
                        handleToolExecution(results, generationGuard, options?.toolExecutionId);
                    },
                });
                if (!isCurrentGeneration()) return;

                if (lastSendResult) {
                    scheduleFollowUp(session.id, 0, lastSendResult.stateValues);
                    shouldRunDeclineReply = Boolean(lastSendResult.hasDecline);
                }
            }
        } catch (error: any) {
            if (!isCurrentGeneration() || isAbortLikeError(error)) return;
            const errorMsg = pushChatMessage({
                sessionId: session.id,
                role: "system",
                content: `⚠️ 发送失败: ${error?.message || String(error)}`
            });
            appendMessages(errorMsg);
        } finally {
            if (endGeneration(generationRunId)) {
                // 生成期间被丢弃的回复请求（拉黑/解除拉黑等系统事件）优先补跑一轮，
                // 保证角色不会对生成期间发生的事件浑然不知；这类请求不满足下面
                // 「最后一条是用户消息」的 pendingGenerate 兜底条件，必须单独处理
                if (pendingReplyRequestRef.current) {
                    pendingReplyRequestRef.current = false;
                    void triggerAIResponse();
                } else {
                    // If user sent more messages while AI was generating, show the generate button again
                    const latestMsgs = loadChatMessages(session.id);
                    const last = latestMsgs[latestMsgs.length - 1];
                    if (last && last.role === "user") {
                        setPendingGenerate(true);
                    }
                }
            }
            // 双语兜底:本轮落库的气泡里没出 原文|译文 格式的自动补译(排队异步,不阻塞)
            autoTranslateUnbilingualReplies(session.id, genStartMs);
        }
        if (shouldRunDeclineReply) await triggerReply();
    };

    return {
        clearStuckGeneration, runManagedGeneration, triggerReply, triggerAIResponse, handleToolExecution,
        persistHiddenToolResult, persistToolNotice,
    };
}
