// features/phone-call/call-summary-service.ts — 通话笔记 / 电话总结生成服务

import { simpleLLMCall } from "@/lib/api-helpers";
import { resolveCallApiConfig } from "./call-engine";
import { type CallHistoryRecord } from "./call-history-store";
import { formatCallDuration } from "./types";

export async function generateCallSummary(params: {
    record: CallHistoryRecord;
    userName: string;
    signal?: AbortSignal;
}): Promise<{ summary: string | null; error?: string }> {
    const { record, userName, signal } = params;
    const spoken = record.turns.filter(
        (t) => (t.role === "user" || t.role === "assistant") && t.text.trim(),
    );
    if (spoken.length === 0) {
        return { summary: null, error: "本次通话暂无可总结的对话内容" };
    }

    const apiConfig = resolveCallApiConfig(record.characterId);
    if (!apiConfig || !apiConfig.apiKey) {
        return { summary: null, error: "请先在设置中配置可用的 API" };
    }

    const modeLabel = record.mode === "video" ? "视频电话" : "语音电话";
    const transcript = spoken
        .map((t) => `${t.role === "user" ? userName : record.characterName}：${t.text.trim()}`)
        .join("\n");

    // Bound the request while retaining the opening and closing of long calls.
    const prompt = [
        `请根据下面的${modeLabel}记录（时长 ${formatCallDuration(record.durationSec)}），写一段自然简洁的中文通话总结（100~220字左右，一段话即可）。`,
        "要求：忠实记录主要聊了什么、双方情绪变化和结尾约定；不要编造对话里没出现过的细节，不要使用 Markdown 列表或标题。",
        "",
        transcript.length > 16000 ? transcript.slice(0, 8000) + "\n[中间内容省略]\n" + transcript.slice(-8000) : transcript,
    ].join("\n");

    const res = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: prompt }],
        { temperature: 0.4, signal },
    );

    if (!res.content?.trim()) {
        return { summary: null, error: res.error || "总结生成失败，请稍后重试" };
    }

    const clean = res.content.trim();
    if (signal?.aborted) return { summary: null };
    return { summary: clean };
}
