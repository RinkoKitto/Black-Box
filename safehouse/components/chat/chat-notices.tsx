"use client";

import { useState } from "react";
import { ChatMessage } from "@/lib/chat-storage";

/** 重 roll 提示词弹窗：留空 = 原样重新生成；填了 = 指示作为本轮临时 system 指令注入。 */
export function RetryHintDialog({ onConfirm, onCancel }: { onConfirm: (hint: string) => void; onCancel: () => void }) {
    const [text, setText] = useState("");
    const submit = () => onConfirm(text.trim());
    return (
        <div className="modal-overlay" onClick={onCancel}>
            <div onClick={e => e.stopPropagation()} className="modal-dialog">
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">重新生成</div>
                <label className="w-full flex flex-col gap-2">
                    <span className="menu-label">告诉 AI 这次想怎么改（可留空）</span>
                    <textarea
                        value={text}
                        onChange={e => setText(e.target.value)}
                        onKeyDown={e => {
                            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                                e.preventDefault();
                                submit();
                            }
                        }}
                        autoFocus
                        aria-label="重试提示词"
                        placeholder="例如：语气再温柔一点 / 换个话题 / 让莲二先开口…"
                        className="ui-input w-full min-h-[120px]"
                        rows={4}
                        style={{ resize: "vertical" }}
                    />
                </label>
                <div className="flex gap-3 w-full">
                    <button onClick={onCancel} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                    <button onClick={submit} className="ui-btn ui-btn-primary flex-1">重新生成</button>
                </div>
            </div>
        </div>
    );
}
export function MemoryWriteRequestCard({
    msg,
    onApprove,
    onIgnore,
}: {
    msg: ChatMessage;
    onApprove: (msg: ChatMessage) => void | Promise<void>;
    onIgnore: (msg: ChatMessage) => void;
}) {
    const status = msg.mediaData?.memoryRequestStatus || "pending";
    const content = msg.mediaData?.memoryContent || msg.content;
    const reason = msg.mediaData?.memoryReason;
    const importance = msg.mediaData?.memoryImportance;
    const statusText = status === "approved" ? "已写入长期记忆" : status === "ignored" ? "已忽略本次写入" : "等待你确认";

    return (
        <div className="w-[280px] rounded-2xl border border-[var(--c-border)] bg-[var(--c-card)]/95 backdrop-blur px-4 py-3 flex flex-col gap-3 ui-bubble-shadow">
            <div className="flex items-center justify-between gap-3">
                <span className="menu-label">对方想记住这件事</span>
                <span className="menu-desc !mt-0 shrink-0">{statusText}</span>
            </div>
            <div className="rounded-xl bg-[var(--c-input)]/70 px-3 py-2">
                <p className="menu-desc !mt-0 leading-6 whitespace-pre-wrap">{content}</p>
            </div>
            {(reason || typeof importance === "number") && (
                <div className="flex flex-col gap-1">
                    {reason && <span className="menu-desc !mt-0">原因：{reason}</span>}
                    {typeof importance === "number" && <span className="menu-desc !mt-0">重要性：{importance.toFixed(2)}</span>}
                </div>
            )}
            {status === "pending" ? (
                <div className="flex gap-2">
                    <button onClick={() => void onApprove(msg)} className="ui-btn ui-btn-primary flex-1">确认写入</button>
                    <button onClick={() => onIgnore(msg)} className="ui-btn ui-btn-outline flex-1">忽略</button>
                </div>
            ) : null}
        </div>
    );
}

export function SystemInstructionCard({ content }: { content: string }) {
    return (
        <div className="safehouse-chat-notice inline-flex items-center justify-center px-3 py-1 rounded-full bg-slate-200/65 text-slate-500 text-[11.5px] leading-none whitespace-nowrap max-w-[92%] truncate">
            {content}
        </div>
    );
}
