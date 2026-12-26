import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { loadChatSettings } from "@/features/chat-settings/store";
import { onAppEvent } from "@/lib/core/event-bus";
import { dayFirst } from "./index";
import { hasShip, interaction, shipThreshold } from "./model";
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

type BadgeProps = { sessionId: string; characterId: string; onJump: JumpToHistory };
export function InteractionBadge({sessionId, characterId, onJump}: BadgeProps) {
    const [settings, setSettings] = useState(() => loadChatSettings(characterId));
    useEffect(() => {
        const read = () => setSettings(loadChatSettings(characterId));
        read();
        return onAppEvent("chat-settings-updated", detail => { if (detail.characterId === characterId) read(); });
    }, [characterId]);
    const {days, today, loading, error} = useHistoryDays(sessionId, "", settings.streakEnabled);
    const [open, setOpen] = useState(false);
    const [notice, setNotice] = useState("");
    if (!settings.streakEnabled) return null;
    const { streak, pending, today: day } = interaction(days, today);
    const threshold = shipThreshold(settings.shipThreshold);
    const ship = hasShip(day, threshold);
    const badges = Array.from(providers).flatMap(p => p(sessionId, characterId)).sort((a,b) => a.order-b.order);
    const total = (day?.user ?? 0) + (day?.assistant ?? 0);

    return <>
        <button type="button" aria-label="互动标识" className="inline-flex items-center gap-0.5 min-h-7 px-1 whitespace-nowrap"
            onClick={() => { setNotice(""); setOpen(true); }}>
            {settings.streakIcon}{error ? "?" : loading && !days.length ? "…" : streak}{ship && "🚢"}
            {badges.length > 0 && <span className="hidden min-[370px]:inline">{badges[0].icon}</span>}
            {badges.length > 1 && "…"}
        </button>
        {open && createPortal(<div className="fixed inset-0 z-[200] bg-black/40 flex items-center justify-center p-4"
            onClick={() => setOpen(false)}>
            <section role="dialog" aria-label="互动详情" className="bg-white w-full max-w-sm rounded-2xl p-5 space-y-3 text-sm text-slate-800"
                onClick={e => e.stopPropagation()}>
                <h2 className="font-semibold text-base">{settings.streakIcon} 连续 {streak} 天 · {pending ? "今日待续" : "今日已续"}</h2>
                <p>{today} · {total} 条（我 {day?.user ?? 0}，对方 {day?.assistant ?? 0}）</p>
                <p>🚢 {ship ? "巨轮已点亮" : "巨轮进度"} · {total} / {threshold + 1}</p>
                <p className="text-xs leading-5 text-slate-600">双方每天各发至少一条即可续上火花。今天未续时保留截至昨天的天数。当天双方互动且合计超过 {threshold} 条点亮巨轮，次日重新计算。</p>
                {badges.map(badge => <button type="button" key={badge.id} disabled={!badge.onClick}
                    onClick={badge.onClick} className="mr-2">{badge.icon} {badge.name}</button>)}
                {(error || notice) && <p role="alert">{notice || "读取失败，请在搜索对话页重建索引"}</p>}
                <div className="flex justify-between text-blue-700">
                    <button type="button" className="py-2" onClick={() => setOpen(false)}>关闭</button>
                    {days.length > 0 && <button type="button" className="py-2" onClick={async () => {
                        try {
                            const id = await dayFirst(sessionId, day?.day ?? days.at(-1)!.day);
                            if (id && await onJump(id)) setOpen(false);
                            else setNotice("消息已删除，请重新打开");
                        } catch { setNotice("读取失败，请重试"); }
                    }}>{day ? "查看今天" : "查看最近有记录的日期"}</button>}
                </div>
            </section>
        </div>, document.body)}
    </>;
}

export function HistoryHeader({sessionId, characterId, day, error, onBack, onLatest}: {
    sessionId: string; characterId: string; day: string; error: string; onBack?: () => void; onLatest: () => void;
}) {
    const { days } = useHistoryDays(sessionId, day.slice(0,7));
    const record = days.find(d => d.day === day);
    const ship = hasShip(record, loadChatSettings(characterId).shipThreshold);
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
