import {
  CHAT_MESSAGE_PUSHED_EVENT,
  loadChatMessages,
  bulkUpsertImportedMessages,
  type ChatMessage,
  type ChatSession,
} from "./chat-storage";
import { validRecordTime } from "@/features/chat-history/model";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "./chat-asset-storage";
import { isMediaStoreRef, loadMediaBlob, storeMediaBlob } from "./media-cache-storage";

type EmbeddedMedia = {
  kind: "media-store" | "image-asset";
  dataUrl: string;
};

const CHAT_RECORD_FILE_TYPE = "pneuma-chat-records";
/** Float 时代导出的聊天记录文件类型，导入时继续认 */
const LEGACY_CHAT_RECORD_FILE_TYPE = "float-chat-records";

type ChatRecordFile = {
  type: typeof CHAT_RECORD_FILE_TYPE;
  version: 1;
  exportedAt: string;
  session: {
    id: string;
    contactId: string;
    name: string;
    isGroup: boolean;
  };
  messages: ChatMessage[];
  media: Record<string, EmbeddedMedia>;
};

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error("媒体读取失败"));
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) return null;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: match[1] || "application/octet-stream" });
  } catch {
    return null;
  }
}

function collectMessageMediaCandidates(messages: ChatMessage[]): Array<{ ref: string; kind: EmbeddedMedia["kind"] }> {
  const candidates = new Map<string, EmbeddedMedia["kind"]>();
  for (const message of messages) {
    const direct = message.mediaUrl;
    if (direct && isMediaStoreRef(direct)) candidates.set(direct, "media-store");
    const generated = message.mediaData?.imageGenerationMediaRef;
    if (generated && isMediaStoreRef(generated)) candidates.set(generated, "media-store");
    const imageAsset = message.mediaData?.xiaohongshuImageAssetId;
    if (imageAsset && !imageAsset.startsWith("http") && !imageAsset.startsWith("data:")) {
      candidates.set(imageAsset, "image-asset");
    }
  }
  return [...candidates].map(([ref, kind]) => ({ ref, kind }));
}

function replaceDeep(value: unknown, replacements: Map<string, string>): unknown {
  if (typeof value === "string") return replacements.get(value) || value;
  if (Array.isArray(value)) return value.map((item) => replaceDeep(item, replacements));
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    output[key] = replaceDeep(entry, replacements);
  }
  return output;
}

function isValidMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<ChatMessage>;
  return typeof message.id === "string" && message.id.length > 0
    && typeof message.sessionId === "string"
    && ["assistant", "user", "system", "tool"].includes(message.role || "")
    && typeof message.content === "string"
    && validRecordTime(message.createdAt);
}

export async function createChatRecordExport(session: ChatSession, name: string): Promise<Blob> {
  const messages = loadChatMessages(session.id).map((message) => {
    const clone = JSON.parse(JSON.stringify(message)) as ChatMessage;
    delete clone.isTyping;
    return clone;
  });
  const media: Record<string, EmbeddedMedia> = {};
  for (const candidate of collectMessageMediaCandidates(messages)) {
    if (candidate.kind === "media-store") {
      const stored = await loadMediaBlob(candidate.ref).catch(() => null);
      if (stored) media[candidate.ref] = { kind: candidate.kind, dataUrl: await blobToDataUrl(stored.blob) };
    } else {
      const dataUrl = await getChatImageFromIndexedDB(candidate.ref).catch(() => null);
      if (dataUrl) media[candidate.ref] = { kind: candidate.kind, dataUrl };
    }
  }
  const payload: ChatRecordFile = {
    type: CHAT_RECORD_FILE_TYPE,
    version: 1,
    exportedAt: new Date().toISOString(),
    session: {
      id: session.id,
      contactId: session.contactId,
      name,
      isGroup: session.isGroup === true,
    },
    messages,
    media,
  };
  return new Blob([JSON.stringify(payload)], { type: "application/json" });
}

