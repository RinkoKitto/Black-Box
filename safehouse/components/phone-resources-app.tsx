"use client";

import { useCallback, useEffect, useState } from "react";
import { MemoryPalacePanel } from "./memory/memory-palace-panel";
import { loadCharacters } from "@/lib/character-storage";
import { loadMemoryEntries } from "@/lib/memory-storage";
import type { MemoryEntry } from "@/lib/memory-types";
import { PageShell } from "./ui/page-shell";

// 保留类型导出以兼容外部调用方，点击直接进入黑匣子记忆宫殿。
export type ResourceSubPage = "main" | "memory" | "vn_assets";

export function PhoneResourcesApp({
  onClose,
  onNotice,
}: {
  onClose: () => void;
  onNotice?: (msg: string) => void;
  initialPage?: ResourceSubPage;
}) {
  const [characters] = useState(() => loadCharacters());
  const [selectedCharId, setSelectedCharId] = useState<string>(() => {
    const chars = loadCharacters();
    return chars.length === 1 ? chars[0].id : "";
  });
  const [stored, setEntries] = useState<MemoryEntry[]>([]);

  const entries = stored.filter(entry => entry.characterId === selectedCharId);
  const selectedChar = characters.find((c) => c.id === selectedCharId) ?? null;

  const reloadEntries = useCallback(async () => {
    if (!selectedCharId) {
      setEntries([]);
      return;
    }
    const list = await loadMemoryEntries(selectedCharId).catch(error=>{console.warn("[Memory] 读取失败",error);onNotice?.("记忆宫殿读取失败，请检查设备存储");return []});
    setEntries(list);
  }, [selectedCharId]);

  useEffect(() => {
    void reloadEntries();
  }, [reloadEntries]);

  const handleBack = () => {
    if (selectedCharId && characters.length > 1) {
      setSelectedCharId("");
    } else {
      onClose();
    }
  };

  const title = selectedChar ? `${selectedChar.name} · 黑匣子` : "黑匣子";

  return (
    <PageShell title={title} onBack={handleBack}>
      <div className="flex-1 relative" style={{ overflowY: "auto", padding: "12px" }}>
        {!selectedCharId ? (
          <div className="flex flex-col gap-2">
            {characters.length === 0 ? (
              <div style={{ padding: "24px", textAlign: "center", opacity: 0.7 }}>
                还没有角色，先去「档案」创建一个角色吧。
              </div>
            ) : (
              characters.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCharId(c.id)}
                  className="glass-card"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "14px 16px",
                    borderRadius: "14px",
                    textAlign: "left",
                    width: "100%",
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{c.name}</span>
                  <span style={{ fontSize: "12px", opacity: 0.65 }}>进入记忆宫殿 →</span>
                </button>
              ))
            )}
          </div>
        ) : (
          <MemoryPalacePanel key={selectedCharId}
            characterId={selectedCharId}
            characterName={selectedChar?.name}
            entries={entries}
            onEntriesChanged={reloadEntries}
            onNotify={onNotice}
          />
        )}
      </div>
    </PageShell>
  );
}
