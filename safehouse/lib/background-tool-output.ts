import { pushChatMessage, type ChatSession, type ChatMessage } from "./chat-storage";
import type { ChatCompletionCallbacks } from "./chat-engine";

// Persist receipts immediately: a successful tool may be the whole reply, with no following text.
export function backgroundToolOutput(session: ChatSession, signal: AbortSignal):
    NonNullable<ChatCompletionCallbacks["onToolExecution"]> {
    const saved = new Set<string>();
    return (results, _history, meta) => {
        const toolExecutionId = meta?.toolExecutionId;
        if (signal.aborted || (toolExecutionId && saved.has(toolExecutionId))) return;
        if (toolExecutionId) saved.add(toolExecutionId);
        const publish = (message: Pick<ChatMessage, "role" | "content" | "mediaType" | "mediaData" | "mediaUrl" | "senderCharacterId" | "senderName">) => {
            const stored = pushChatMessage({ ...message, sessionId: session.id, toolExecutionId });
            window.dispatchEvent(new CustomEvent("followup-message-saved", { detail: { sessionId: session.id, message: stored } }));
        };
        for (const result of results) {
            const sender = session.isGroup ? { senderCharacterId: result.actorCharacterId, senderName: result.actorName } : {};
            if (result.pendingApproval && result.pendingRequest) {
                const request = result.pendingRequest;
                publish({ ...sender, senderCharacterId: request.characterId, role: "system", content: request.content,
                    mediaType: "memory_write_request", mediaData: {
                        memoryContent: request.content, memoryReason: request.reason,
                        memoryImportance: request.importance, memoryRequestStatus: "pending",
                    } });
                continue;
            }
            for (const file of result.mediaAttachments ?? []) {
                publish({ ...sender, role: "assistant", content: file.title || "", mediaType: "media_file",
                    mediaUrl: file.url, mediaData: { fileType: file.type, fileName: file.title } });
            }
            if (result.userNotice && !result.mediaAttachments?.length) {
                publish({ ...sender, role: "system", mediaType: "tool_notice", content: result.userNotice });
            }
        }
    };
}
