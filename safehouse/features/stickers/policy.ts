import { loadChatSettings } from "@/features/chat-settings/store";
import type { ChatMessage, ChatSession } from "@/lib/chat-storage";
import { getCharacterPackIds, loadStickerPacks, type StickerItem } from "@/lib/custom-sticker-storage";
import type { ParsedMessagePart } from "@/lib/rich-message-parser";
import { stickerFields, stickerVersion } from "./cache";
import { STICKER_PACKS } from "@/lib/sticker-data";

type Source = NonNullable<NonNullable<ChatMessage["mediaData"]>["stickerSource"]>;
type Candidate = StickerItem & { source: Source; label: string };
export const ungrouped = "ungrouped";

export function canForwardEmoji(characterId: string) {
    const { stickersEnabled, stickerScope, stickerGroups } = loadChatSettings(characterId);
    return stickersEnabled && stickerScope !== "exclusive"
        && (stickerGroups === "all" || (Array.isArray(stickerGroups) && stickerGroups.includes(ungrouped)));
}

export function describeSticker(item: Pick<StickerItem, "text" | "description">) {
    return [item.text && "图中文字：" + item.text, item.description].filter(Boolean).join("，");
}

export function allowedStickers(characterId: string, sessionId: string, history: ChatMessage[]) {
    const settings = loadChatSettings(characterId);
    const candidates: Candidate[] = [];
    if (!characterId || !settings.stickersEnabled) return candidates;
    const assigned = new Set(getCharacterPackIds(characterId));
    const groups = settings.stickerGroups;
    const selected = (id: string) => groups === "all" || (Array.isArray(groups) && groups.includes(id));
    const packs = loadStickerPacks();
    const names = new Set<string>();
    const images = new Set<string>();
    function add(item: StickerItem, source: Source) {
        const name = item.name.trim();
        const image = name + "\n" + (stickerVersion(item) || item.assetId || item.externalUrl || item.id);
        if (!name || /[\[\]\r\n]/.test(name) || images.has(image)) return;
        images.add(image);
        let label = name;
        for (let suffix = 2; names.has(label); suffix++) label = name + "·" + suffix;
        names.add(label);
        const fields = stickerFields(item, settings.stickerVision && settings.stickerVisionCache ? sessionId : undefined);
        candidates.push({ ...item, ...fields, label, source });
    }
    if (settings.stickerScope !== "shared") {
        for (const pack of packs) {
            if ((!pack.scope || pack.scope === "exclusive") && assigned.has(pack.id)) {
                for (const item of pack.stickers) add(item, "exclusive");
            }
        }
    }
    if (settings.stickerScope === "exclusive") return candidates;
    for (const pack of packs) {
        if ((pack.scope === "shared" && selected(pack.id)) || (pack.scope === "ungrouped" && selected(ungrouped))) {
            for (const item of pack.stickers) add(item, "shared");
        }
        if (settings.stickerScope !== "shared" && pack.scope === "personal" && settings.useMyStickers) {
            for (const item of pack.stickers) add(item, "personal");
        }
    }
    if (settings.stickerScope !== "shared" && settings.allowStealMyStickers && sessionId) {
        for (const message of history) {
            const data = message.mediaData;
            if (message.sessionId !== sessionId || message.role !== "user" || message.mediaType !== "sticker"
                || message.isRetracted || message.status === "rejected" || !data?.label || !data.stickerUrl) continue;
            add({ id: "borrow:" + message.id, name: data.label, assetId: "", externalUrl: data.stickerUrl }, "borrowed");
        }
    }
    if (selected(ungrouped)) {
        for (const pack of STICKER_PACKS) {
            for (const item of pack.stickers) add({ id: "builtin:" + item.name, name: item.name, assetId: "" }, "builtin");
        }
    }
    return candidates;
}

export function stickerPrompt(characterId: string, sessionId: string, history: ChatMessage[]) {
    const settings = loadChatSettings(characterId);
    let list = allowedStickers(characterId, sessionId, history);
    if (!settings.stickerReadAll) {
        const recent = history.slice(-10);
        const mood = settings.mood.enabled ? settings.mood.entries.map(m => m.label) : [];
        const words = new Set([...recent.map(m => m.content), ...mood].join("").toLowerCase().replace(/[\p{P}\s]/gu, ""));
        const used = new Set(recent.filter(m => m.mediaType === "sticker" && m.role === "assistant").map(m => m.mediaData?.label));
        list = list.map(item => {
            const matches = new Set(Array.from((item.name + describeSticker(item)).toLowerCase()).filter(c => words.has(c)));
            return { item, score: matches.size * 3 + Number(item.source === "exclusive") - (used.has(item.name) ? 8 : 0) };
        }).sort((a, b) => b.score - a.score).slice(0, 12).map(({ item }) => item);
    }
    return {
        customStickerNames: list.map(item => {
            const summary = [item.source === "borrowed" && "借自用户本次聊天", describeSticker(item)].filter(Boolean).join("，");
            return item.label + (summary ? "（" + summary.replace(/[\r\n]/g, " ").slice(0, 80) + "）" : "");
        }).join("，") || "无可用表情包，该功能不可用",
        customStickerExample: list.length ? "[表情包:" + list[0].label + "]" : "",
    };
}

export function filterAssistantStickers(session: ChatSession | undefined, parts: ParsedMessagePart[], senderId: string | undefined, history: ChatMessage[]) {
    if (!parts.some(part => part.mediaType === "sticker")) return parts;
    const characterId = session?.isGroup ? (senderId && session.participantIds?.includes(senderId) ? senderId : "") : session?.contactId;
    const allowed = session && characterId ? allowedStickers(characterId, session.id, history) : [];
    return parts.flatMap(part => {
        if (part.mediaType !== "sticker") return [part];
        const item = allowed.find(candidate => part.mediaData?.stickerId
            ? candidate.id === part.mediaData.stickerId : candidate.label === part.mediaData?.label?.trim());
        if (!item) return [];
        return [{ ...part, mediaData: {
            label: item.name, stickerId: item.id, stickerSource: item.source,
            stickerAssetId: item.assetId || undefined, stickerUrl: item.externalUrl,
        } }];
    });
}
