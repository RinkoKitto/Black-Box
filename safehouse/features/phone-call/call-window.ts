import { useSyncExternalStore } from "react";

let minimize: (() => boolean) | undefined;
const subscribers = new Set<() => void>();
function subscribe(fn: () => void) {
    subscribers.add(fn);
    return () => { subscribers.delete(fn); };
}
export function useCallWindowOpen() {
    return useSyncExternalStore(subscribe, () => !!minimize);
}
export function attachCallWindow(handler: () => boolean) {
    minimize = handler;
    subscribers.forEach(fn => fn());
    return () => {
        if (minimize !== handler) return;
        minimize = undefined;
        subscribers.forEach(fn => fn());
    };
}
export function minimizeCallWindow() {
    return minimize?.() ?? false;
}
