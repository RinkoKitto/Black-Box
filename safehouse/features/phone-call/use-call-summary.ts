import { useEffect, useRef, useState } from "react";
import { getCallHistoryById, subscribeCallHistory, updateCallHistorySummary } from "./call-history-store";
import { generateCallSummary } from "./call-summary-service";

export function useCallSummary(id: string, userName: string) {
    const [record, setRecord] = useState(() => getCallHistoryById(id));
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(record?.summary || "");
    const [generating, setGenerating] = useState(false);
    const [error, setError] = useState("");
    const abortRef = useRef<AbortController | null>(null);

    useEffect(() => {
        const refresh = () => setRecord(getCallHistoryById(id));
        const unsubscribe = subscribeCallHistory(refresh);
        refresh();
        return () => { unsubscribe(); abortRef.current?.abort(); };
    }, [id]);

    const generate = async () => {
        if (!record || generating) return;
        setError("");
        setEditing(false);
        setGenerating(true);
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        try {
            const res = await generateCallSummary({ record, userName, signal: ctrl.signal });
            if (ctrl.signal.aborted) return;
            if (res.summary) {
                updateCallHistorySummary(id, res.summary);
                setDraft(res.summary);
            } else setError(res.error || "总结生成失败");
        } catch {
            if (!ctrl.signal.aborted) setError("总结生成失败，请稍后重试");
        } finally {
            if (!ctrl.signal.aborted) setGenerating(false);
        }
    };
    const save = () => {
        setEditing(false);
        return Boolean(updateCallHistorySummary(id, draft.trim()));
    };
    return { record, editing, setEditing, draft, setDraft, generating, error, setError, generate, save };
}
