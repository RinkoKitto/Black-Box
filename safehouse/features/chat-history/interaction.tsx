import { useEffect, useState } from "react";
import { Flame, Heart, MessageCircleHeart, Sailboat, Ship } from "lucide-react";
import { loadChatSettings } from "@/features/chat-settings/store";
import { onAppEvent } from "@/lib/core/event-bus";
import { DEFAULT_SHIP_THRESHOLD, hasShip, interaction } from "./model";
import { useHistoryDays, type JumpToHistory } from "./use-history";

export type RelationshipBadge = {
    id: string; type: string; icon: string; name: string; order: number; onClick?: () => void;
};
type Provider = (sessionId: string, characterId: string) => RelationshipBadge[];
const providers = new Set<Provider>();
export function registerRelationshipBadges(provider: Provider) {
    providers.add(provider);
    return () => { providers.delete(provider); };
}

export function StreakCount({sessionId}: {sessionId: string}) {
    const {days, today, loading, error} = useHistoryDays(sessionId);
    return <>{error ? "暂不可用" : loading ? "…" : interaction(days, today).streak + " 天"}</>;
}

type BadgeKey = "spark" | "big_spark" | "hot_chat" | "boat" | "ship" | "bond_space";

const BADGE_BG: Record<BadgeKey, { bg: string; color: string }> = {
    spark: { bg: "rgba(249, 115, 22, 0.14)", color: "#ea580c" },
    big_spark: { bg: "rgba(239, 68, 68, 0.14)", color: "#dc2626" },
    hot_chat: { bg: "rgba(236, 72, 153, 0.14)", color: "#db2777" },
    boat: { bg: "rgba(14, 165, 233, 0.14)", color: "#0284c7" },
    ship: { bg: "rgba(59, 147, 247, 0.15)", color: "#2563eb" },
    bond_space: { bg: "rgba(244, 114, 182, 0.15)", color: "#e11d48" },
};

function BadgeGlyph({ id, customIcon, size = 13 }: { id: BadgeKey; customIcon?: string; size?: number }) {
    if (customIcon) {
        return <img src={customIcon} alt="" style={{ width: size, height: size }} className="rounded-full object-cover shrink-0" />;
    }
    switch (id) {
        case "spark":
            return <Flame size={size} className="text-orange-500 shrink-0" fill="currentColor" />;
        case "big_spark":
            return <Flame size={size} className="text-red-500 shrink-0" fill="currentColor" />;
        case "hot_chat":
            return <MessageCircleHeart size={size} className="text-pink-500 shrink-0" />;
        case "boat":
            return <Sailboat size={size} className="text-sky-500 shrink-0" />;
        case "ship":
            return <Ship size={size} className="text-blue-500 shrink-0" />;
        case "bond_space":
            return <Heart size={size} className="text-rose-400 shrink-0" fill="currentColor" />;
    }
}

type BadgeProps = { sessionId: string; characterId: string; onJump?: JumpToHistory };
export function InteractionBadge({sessionId, characterId}: BadgeProps) {
    const [settings, setSettings] = useState(() => loadChatSettings(characterId));
    useEffect(() => {
        const read = () => setSettings(loadChatSettings(characterId));
        read();
        return onAppEvent("chat-settings-updated", detail => { if (detail.characterId === characterId) read(); });
    }, [characterId]);
    const {days, today, loading, error} = useHistoryDays(sessionId, "", settings.streakEnabled);
    if (!settings.streakEnabled) return null;

    const { streak, today: day } = interaction(days, today);
    const threshold = DEFAULT_SHIP_THRESHOLD;
    const bothSpokeToday = Boolean(day && day.user > 0 && day.assistant > 0);
    const total = (day?.user ?? 0) + (day?.assistant ?? 0);
    const ship = hasShip(day, threshold);
    const hotChat = bothSpokeToday && total >= 30;
    const cfg = settings.interactionBadges;

    const visibleItems: Array<{ key: BadgeKey; label: string; active: boolean; suffix?: string }> = [
        { key: "spark", label: "火花", active: streak >= 1 || loading, suffix: error ? "?" : loading && !days.length ? "…" : String(streak) },
        { key: "big_spark", label: "大火花", active: streak >= 30, suffix: String(streak) },
        { key: "hot_chat", label: "聊得火热", active: hotChat },
        { key: "boat", label: "友谊的小船", active: streak >= 7 },
        { key: "ship", label: "友谊的巨轮", active: ship },
        { key: "bond_space", label: "羁绊空间", active: true },
    ];

    const headerBadges = visibleItems.filter((item) => cfg[item.key]?.enabled && item.active);
    const extraBadges = Array.from(providers).flatMap(p => p(sessionId, characterId)).sort((a,b) => a.order-b.order);
    if (headerBadges.length === 0 && extraBadges.length === 0) return null;

    return (
        <span className="im-header-badges inline-flex items-center gap-1 whitespace-nowrap shrink-0">
            {headerBadges.map((item) => {
                const tone = BADGE_BG[item.key];
                const hasText = Boolean(item.suffix);
                return (
                    <span
                        key={item.key}
                        title={item.label}
                        style={{ backgroundColor: tone.bg, color: tone.color }}
                        className={`im-badge-chip inline-flex items-center justify-center rounded-full leading-none font-semibold ${
                            hasText ? "h-[20px] px-1.5 gap-0.5 text-[11px]" : "w-[21px] h-[21px]"
                        }`}
                    >
                        <BadgeGlyph id={item.key} customIcon={cfg[item.key]?.customIcon} size={12.5} />
                        {item.suffix && <span>{item.suffix}</span>}
                    </span>
                );
            })}
            {extraBadges.length > 0 && <span className="hidden min-[370px]:inline text-[11px]">{extraBadges[0].icon}</span>}
        </span>
    );
}

export function HistoryHeader({sessionId, characterId, day, error, onBack, onLatest}: {
    sessionId: string; characterId: string; day: string; error: string; onBack?: () => void; onLatest: () => void;
}) {
    const { days } = useHistoryDays(sessionId, day.slice(0,7));
    const record = days.find(d => d.day === day);
    const ship = hasShip(record, DEFAULT_SHIP_THRESHOLD);
    return <header className="bg-white text-slate-900 text-xs text-center z-40 shrink-0 px-3 pb-2"
        style={{paddingTop:"max(14px, env(safe-area-inset-top))"}}>
        <div className="flex items-center justify-between text-blue-700">
            <button type="button" className="py-3" onClick={onBack ?? onLatest}>{onBack ? "返回搜索" : "返回聊天"}</button>
            <strong className="text-slate-900">{day}</strong>
            <button type="button" className="py-3" onClick={onLatest}>回到最新</button>
        </div>
        {error || (record && ("共 " + (record.user + record.assistant) + " 条 · 我 " + record.user + " · 对方 " + record.assistant + (ship ? " · 🚢 已达标" : " · 巨轮未达标")))}
    </header>;
}
