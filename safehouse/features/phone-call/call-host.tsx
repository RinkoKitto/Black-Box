import { canForwardEmoji } from "@/features/stickers/policy";
import { Phone, Video } from "lucide-react";
import { kvGet, kvSet } from "@/lib/kv-db";
import { useCallWindowOpen } from "./call-window";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Character } from "@/lib/character-types";
import { loadChatSettings } from "@/features/chat-settings/store";
import { PhoneCallOverlay } from "./phone-call-overlay";
import { CallRecoveryBanner } from "./call-recovery-banner";
import { CallNoteModal } from "./call-note-modal";
import type { ActiveCallSnapshot } from "./call-recovery-store";
import { pushChatMessage, loadChatSessions, type ChatMessage, type ChatSession } from "@/lib/chat-storage";
import { chatDb } from "@/lib/chat-db";
import { isAppToolEffectAllowed } from "@/lib/core/app-permissions";
import { finishArchive, summarizeArchive } from "./finish-archive";
import type { MemoryWriteScope } from "@/lib/core/tool-registry";
import type { MediaAttachment, ToolResult } from "@/lib/tool-executor";
import { CallHistoryModal } from "./call-history-modal";
import type { CallMode, CallTurn } from "./types";

export function useCallHost() {
    const [activeCall, setActiveCall] = useState<{ mode: CallMode; incoming?: boolean; resumeSnapshot?: ActiveCallSnapshot } | null>(null);
    const inCall = useCallWindowOpen();
    const [confirmDial, setConfirmDial] = useState(() => kvGet("phone-call-confirm") !== "off");
    const [pending, setPending] = useState<CallMode | null>(null);
    const dial = (call: { mode: CallMode; incoming: boolean }) => {
        if (inCall) return;
        if (confirmDial && !call.incoming) setPending(call.mode);
        else setActiveCall(call);
    };
    const toggleConfirm = () => {
        kvSet("phone-call-confirm", confirmDial ? "off" : "on");
        setConfirmDial(!confirmDial);
    };
    const [showCallHistory, setShowCallHistory] = useState(false);
    const [callHistoryInitialId, setCallHistoryInitialId] = useState<string | undefined>(undefined);
    const [activeCallNoteId, setActiveCallNoteId] = useState<string | null>(null);
    const openHistory = (id?: string) => {
        setCallHistoryInitialId(id);
        setShowCallHistory(true);
    };
    return { activeCall, setActiveCall, dial, pending, setPending, confirmDial, toggleConfirm, inCall, showCallHistory, setShowCallHistory,
        callHistoryInitialId, activeCallNoteId, setActiveCallNoteId, openHistory };
}

type Props = {
    state: ReturnType<typeof useCallHost>;
    session: ChatSession;
    character: Character;
    parent: HTMLElement | null;
    userName: string;
    selecting: boolean;
    appendSavedMessage: (entry: ChatMessage) => void;
    memoryWriteScope: MemoryWriteScope;
    onMemoryResult: (results: ToolResult[]) => void;
    notify: (message: string) => void;
};

