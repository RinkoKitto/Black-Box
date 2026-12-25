"use client";

// features/message-actions/favorites-tab.tsx — 消息 App 底栏「收藏」页

import { useState } from "react";
import { Star, Trash2 } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { loadFavorites, removeFavoriteById, type FavoriteMessageRecord } from "./store";

type FavoritesTabProps = {
    onCloseApp?: () => void;
};

export function FavoritesTab({ onCloseApp }: FavoritesTabProps) {
    const [items, setItems] = useState<FavoriteMessageRecord[]>(() => loadFavorites());
    const [filter, setFilter] = useState<"all" | "user" | "ai">("all");

    const visible = items.filter((it) => (filter === "all" ? true : it.savedBy === filter));

    const handleRemove = (id: string) => {
        setItems(removeFavoriteById(id));
    };

    return (
        <PageShell title="收藏" onBack={onCloseApp}>
            <div className="px-4 pt-2 pb-24 space-y-3">
                <div className="flex items-center gap-1.5">
                    {([
                        { id: "all", label: `全部 (${items.length})` },
                        { id: "user", label: "我收藏的" },
                        { id: "ai", label: "TA 收藏的" },
                    ] as const).map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setFilter(tab.id)}
                            className={`px-3 py-1.5 rounded-full text-[12px] font-medium transition-colors ${
                                filter === tab.id
                                    ? "bg-slate-900 text-white"
                                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                            }`}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                {visible.length === 0 ? (
                    <div className="py-16 flex flex-col items-center justify-center text-slate-400 gap-2">
                        <Star className="w-8 h-8 opacity-35" />
                        <p className="text-[13px]">还没有收藏的消息</p>
                        <p className="text-[11.5px] opacity-75">长按聊天里的任意消息即可收藏</p>
                    </div>
                ) : (
                    <div className="space-y-2.5">
                        {visible.map((item) => {
                            const dateStr = new Date(item.createdAt).toLocaleString("zh-CN", {
                                month: "numeric",
                                day: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                            });
                            return (
                                <div
                                    key={item.id}
                                    className="rounded-2xl bg-white/95 border border-slate-200/75 shadow-[0_2px_10px_rgba(15,23,42,0.03)] px-4 py-3 space-y-2"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                            <span className="text-[12px] font-semibold text-slate-800 truncate">
                                                {item.senderRole === "user" ? "我" : item.characterName}
                                            </span>
                                            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-50 text-amber-700 border border-amber-200/70 shrink-0">
                                                {item.savedBy === "ai" ? `${item.characterName}收藏` : "我收藏"}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <span className="text-[10.5px] text-slate-400">{dateStr}</span>
                                            <button
                                                type="button"
                                                onClick={() => handleRemove(item.id)}
                                                className="text-slate-300 hover:text-rose-500"
                                                aria-label="取消收藏"
                                            >
                                                <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    </div>
                                    <p className="text-[13.5px] text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                                        {item.content}
                                    </p>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </PageShell>
    );
}
