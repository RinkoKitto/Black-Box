import { useRef, useState } from "react";
import { storeMediaBlob } from "@/lib/media-cache-storage";
import type { ChatMessage } from "@/lib/chat-storage";

type Props = {
  kind: "gift" | "video" | "file";
  send: (
    type: ChatMessage["mediaType"],
    data: ChatMessage["mediaData"],
    text?: string,
    url?: string,
  ) => boolean;
  close: () => void;
};
export function AttachmentDialog({ kind, send, close }: Props) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const gift = kind === "gift";
  async function submit() {
    if (busy) return;
    if (gift) {
      const name = title.trim();
      if (
        name &&
        send(
          "gift",
          { giftName: name, giftMerchantLabel: "心意礼物", giftSentAt: new Date().toISOString() },
          name,
        )
      )
        close();
      return;
    }
    const file = input.current?.files?.[0];
    if (!file || !file.size) return setError("请先选择非空文件");
    if (kind === "video" && !file.type.startsWith("video/")) return setError("请选择视频文件");
    setBusy(true);
    try {
      const ref = await storeMediaBlob(file, file.type || "application/octet-stream", kind);
      if (input.current && send("media_file", { fileType: kind, fileName: file.name }, file.name, ref))
        close();
    } catch {
      setError("保存失败，请检查可用空间后重试");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="chat-html-overlay" onClick={() => !busy && close()}>
      <form
        role="dialog"
        className="g-card flex flex-col gap-4 p-5 w-[min(84vw,340px)]"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <strong>{gift ? "送一份心意礼物" : kind === "video" ? "发送视频" : "发送文件"}</strong>
        {gift ? (
          <>
            <input
              className="rounded-xl p-3 bg-[var(--c-input)]"
              autoFocus
              required
              maxLength={60}
              placeholder="礼物名称"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <small>发送聊天礼物卡，不产生订单或扣款。</small>
          </>
        ) : (
          <input
            ref={input}
            required
            type="file"
            disabled={busy}
            accept={kind === "video" ? "video/*" : undefined}
            onChange={() => setError("")}
          />
        )}
        {error && <small role="alert">{error}</small>}
        <div className="flex justify-end gap-2">
          <button type="button" className="ui-btn ui-btn-outline" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="ui-btn ui-btn-primary" disabled={busy || (gift && !title.trim())}>
            {busy ? "保存中…" : "发送"}
          </button>
        </div>
      </form>
    </div>
  );
}