export function CallHost({ state, session, character, parent, userName, selecting, appendSavedMessage, notify, onMemoryResult, memoryWriteScope }: Props) {
    const { activeCall, setActiveCall, showCallHistory, setShowCallHistory, callHistoryInitialId,
        activeCallNoteId, setActiveCallNoteId, openHistory } = state;
    const { pending, setPending, dial, inCall } = state;
    const Icon = pending === "video" ? Video : Phone;
    const saving = useRef(false);
    const [archiving, setArchiving] = useState(false);

    async function sendMessage(content: string, file?: MediaAttachment) {
        const target = loadChatSessions().find(s => s.id === session.id);
        if (!target || target.isGroup || target.isBlacklisted || target.contactId !== character.id
            || !isAppToolEffectAllowed("chat", "write", character.id)) return false;
        if (!file && !canForwardEmoji(character.id)) return false;
        const msg = pushChatMessage({
            sessionId: session.id, role: "assistant", content,
            ...(file ? { mediaType: "media_file" as const, mediaUrl: file.url,
                mediaData: { fileType: file.type, fileName: file.title } } : {}),
        });
        if (msg.status === "rejected" || !await chatDb.messages.get(msg.id)) return false;
        appendSavedMessage(msg);
        return true;
    }

    async function finish(call: { mode: CallMode; durationSec: number; turns: CallTurn[]; endedBy: "user" | "ai" | "declined" }) {
        if (saving.current) return;
        saving.current = true;
        setArchiving(true);
        setActiveCall(null);
        try {
            const { entries, record } = await finishArchive({
                ...call, sessionId: session.id, characterId: character.id, characterName: character.name, userName,
            });
            entries.forEach(appendSavedMessage);
            void summarizeArchive(record, userName, memoryWriteScope, results => {
                onMemoryResult(results);
                const result = results[0];
                if (result && !result.pendingApproval) notify(result.success ? "通话总结已存入黑匣子" : result.error || "通话总结仅保存在通话记录");
            })
                .catch(() => notify("已保存通话记录，未能完成总结或记忆写入"));
        } catch {
            notify("通话归档失败，请保留恢复记录并重试");
        } finally {
            saving.current = false;
            setArchiving(false);
        }
    }
    return (
        <>
            {pending && parent && createPortal(
                <div className="absolute inset-0 z-[140] grid place-items-center bg-black/30 px-7"
                    onClick={() => setPending(null)}>
                    <div role="dialog" aria-modal="true" aria-label="确认拨打通话"
                        className="w-full max-w-[310px] rounded-[28px] bg-white/90 backdrop-blur-2xl border border-white/90 shadow-2xl p-5 text-center text-slate-900"
                        onClick={e => e.stopPropagation()}>
                        <span className="mx-auto grid place-items-center w-14 h-14 rounded-full bg-sky-100 text-sky-600"><Icon size={26} /></span>
                        <p className="my-5 text-[16px] font-semibold break-words">确定要给{session.alias || character.name}打{pending === "video" ? "视频" : "语音"}通话吗？</p>
                        <div className="flex gap-3 text-sm font-semibold">
                            <button type="button" className="flex-1 rounded-full py-3 bg-slate-200/70" onClick={() => setPending(null)}>取消</button>
                            <button type="button" className="flex-1 rounded-full py-3 bg-blue-500 text-white" disabled={inCall}
                                onClick={() => { setPending(null); setActiveCall({ mode: pending, incoming: false }); }}>拨打</button>
                        </div>
                    </div>
                </div>, parent)}
            {/* 通话意外中断恢复卡片 */}
            {!inCall && !activeCall && !archiving && !selecting && (
                <CallRecoveryBanner
                    sessionId={session.id}
                    characterId={character.id}
                    onResume={(snap) => setActiveCall({ mode: snap.mode, incoming: false, resumeSnapshot: snap })}
                    onArchive={({ mode, durationSec, turns }) => void finish({ mode, durationSec, turns, endedBy: "user" })}
                />
            )}
            {/* 通话层挂到聊天室的父容器，脱离 session 自定义 CSS 的作用域。
                这样用户美化 header/footer、定位和 z-index 时不会遮挡通话顶栏/底栏。 */}
            {activeCall && parent && createPortal(
                <PhoneCallOverlay
                    character={character}
                    sessionId={session.id}
                    mode={activeCall.mode}
                    incoming={activeCall.incoming}
                    resumeSnapshot={activeCall.resumeSnapshot}
                    onSendEmoji={sendMessage}
                    onAttachment={file => sendMessage(file.title || "", file)}
                    onEnded={finish}
                />,
                parent.closest(".phone-shell") ?? parent,
            )}

            {showCallHistory && parent && createPortal(
                <CallHistoryModal
                    characterId={character.id}
                    characterName={session.alias || character.name}
                    characterAvatar={character.avatar || undefined}
                    sessionId={session.id}
                    userName={userName}
                    initialRecordId={callHistoryInitialId}
                    onClose={() => setShowCallHistory(false)}
                    onStartCall={loadChatSettings(character.id).callEnabled
                        ? (mode) => dial({ mode, incoming: false })
                        : undefined}
                    onResumeInterrupted={(snap) => {
                        setShowCallHistory(false);

                        setActiveCall({ mode: snap.mode, incoming: false, resumeSnapshot: snap });
                    }}
                />,
                parent,
            )}

            {activeCallNoteId && parent && createPortal(
                <CallNoteModal
                    callHistoryId={activeCallNoteId}
                    userName={userName}
                    onClose={() => setActiveCallNoteId(null)}
                    onViewDetail={(id) => {
                        setActiveCallNoteId(null);
                        openHistory(id);
                    }}
                />,
                parent,
            )}
        </>
    );
}
