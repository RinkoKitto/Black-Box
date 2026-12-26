import { useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { SettingSwitchRow } from "@/features/chat-settings/shared-ui";
import type { SafehouseChatSettingsData } from "@/features/chat-settings/types";
import { loadStickerPacks } from "@/lib/custom-sticker-storage";
import { ungrouped } from "./policy";
import { clearStickerVision } from "./vision";

type Props = {
    data: SafehouseChatSettingsData;
    onChange: (patch: Partial<SafehouseChatSettingsData>) => void;
    sessionId: string;
    openManager: () => void;
};

export function stickerPreset(data: Partial<SafehouseChatSettingsData>) {
    return Object.fromEntries(Object.entries(data).filter(([key]) =>
        key.startsWith("sticker") || key === "useMyStickers" || key === "allowStealMyStickers"));
}

export function StickersSection({ data, onChange, sessionId, openManager }: Props) {
    const [confirm, setConfirm] = useState(false);
    const [cleared, setCleared] = useState(false);
    const groups = [...loadStickerPacks().filter(pack => pack.scope === "shared"), { id: ungrouped, name: "未分组" }];
    const selected = data.stickerGroups === "all" ? groups.map(g => g.id) : Array.isArray(data.stickerGroups) ? data.stickerGroups : [];
    const exclusive = data.stickerScope === "exclusive";
    return <>
        <SettingSwitchRow label="允许发送表情包" desc="关闭后仍可自己发送。" checked={data.stickersEnabled} onChange={v => onChange({ stickersEnabled: v })} />
        {data.stickersEnabled && <>
            <SettingSwitchRow label="表情包全部读取" desc="向模型提供全部可用名称和说明，会消耗更多 token。关闭时按语境筛选。" checked={data.stickerReadAll} onChange={v => onChange({ stickerReadAll: v })} />
            <SettingSwitchRow label="只使用专属表情包" desc="没有绑定专属图集时，角色不能发送表情包。" checked={exclusive} onChange={v => onChange({ stickerScope: v ? "exclusive" : "all" })} />
            {!exclusive && <>
                <div className="px-4 py-3 text-[13px] text-slate-800">
                    <div className="flex items-center justify-between gap-2">
                        <span>可用的通用表情包分组</span>
                        <button type="button" className="ui-chip" aria-pressed={data.stickerGroups === "all"} onClick={() => onChange({ stickerGroups: "all" })}>全部</button>
                        <button type="button" className="ui-chip" aria-pressed={!selected.length} onClick={() => onChange({ stickerGroups: [] })}>不选</button>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                        {groups.map(group => <button key={group.id} type="button" aria-pressed={selected.includes(group.id)}
                            className="ui-chip max-w-full truncate" data-selected={selected.includes(group.id) ? "" : undefined}
                            onClick={() => onChange({ stickerGroups: selected.includes(group.id) ? selected.filter(id => id !== group.id) : [...selected, group.id] })}>
                            {group.name}
                        </button>)}
                    </div>
                    <p className="mt-2 text-xs text-slate-600">{data.stickerGroups === "all" ? "全部分组，含后续新增" : "已选 " + groups.filter(g => selected.includes(g.id)).length + " 组"} · 未分组含内置表情</p>
                </div>
                {data.stickerScope === "shared" && <SettingSwitchRow label="仅通用分组" checked onChange={() => onChange({ stickerScope: "all" })} />}
                {data.stickerScope !== "shared" && <>
                    <SettingSwitchRow label="使用我的表情包库" checked={data.useMyStickers} onChange={v => onChange({ useMyStickers: v })} />
                    <SettingSwitchRow label="允许偷用我发过的表情包" desc="仅限你在本聊天发过的图片。" checked={data.allowStealMyStickers} onChange={v => onChange({ allowStealMyStickers: v })} />
                </>}
            </>}
        </>}
        <SettingSwitchRow label="表情包联想" desc="输入时按名称、图中文字和说明匹配。" checked={data.stickerSuggestions} onChange={v => onChange({ stickerSuggestions: v })} />
        <SettingSwitchRow label="表情包识图" desc="将聊天中双方发送的表情交给独立识图接口或支持视觉的主模型，可能产生费用。" checked={data.stickerVision} onChange={v => onChange({ stickerVision: v })} />
        {data.stickerVision && <>
            <SettingSwitchRow label="缓存识图结果" desc="只在本聊天复用同一张图的结果。" checked={data.stickerVisionCache} onChange={v => onChange({ stickerVisionCache: v })} />
            <SettingSwitchRow label="直接看图时附带名称" desc="仅在主模型识图时附带发送名称。" checked={data.stickerVisionName} onChange={v => onChange({ stickerVisionName: v })} />
        </>}
        <button type="button" className="flex w-full items-center justify-between p-4 text-sm text-rose-700" onClick={() => setConfirm(true)}>
            清除本聊天识图缓存 <span role="status">{cleared && "已清除"}</span>
        </button>
        <button type="button" className="flex w-full items-center justify-between p-4 text-sm text-slate-800" onClick={openManager}>
            表情包管理 <ChevronRight size={16} />
        </button>
        {confirm && createPortal(<ConfirmDialog title="清除本聊天识图缓存？" message="只删除本聊天的机器识图结果。原图和手写说明都会保留。"
            confirmLabel="清除" variant="danger" onCancel={() => setConfirm(false)}
            onConfirm={() => { clearStickerVision(sessionId); setCleared(true); setConfirm(false); }} />, document.querySelector(".phone-shell") ?? document.body)}
    </>;
}
