import { useCallback, useEffect, useRef, useState } from "react";

// Only one toast can be visible. A track change dismisses its own loading notice.
export function useMusicToast(currentTrackId?: string) {
    const [musicToast, setMusicToast] = useState<string | null>(null);
    const [pendingId, setPendingId] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clear = useCallback(() => {
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = null;
        setMusicToast(null);
        setPendingId(null);
    }, []);

    const showMusicToast = useCallback((text: string, duration = 2000) => {
        clear();
        setMusicToast(text);
        if (duration > 0) timer.current = setTimeout(clear, duration);
    }, [clear]);

    const beginMusicLoadingToast = useCallback((trackId: string) => {
        showMusicToast("加载音乐中...", 8000);
        setPendingId(trackId);
    }, [showMusicToast]);

    useEffect(() => {
        if (pendingId && pendingId === currentTrackId) clear();
    }, [pendingId, currentTrackId, clear]);

    useEffect(() => () => {
        if (timer.current !== null) clearTimeout(timer.current);
    }, []);

    return { musicToast, showMusicToast, beginMusicLoadingToast };
}
