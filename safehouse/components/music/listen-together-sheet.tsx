"use client";

import { useMemo, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import {
  getCharacterWorldGroupId,
  loadCharacterWorldGroups,
} from "@/lib/character-world-storage";
import {
  formatListenDuration,
  getCharacterListenTotalSec,
} from "@/lib/listen-together";

export function ListenTogetherSheet({
  open,
  activeCharacterId,
  onSelect,
  onClose,
}: {
  open: boolean;
  activeCharacterId: string | null;
  onSelect: (characterId: string) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");

  const characters = useMemo(() => (open ? loadCharacters() : []), [open]);
  const worldGroups = useMemo(() => (open ? loadCharacterWorldGroups() : []), [open]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return characters.filter(c => {
      if (groupFilter !== "all" && getCharacterWorldGroupId(c.id) !== groupFilter) {
        return false;
      }
      if (q && !c.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [characters, search, groupFilter]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-xs flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[430px] rounded-t-3xl bg-[#18181b]/95 text-white border-t border-white/10 px-4 pt-3 pb-6 max-h-[75vh] flex flex-col shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full bg-white/25 mx-auto mb-3" />
        <div className="flex items-center justify-between mb-3">
          <div className="w-7" />
          <h3 className="text-[15px] font-semibold tracking-wide">选择一起听的角色</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full flex items-center justify-center text-white/60 hover:text-white"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 搜索框 */}
        <div className="relative mb-2.5">
          <Search className="w-4 h-4 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="搜索角色"
            className="w-full rounded-xl bg-white/10 border border-white/10 pl-9 pr-3 py-2 text-[13px] text-white placeholder:text-white/40 outline-none"
          />
        </div>

        {/* 分组筛选胶囊 */}
        <div className="flex gap-1.5 overflow-x-auto pb-2 mb-1">
          <button
            type="button"
            onClick={() => setGroupFilter("all")}
            className={`px-3 py-1 rounded-full text-[12px] shrink-0 transition ${
              groupFilter === "all"
                ? "bg-white/20 text-white font-medium"
                : "bg-white/5 text-white/60"
            }`}
          >
            全部 {characters.length}
          </button>
          {worldGroups.map(g => (
            <button
              key={g.id}
              type="button"
              onClick={() => setGroupFilter(g.id)}
              className={`px-3 py-1 rounded-full text-[12px] shrink-0 transition ${
                groupFilter === g.id
                  ? "bg-white/20 text-white font-medium"
                  : "bg-white/5 text-white/60"
              }`}
            >
              {g.name}
            </button>
          ))}
        </div>

        {/* 角色列表 */}
        <div className="flex-1 overflow-y-auto divide-y divide-white/5">
          {filtered.map(ch => {
            const totalSec = getCharacterListenTotalSec(ch.id);
            const active = activeCharacterId === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  onSelect(ch.id);
                  onClose();
                }}
                className="w-full flex items-center gap-3 py-3 text-left hover:bg-white/5 px-1 rounded-xl transition"
              >
                <div className="w-11 h-11 rounded-full bg-white/10 overflow-hidden shrink-0 flex items-center justify-center text-[15px] font-bold text-white/80 ring-1 ring-white/15">
                  {ch.avatar ? (
                    <img src={ch.avatar} alt={ch.name} className="w-full h-full object-cover" />
                  ) : (
                    ch.name.slice(0, 1)
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-semibold text-white truncate">{ch.name}</div>
                </div>
                {totalSec > 0 && (
                  <span className="text-[12px] text-white/55 shrink-0">
                    累计{formatListenDuration(totalSec)}
                  </span>
                )}
                {active && (
                  <span className="w-5 h-5 rounded-full bg-rose-500 text-white flex items-center justify-center shrink-0">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="py-10 text-center text-[13px] text-white/45">没有找到角色</div>
          )}
        </div>
      </div>
    </div>
  );
}
