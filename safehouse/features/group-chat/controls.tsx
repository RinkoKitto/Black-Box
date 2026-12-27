import { useState } from "react";
import { loadChatSessions, saveChatSessions, type ChatSession } from "@/lib/chat-storage";

export function GroupControls({ sessionId }: { sessionId?: string }) {
  const [, refresh] = useState(0);
  const groups = loadChatSessions().filter((s) => s.isGroup && (!sessionId || s.id === sessionId));
  if (!groups.length) return null;
  function patch(id: string, change: (s: ChatSession) => Partial<ChatSession>) {
    const sessions = loadChatSessions();
    saveChatSessions(sessions.map((s) => (s.id === id ? { ...s, ...change(s) } : s)));
    refresh((t) => t + 1);
  }
  return (
    <div className="p-4 space-y-3 text-sm">
      {!sessionId && <strong>群聊主动消息 · 本机调度</strong>}
      {groups.map((s) => {
        const cfg = s.groupAutoChat;
        const min = cfg?.minMinutes ?? 8;
        const max = cfg?.maxMinutes ?? 30;
        const update = (data: Partial<NonNullable<ChatSession["groupAutoChat"]>>) =>
          patch(s.id, (current) => {
            const next = { ...current.groupAutoChat, ...data };
            next.nextFireAt = next.enabled ? Date.now() + 60000 * (next.minMinutes ?? 8) : undefined;
            return { groupAutoChat: next };
          });
        return (
          <section key={s.id} className="rounded-2xl bg-black/[.035] p-3 space-y-3">
            <label className="flex justify-between gap-2">
              {sessionId ? "群成员自由发言" : s.groupName || "群聊"}
              <input
                type="checkbox"
                checked={!!cfg?.enabled}
                onChange={(e) => update({ enabled: e.target.checked })}
              />
            </label>
            {cfg?.enabled && (
              <div>
                间隔
                <input
                  aria-label="最短分钟"
                  type="number"
                  min={1}
                  max={1440}
                  value={min}
                  className="w-14 text-center"
                  onChange={(e) => {
                    const v = Math.min(1440, Math.max(1, Math.floor(+e.target.value)));
                    update({ minMinutes: v, maxMinutes: Math.max(max, v) });
                  }}
                />{" "}
                至
                <input
                  aria-label="最长分钟"
                  type="number"
                  min={min}
                  max={1440}
                  value={max}
                  className="w-14 text-center"
                  onChange={(e) =>
                    update({ maxMinutes: Math.min(1440, Math.max(min, Math.floor(+e.target.value))) })
                  }
                />
                分钟
              </div>
            )}
            {!s.isSpectator &&
              (
                [
                  ["toPrivate", "群成员可主动私聊我"],
                  ["toGroup", "允许从私聊到本群发言"],
                  ["shareMemory", "双向共享记忆（本群成员将看到私聊摘录）"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex justify-between gap-3">
                  {label}
                  <input
                    type="checkbox"
                    checked={!!s.groupLinks?.[key]}
                    onChange={(e) =>
                      patch(s.id, (current) => ({
                        groupLinks: { ...current.groupLinks, [key]: e.target.checked },
                      }))
                    }
                  />
                </label>
              ))}
          </section>
        );
      })}
    </div>
  );
}