export async function importChatRecordFile(
  file: File,
  targetSession: ChatSession,
) {
  const parsed = JSON.parse(await file.text()) as Omit<Partial<ChatRecordFile>, "type"> & { type?: string };
  const isKnownType = parsed.type === CHAT_RECORD_FILE_TYPE || parsed.type === LEGACY_CHAT_RECORD_FILE_TYPE;
  if (!isKnownType || parsed.version !== 1 || !Array.isArray(parsed.messages)) {
    throw new Error("不是有效的 Pneuma 聊天记录文件");
  }
  if (parsed.messages.length > 100_000) throw new Error("聊天记录超过 100000 条，请拆分后再导入");

  const badTimes = parsed.messages.filter(row => !validRecordTime(row?.createdAt));
  const missingTime = badTimes.filter(row => !row?.createdAt).length;
  const invalidTime = badTimes.length - missingTime;
  const validMessages = parsed.messages.filter(isValidMessage);
  const sourceSessionId = parsed.session?.id || "";
  const idReplacements = new Map<string, string>();
  const existing = new Set(loadChatMessages(targetSession.id).map(m => m.id));
  const toAdd: ChatMessage[] = [];
  for (const message of validMessages) {
    const nextId = sourceSessionId === targetSession.id ? message.id : `import_${targetSession.id}_${message.id}`;
    idReplacements.set(message.id, nextId);
    if (!existing.has(nextId)) toAdd.push(message);
    existing.add(nextId);
  }
  const repairRefs = new Set(collectMessageMediaCandidates(badTimes.filter(row => !!row)).map(item => item.ref));
  const repairFile = badTimes.length ? new Blob([JSON.stringify({
    ...parsed, messages: badTimes, media: Object.fromEntries(Object.entries(parsed.media || {}).filter(([ref]) => repairRefs.has(ref))),
  }, null, 2)], { type: "application/json" }) : undefined;
  const needed = new Set(collectMessageMediaCandidates(toAdd).map(item => item.ref));
  const mediaReplacements = new Map<string, string>();
  let mediaRestored = 0;
  for (const [oldRef, entry] of Object.entries(parsed.media || {})) {
    if (!needed.has(oldRef) || !entry || typeof entry !== "object" || typeof entry.dataUrl !== "string") continue;
    const blob = dataUrlToBlob(entry.dataUrl);
    if (!blob) continue;
    const nextRef = entry.kind === "image-asset"
      ? await saveChatImageToIndexedDB(blob)
      : await storeMediaBlob(
          blob,
          blob.type || "application/octet-stream",
          blob.type.startsWith("image/") ? "image" : blob.type.startsWith("audio/") ? "audio" : blob.type.startsWith("video/") ? "video" : "file",
        );
    mediaReplacements.set(oldRef, nextRef);
    mediaRestored += 1;
  }

  const allReplacements = new Map([...mediaReplacements, ...idReplacements]);
  let skipped = parsed.messages.length - toAdd.length;
  const prepared: ChatMessage[] = [];
  for (const source of toAdd) {
    const replaced = replaceDeep(source, allReplacements) as ChatMessage;
    prepared.push({
      ...replaced,
      id: idReplacements.get(source.id)!,
      sessionId: targetSession.id,
      content: source.content,
      createdAt: source.createdAt,
      status: source.status || "sent",
    });
    if (prepared.length % 1000 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  let inserted = 0;
  try {
    const result = await bulkUpsertImportedMessages(prepared);
    inserted = result.insertedCount;
    skipped += result.skippedCount;
  } catch (error) {
    // 落库失败必须如实抛出（批量写入按块提交，重试时已写入的部分会被
    // 自动去重跳过），绝不能吞掉错误让用户以为导入成功、重启后数据消失。
    throw new Error(`聊天记录写入本地数据库失败（已写入的部分在重试时会自动跳过）：${
      error instanceof Error ? error.message : String(error)
    }`, { cause: error });
  }
  if (inserted > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: targetSession.id } }));
    window.dispatchEvent(new CustomEvent(CHAT_MESSAGE_PUSHED_EVENT, { detail: { imported: true, sessionId: targetSession.id } }));
  }
  return { inserted, skipped, mediaRestored, missingTime, invalidTime, repairFile };
}
