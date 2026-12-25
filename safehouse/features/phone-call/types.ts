// features/phone-call/types.ts — 独立语音/视频通话模块类型与沉默接话配置

export type CallMode = "voice" | "video";

export type CallPhase = "ringing" | "incoming" | "connected" | "ended";

export type CallSilenceMode = "off" | "30s" | "1m" | "2m" | "5m" | "10m" | "random";

export type CallTurn = {
    id: string;
    role: "user" | "assistant" | "system";
    text: string;
    createdAt: string;
};

export const CALL_SILENCE_OPTIONS: Array<{ value: CallSilenceMode; label: string; shortLabel: string }> = [
    { value: "off", label: "关闭", shortLabel: "关闭" },
    { value: "30s", label: "30 秒", shortLabel: "30s" },
    { value: "1m", label: "1 分钟", shortLabel: "1m" },
    { value: "2m", label: "2 分钟", shortLabel: "2m" },
    { value: "5m", label: "5 分钟", shortLabel: "5m" },
    { value: "10m", label: "10 分钟", shortLabel: "10m" },
    { value: "random", label: "随机（1~20 分钟）", shortLabel: "随机" },
];

/** 计算下一次沉默自动接话的等待毫秒数；关闭时返回 null */
export function pickNextSilenceDelayMs(mode: CallSilenceMode): number | null {
    switch (mode) {
        case "off":
            return null;
        case "30s":
            return 30_000;
        case "1m":
            return 60_000;
        case "2m":
            return 120_000;
        case "5m":
            return 300_000;
        case "10m":
            return 600_000;
        case "random": {
            // 1 分钟 ~ 20 分钟之间随机，适合单纯挂着电话陪伴
            const minMs = 60_000;
            const maxMs = 20 * 60_000;
            return Math.round(minMs + Math.random() * (maxMs - minMs));
        }
        default:
            return null;
    }
}

export function formatCallDuration(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (n: number) => String(n).padStart(2, "0");
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(rem)}` : `${pad(m)}:${pad(rem)}`;
}
