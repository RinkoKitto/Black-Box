"use client";

import { useState } from "react";
import { translateReasoningText } from "@/lib/reasoning-translate";
import { BilingualTextBlock } from "./message-bubble";

import { Languages, Loader2, X } from "lucide-react";

export function ChatReasoningSheet({ reasoningSheetText, onClose }: {
    reasoningSheetText: string;
    onClose: () => void;
}) {
    // 思维链翻译（弹窗内点击翻译按钮生成，切换弹窗内容时重置）
    const [reasoningTranslation, setReasoningTranslation] = useState<string | null>(null);
    const [reasoningTranslating, setReasoningTranslating] = useState(false);
    const [reasoningTranslateError, setReasoningTranslateError] = useState<string | null>(null);
    // 译文显示模式：对照（中文在上）/ 仅中文 / 仅原文
    const [reasoningViewMode, setReasoningViewMode] = useState<"both" | "zh" | "orig">("both");
    const handleTranslateReasoning = async () => {
        if (!reasoningSheetText || reasoningTranslating) return;
        if (reasoningTranslation) { setReasoningTranslation(null); setReasoningViewMode("both"); return; }
        setReasoningTranslating(true);
        setReasoningTranslateError(null);
        try {
            const result = await translateReasoningText(reasoningSheetText);
            if (result.content) { setReasoningTranslation(result.content); setReasoningViewMode("both"); }
            else setReasoningTranslateError(result.error || "翻译失败，请重试");
        } catch {
            setReasoningTranslateError("翻译失败，请重试");
        } finally {
            setReasoningTranslating(false);
        }
    };

    return (
        <div
            className="modal-overlay modal-overlay-bottom"
            data-ui="modal"
            role="dialog"
            aria-modal="true"
            aria-label="思考过程"
            onClick={onClose}
        >
            <div className="modal-sheet chat-reasoning-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="chat-reasoning-sheet-handle" />
                <div className="chat-reasoning-sheet-header">
                    <button
                        type="button"
                        className="chat-reasoning-sheet-close"
                        onClick={handleTranslateReasoning}
                        aria-label={reasoningTranslation ? "隐藏译文" : "翻译思考过程"}
                        title={reasoningTranslation ? "隐藏译文" : "翻译思考过程"}
                    >
                        {reasoningTranslating
                            ? <Loader2 size={18} strokeWidth={2} className="animate-spin" />
                            : <Languages size={18} strokeWidth={2} {...(reasoningTranslation ? { color: "var(--c-icon-active)" } : {})} />}
                    </button>
                    <span className="chat-reasoning-sheet-title">思考过程</span>
                    <button
                        type="button"
                        className="chat-reasoning-sheet-close"
                        onClick={onClose}
                        aria-label="关闭"
                    >
                        <X size={18} strokeWidth={2} />
                    </button>
                </div>
                <div className="chat-reasoning-sheet-body">
                    {reasoningTranslateError && (
                        <div className="chat-reasoning-translate-error">{reasoningTranslateError}</div>
                    )}
                    {reasoningTranslation && (
                        <div className="chat-reasoning-view-switch">
                            {([["zh", "中文"], ["orig", "原文"], ["both", "对照"]] as const).map(([mode, text]) => (
                                <button
                                    key={mode}
                                    type="button"
                                    className="chat-reasoning-view-btn"
                                    {...(reasoningViewMode === mode ? { "data-active": "" } : {})}
                                    onClick={() => setReasoningViewMode(mode)}
                                >{text}</button>
                            ))}
                        </div>
                    )}
                    {reasoningTranslation && reasoningViewMode !== "orig" && (
                        <div className={reasoningViewMode === "both" ? "chat-reasoning-translation" : undefined}>
                            <BilingualTextBlock text={reasoningTranslation} mode="markdown" defaultExpanded />
                        </div>
                    )}
                    {(reasoningViewMode !== "zh" || !reasoningTranslation) && (
                        <BilingualTextBlock text={reasoningSheetText} mode="markdown" defaultExpanded />
                    )}
                </div>
            </div>
        </div>
    );
}
