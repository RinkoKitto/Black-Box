import { useEffect, useState } from "react";
import { onAppEvent } from "@/lib/core/event-bus";
import { dayStart, localDay, type DaySummary } from "./model";
import { historyDays } from "./index";

export type JumpToHistory = (id: string) => Promise<boolean>;

export function useHistoryDays(sessionId: string, month = "", enabled = true) {
    const [revision, refresh] = useState(0);
    const [days, setDays] = useState<DaySummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const today = localDay();

    useEffect(() => {
        if (!enabled) return;
        let pending: number;
        const reload = () => {
            window.clearTimeout(pending);
            pending = window.setTimeout(() => refresh(n => n + 1), 120);
        };
        const midnight = window.setTimeout(reload, +dayStart(today, 1) - Date.now() + 20);
        const off = onAppEvent("chat-history-changed", reload);
        window.addEventListener("focus", reload);
        return () => {
            off();
            window.removeEventListener("focus", reload);
            window.clearTimeout(pending);
            window.clearTimeout(midnight);
        };
    }, [enabled, today]);

    useEffect(() => {
        if (!enabled) return;
        let stale = false;
        setError(false);
        setLoading(true);
        historyDays(sessionId, month).then(result => {
            if (!stale) setDays(result);
        }).catch(() => {
            if (!stale) setError(true);
        }).finally(() => {
            if (!stale) setLoading(false);
        });
        return () => { stale = true; };
    }, [sessionId, month, revision, enabled, today]);

    return { days, today, loading, error, revision, reload: () => refresh(n => n + 1) };
}
