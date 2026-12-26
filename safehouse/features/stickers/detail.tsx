import { useEffect, useRef, useState } from "react";
import { ContentDialog } from "@/components/ui/modal";
import { updateStickerInfo, type StickerItem } from "@/lib/custom-sticker-storage";
import { recognizeSticker } from "./vision";

type Props = {
    sticker: StickerItem;
    url?: string;
    packId: string;
    characterId: string;
    sessionId: string;
    onClose: () => void;
};

export function StickerDetail({ sticker, url, packId, characterId, sessionId, onClose }: Props) {
    const [name, setName] = useState(sticker.name);
    const [text, setText] = useState(sticker.text ?? "");
    const [description, setDescription] = useState(sticker.description ?? "");
    const [result, setResult] = useState<{ text: string; description: string }>();
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const request = useRef<AbortController | null>(null);
    useEffect(() => () => request.current?.abort(), []);
    const valid = name.trim() && !/[\[\]\r\n]/.test(name);
    const recognize = async () => {
        setBusy(true);
        setError("");
        request.current = new AbortController();
        try {
            setResult(await recognizeSticker({ ...sticker, name }, characterId, sessionId, {
                refresh: Boolean(result), signal: request.current.signal,
            }));
        } catch (err) {
            setError(err instanceof Error ? err.message : "无法识别，请重试");
        } finally {
            setBusy(false);
        }
    };
    return <ContentDialog title="表情详情" confirmDisabled={!valid} onCancel={onClose} onConfirm={() => {
        updateStickerInfo(packId, sticker.id, { name, text, description });
        onClose();
    }}>
        <div className="flex flex-col gap-3 max-h-[60dvh] w-full overflow-y-auto text-sm">
            {url && <img src={url} alt={sticker.name} className="w-24 h-24 mx-auto object-contain" />}
            <label>发送名称<input className="ui-input w-full" value={name} onChange={e => setName(e.target.value)} /></label>
            {!valid && <span role="alert">请输入不含方括号的名称。</span>}
            <label>图片里的文字（OCR）<textarea className="ui-input w-full" rows={2} value={text} onChange={e => setText(e.target.value)} /></label>
            <label>含义或情绪描述<textarea className="ui-input w-full" rows={2} value={description} onChange={e => setDescription(e.target.value)} /></label>
            <button type="button" className="ui-btn ui-btn-outline" disabled={busy} onClick={recognize}>
                {busy ? "正在识别…" : result ? "重新识别" : "识别这张图"}
            </button>
            {error && <p role="alert">{error}</p>}
            {result && <div className="space-y-2 break-words">
                <p>识图结果仅供参考，采用并保存后才会修改说明。</p>
                <p>文字 · {result.text || "未发现文字"}</p>
                {result.text && <button type="button" className="ui-chip" onClick={() => setText(result.text)}>采用图中文字</button>}
                <p>含义 · {result.description || "未提供"}</p>
                {result.description && <button type="button" className="ui-chip" onClick={() => setDescription(result.description)}>采用含义说明</button>}
            </div>}
        </div>
    </ContentDialog>;
}
