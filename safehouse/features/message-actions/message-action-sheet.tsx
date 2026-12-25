"use client";

// features/message-actions/message-action-sheet.tsx — 三段式毛玻璃长按面板（可滑动贴表情栏 + 长按改 emoji + 严格 7 项竖排菜单）

import { useRef, useState } from "react";
import {
    CheckSquare,
    Copy,
    Eye,
    EyeOff,
    Forward,
    Pencil,
    RotateCcw,
    Star,
    Trash2,
} from "lucide-react";
import {
    loadReactionPalette,
    resetReactionPalette,
    updateReactionPaletteSlot,
} from "./store";

export type MessageActionSheetProps = {
    previewText: string;
    activeReactions: string[];
    isFavorited: boolean;
    isHiddenFromAI: boolean;
    onClose: () => void;
    onToggleReaction: (emoji: string) => void;
    onCopy: () => void;
    onForward: () => void;
    onToggleFavorite: () => void;
    onEdit: () => void;
    onMultiSelect: () => void;
    onToggleHidden: () => void;
    onDelete: () => void;
};

export function MessageActionSheet({
    previewText,
    activeReactions,
    isFavorited,
    isHiddenFromAI,
    onClose,
    onToggleReaction,
    onCopy,
    onForward,
    onToggleFavorite,
    onEdit,
    onMultiSelect,
    onToggleHidden,
    onDelete,
}: MessageActionSheetProps) {
    const [palette, setPalette] = useState<string[]>(() => loadReactionPalette());
    const [editingSlot, setEditingSlot] = useState<{ index: number; value: string } | null>(null);
    const longPressTimerRef = useRef<number | null>(null);
    const didLongPressRef = useRef(false);

    const clearLongPress = () => {
        if (longPressTimerRef.current !== null) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    };

    const handleEmojiPointerDown = (index: number, emoji: string) => {
        didLongPressRef.current = false;
        clearLongPress();
        longPressTimerRef.current = window.setTimeout(() => {
            didLongPressRef.current = true;
            setEditingSlot({ index, value: emoji });
        }, 480);
    };

    const handleEmojiClick = (emoji: string) => {
        if (didLongPressRef.current) {
            didLongPressRef.current = false;
            return;
        }
        onToggleReaction(emoji);
        onClose();
    };

    const handleSaveCustomEmoji = () => {
        if (!editingSlot) return;
        const trimmed = editingSlot.value.trim();
        if (trimmed) {
            setPalette(updateReactionPaletteSlot(editingSlot.index, trimmed));
        }
        setEditingSlot(null);
    };

    return (
        <div
            className="fixed inset-0 z-[115] flex flex-col items-center justify-center px-5 bg-slate-900/28 backdrop-blur-md"
            onClick={onClose}
        >
            <div
                className="w-full max-w-[320px] flex flex-col items-center gap-3"
                onClick={(e) => e.stopPropagation()}
            >
                {/* 1. 顶部可左右滑动贴表情白胶囊（长按可自定义修改表情） */}
                <div className="w-full rounded-full bg-white/95 shadow-[0_8px_28px_rgba(15,23,42,0.14)] border border-white px-2.5 py-2">
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                        {palette.map((emoji, idx) => {
                            const selected = activeReactions.includes(emoji);
                            return (
                                <button
                                    key={`${idx}-${emoji}`}
                                    type="button"
                                    onPointerDown={() => handleEmojiPointerDown(idx, emoji)}
                                    onPointerUp={clearLongPress}
                                    onPointerLeave={clearLongPress}
                                    onPointerCancel={clearLongPress}
                                    onContextMenu={(e) => {
                                        e.preventDefault();
                                        clearLongPress();
                                        setEditingSlot({ index: idx, value: emoji });
                                    }}
                                    onClick={() => handleEmojiClick(emoji)}
                                    title="轻点贴表情 · 长按可修改"
                                    className={`w-10 h-10 rounded-full flex items-center justify-center text-[22px] shrink-0 transition-transform active:scale-90 ${
                                        selected ? "bg-sky-100 ring-2 ring-sky-400/70" : "hover:bg-slate-100"
                                    }`}
                                >
                                    {emoji}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* 长按自定义表情迷你输入框 */}
                {editingSlot && (
                    <div className="w-full rounded-2xl bg-white shadow-xl border border-slate-100 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="text-[12px] font-medium text-slate-600">修改第 {editingSlot.index + 1} 个贴表情</span>
                            <button
                                type="button"
                                onClick={() => {
                                    setPalette(resetReactionPalette());
                                    setEditingSlot(null);
                                }}
                                className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-600"
                            >
                                <RotateCcw className="w-3 h-3" /> 恢复默认
                            </button>
                        </div>
                        <div className="flex items-center gap-2">
                            <input
                                type="text"
                                autoFocus
                                value={editingSlot.value}
                                onChange={(e) => setEditingSlot({ ...editingSlot, value: e.target.value })}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") handleSaveCustomEmoji();
                                    if (e.key === "Escape") setEditingSlot(null);
                                }}
                                placeholder="输入任意 emoji"
                                className="flex-1 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-[16px] outline-none"
                            />
                            <button
                                type="button"
                                onClick={handleSaveCustomEmoji}
                                className="px-3.5 py-1.5 rounded-xl bg-slate-900 text-white text-[12px] font-medium"
                            >
                                保存
                            </button>
                        </div>
                    </div>
                )}

                {/* 2. 中间消息预览气泡 */}
                {previewText.trim() && (
                    <div className="w-full rounded-2xl bg-white/95 shadow-[0_6px_22px_rgba(15,23,42,0.1)] px-4 py-3 text-[13.5px] text-slate-800 leading-relaxed line-clamp-3 break-words">
                        {previewText}
                    </div>
                )}

                {/* 3. 下方圆角白卡竖排 7 项菜单（严格按顺序） */}
                <div className="w-full rounded-[22px] bg-white/96 shadow-[0_12px_36px_rgba(15,23,42,0.16)] overflow-hidden py-1.5">
                    <button type="button" onClick={() => { onCopy(); onClose(); }} className="im-sheet-row">
                        <Copy className="w-[18px] h-[18px] text-slate-700" />
                        <span>复制</span>
                    </button>
                    <button type="button" onClick={() => { onForward(); onClose(); }} className="im-sheet-row">
                        <Forward className="w-[18px] h-[18px] text-slate-700" />
                        <span>转发</span>
                    </button>
                    <button type="button" onClick={() => { onToggleFavorite(); onClose(); }} className="im-sheet-row">
                        <Star className={`w-[18px] h-[18px] ${isFavorited ? "text-amber-500 fill-amber-400" : "text-slate-700"}`} />
                        <span>{isFavorited ? "取消收藏" : "收藏"}</span>
                    </button>
                    <button type="button" onClick={() => { onEdit(); onClose(); }} className="im-sheet-row">
                        <Pencil className="w-[18px] h-[18px] text-slate-700" />
                        <span>编辑</span>
                    </button>
                    <button type="button" onClick={() => { onMultiSelect(); onClose(); }} className="im-sheet-row">
                        <CheckSquare className="w-[18px] h-[18px] text-slate-700" />
                        <span>多选</span>
                    </button>
                    <button type="button" onClick={() => { onToggleHidden(); onClose(); }} className="im-sheet-row">
                        {isHiddenFromAI ? <Eye className="w-[18px] h-[18px] text-slate-700" /> : <EyeOff className="w-[18px] h-[18px] text-slate-700" />}
                        <span>{isHiddenFromAI ? "取消隐藏（恢复 AI 可见）" : "隐藏（不入 AI 上下文）"}</span>
                    </button>
                    <div className="my-1 mx-4 border-t border-slate-100" />
                    <button type="button" onClick={() => { onDelete(); onClose(); }} className="im-sheet-row text-rose-500">
                        <Trash2 className="w-[18px] h-[18px] text-rose-500" />
                        <span>删除</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
