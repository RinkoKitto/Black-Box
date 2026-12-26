"use client";

// 表情包搜索联想：输入时按名称模糊匹配本地表情包，横向列表浮在输入框正上方，
// 点击直接发送（复用 onSendSticker 的 sticker 消息通道）。
// 数据源 = 内置表情包（sticker-data，emoji 兜底）+ 当前会话角色绑定的自定义贴纸包（IndexedDB 解析出 url）。

import { useEffect, useMemo, useState } from "react";
import { loadChatSettings } from "@/features/chat-settings/store";
import { stickerFields } from "@/features/stickers/cache";
import { STICKER_PACKS } from "@/lib/sticker-data";
import { loadStickerPacksForCharacters, resolveCustomStickerUrl } from "@/lib/custom-sticker-storage";

export type StickerSearchItem = {
  key: string;
  id?: string;
  description?: string;
  assetId?: string;
  name: string;
  /** 自定义贴纸解析出的图片地址（dataUrl / externalUrl） */
  url?: string;
  /** 内置表情的 emoji 兜底显示 */
  emoji?: string;
};

type StickerSearchSuggestProps = {
  sessionId?: string;
  /** 当前输入框的原始文本 */
  query: string;
  /** 会话相关的角色 id（单聊=[contactId]，群聊=participantIds） */
  characterIds: string[];
  /** 发送：与 ChatTextInputBar 的 onSendSticker 一致（name, url?） */
  onSend: (name: string, url?: string, stickerId?: string) => void;
  /** 关闭联想（发送后 / ESC / 失焦由父组件控制，这里只负责发送后收起） */
  onClose: () => void;
};

const DEBOUNCE_MS = 300;
const MAX_RESULTS = 12;

export function StickerSearchSuggest({ query, sessionId, characterIds, onSend, onClose }: StickerSearchSuggestProps) {
  // ── 防抖：输入停止 300ms 后再匹配 ──
  const [debouncedQuery, setDebouncedQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  const customItems = useMemo(() => {
    const canUseCache = characterIds.every(id => {
      const settings = loadChatSettings(id);
      return settings.stickerVision && settings.stickerVisionCache;
    });
    return loadStickerPacksForCharacters(characterIds).flatMap(pack => pack.stickers.map(sticker => {
      const fields = stickerFields(sticker, canUseCache ? sessionId : undefined);
      return {
        key: pack.id + ":" + sticker.id, id: sticker.id, name: sticker.name,
        description: [fields.text, fields.description].filter(Boolean).join(" "),
        url: sticker.externalUrl, assetId: sticker.assetId,
      };
    }));
  }, [characterIds, sessionId]);

  // ── 内置表情包（emoji 兜底） ──
  const builtinItems = useMemo<StickerSearchItem[]>(
    () =>
      STICKER_PACKS.flatMap((pack) =>
        pack.stickers.map((sticker) => ({ key: `builtin:${sticker.name}`, id: `builtin:${sticker.name}`, name: sticker.name, emoji: sticker.emoji })),
      ),
    [],
  );

  // ── 模糊匹配 + 排序（名称优先，再匹配说明；同名不同图独立显示） ──
  const matches = useMemo<StickerSearchItem[]>(() => {
    const q = debouncedQuery.toLowerCase();
    if (!q) return [];
    const rank = (name: string): number => {
      const n = name.toLowerCase();
      if (n === q) return 0;
      if (n.startsWith(q)) return 1;
      if (n.includes(q)) return 2;
      return -1;
    };
    const items: StickerSearchItem[] = [...customItems, ...builtinItems];
    const scored = items.map(item => {
        const order = rank(item.name);
        return { item, rank: order < 0 && item.description?.toLowerCase().includes(q) ? 3 : order };
      })
      .filter((entry) => entry.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.item.name.length - b.item.name.length);
    return scored.slice(0, MAX_RESULTS).map(entry => entry.item);
  }, [debouncedQuery, builtinItems, customItems]);

  const [results, setResults] = useState<StickerSearchItem[]>([]);
  useEffect(() => {
    let active = true;
    setResults([]);
    Promise.all(matches.map(async item => {
      if (!item.assetId) return item;
      const url = await resolveCustomStickerUrl(item.assetId).catch(() => null);
      return url ? { ...item, url } : null;
    })).then(items => {
      if (active) setResults(items.filter((item): item is StickerSearchItem => item !== null));
    });
    return () => { active = false; };
  }, [matches]);

  if (!debouncedQuery || debouncedQuery !== query.trim() || results.length === 0) return null;

  return (
    <div
      className="sticker-search-suggest"
      style={{ position: "absolute", left: 0, right: 0, bottom: "100%", zIndex: 60, marginBottom: 6 }}
      // 阻止 mousedown 默认行为：点击列表项时不触发 textarea 失焦，避免列表在 click 前被 blur 关掉
      onMouseDown={(event) => event.preventDefault()}
    >
      <div
        className="flex items-stretch gap-1.5 overflow-x-auto px-2.5 py-2 rounded-2xl hide-scrollbar"
        style={{
          background: "color-mix(in srgb, var(--c-card) 96%, transparent)",
          border: "1px solid var(--c-card-border)",
          boxShadow: "0 8px 28px rgba(0,0,0,0.12)",
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
          maxWidth: "100%",
        }}
      >
        {results.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => {
              onSend(item.name, item.url, item.id);
              onClose();
            }}
            className="shrink-0 flex flex-col items-center gap-1 px-2 py-1.5 rounded-xl bg-transparent border-none cursor-pointer transition-transform active:scale-95"
            style={{ minWidth: 52 }}
            title={item.description || item.name}
          >
            <span className="w-10 h-10 flex items-center justify-center overflow-hidden">
              {item.url ? (
                <img src={item.url} alt={item.name} className="w-10 h-10 object-contain" draggable={false} />
              ) : item.emoji ? (
                <span className="text-[26px] leading-none">{item.emoji}</span>
              ) : (
                <span className="ts-10 text-[var(--c-text)] w-full text-center truncate">{item.name}</span>
              )}
            </span>
            <span className="ts-10 text-[var(--c-text)] opacity-75 max-w-[72px] truncate leading-tight">{item.name}</span>
            {item.description && <span className="ts-10 text-[var(--c-text)] max-w-[72px] truncate">{item.description}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
