import { bindings, targets, syncNote } from "./sync";
import { useState, useEffect } from "react";
import { chatDb } from "@/lib/chat-db";
import { loadChatSessions } from "@/lib/chat-storage";
import { loadMemoryConfig, saveMemoryConfig } from "@/lib/memory-storage";
import { failures, organize, type LocalNote } from "./local";

export function LocalPanel({ characterId }: { characterId: string }) {
  const sessions = loadChatSessions().filter((s) =>
    s.isGroup ? s.participantIds?.includes(characterId) && !s.isSpectator : s.contactId === characterId,
  );
  const [term, setTerm] = useState("");
  const [target, setTarget] = useState(() => bindings.load()[characterId] || "");
  const [chosen, choose] = useState("");
  const id = sessions.find((s) => s.id === chosen)?.id || sessions[0]?.id;
  const [auto, setAuto] = useState(loadMemoryConfig);
  const [rows, setRows] = useState<LocalNote[]>([]);
  const [count, setCount] = useState(0);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(20);
  async function refresh(action?: () => Promise<unknown>, size = limit, query = term) {
    if (!id) return;
    try {
      await action?.();
      setCount(await chatDb.noteQueue.where("sessionId").equals(id).count());
      setRows(
        await chatDb.localNotes
          .where("[sessionId+at]")
          .between([id, ""], [id, "\uffff"])
          .reverse()
          .filter((n) => n.text.toLowerCase().includes(query.trim().toLowerCase()))
          .limit(size)
          .toArray(),
      );
      setError(failures.get(id) || "");
    } catch (err) {
      setError(String(err));
    }
  }
  useEffect(() => {
    void refresh();
  }, [id]);
  function configure(patch: Partial<typeof auto>) {
    const config = { ...auto, ...patch };
    saveMemoryConfig(config);
    setAuto(config);
  }
  return (
    <details
      className="rounded-2xl bg-black/5 p-3 text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open) void refresh();
      }}
    >
      <summary>本地记忆区 · 离线摘录</summary>
      <div className="space-y-3 pt-3">
        <label>
          <input
            type="checkbox"
            checked={auto.autoSummarizeEnabled}
            onChange={(e) => configure({ autoSummarizeEnabled: e.target.checked })}
          />{" "}
          全局自动整理，每
          <input
            className="w-14 text-center"
            type="number"
            min="1"
            max="500"
            value={auto.summarizationEventInterval}
            onChange={(e) =>
              configure({
                summarizationEventInterval: Math.max(1, Math.min(500, Math.floor(+e.target.value))),
              })
            }
          />
          条提取重点原话
        </label>
        <p>只在本机保存。关闭后停止自动整理，已有摘录仍可回读。</p>
        {sessions.map((s) => (
          <button
            key={s.id}
            className="rounded-full px-3 py-1 mr-2 bg-white/60"
            aria-pressed={s.id === id}
            onClick={() => {
              choose(s.id);
              setRows([]);
              setCount(0);
              setError("");
              setLimit(20);
            }}
          >
            {id === s.id ? "✓ " : ""}
            {s.groupName || "私聊"}
          </button>
        ))}
        <div className="flex gap-2">
          <input
            className="min-w-0 flex-1 rounded-lg p-2"
            placeholder="搜索本会话记忆"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          <button onClick={() => refresh()}>查找</button>
        </div>
        {sessions.find((s) => s.id === id && !s.isGroup) && (
          <details>
            <summary>私聊黑匣子同步 · {target ? "已选目标" : "本机保存"}</summary>
            <p>
              只列出已发现 record_memory
              的记忆服务。确认角色凭据匹配后选择。服务开启自动存总结且无需确认时，新摘录会自动上传。删除本地记录不会删除远端。
            </p>
            <select
              value={target}
              onChange={(e) => {
                const value = e.target.value;
                if (value && !confirm("允许将当前角色的新私聊摘录同步到该服务？请核对目标身份。")) return;
                bindings.update((map) => ({ ...map, [characterId]: value }));
                setTarget(value);
              }}
            >
              <option value="">只保存在本机</option>
              {targets(characterId).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </details>
        )}
        {id ? (
          <div className="flex justify-between">
            <span>待整理 {count} 条</span>
            <button onClick={() => refresh()}>刷新</button>
            <button onClick={() => refresh(() => organize(id, true))}>立即整理</button>
          </div>
        ) : (
          <p>暂无会话</p>
        )}
        {error && <p role="alert">{error}</p>}
        {rows
          .filter((n) => n.sessionId === id)
          .map((n) => (
            <article key={n.id} className="rounded-xl p-3 bg-white/70">
              <small>
                {new Date(n.at).toLocaleString()} · {n.disabled ? "停用" : "启用"}
              </small>
              <p className="whitespace-pre-wrap break-words my-2">{n.text}</p>
              {n.receipt ? (
                <small>已同步 · {n.receipt}</small>
              ) : (
                target &&
                !n.disabled &&
                sessions.some((s) => s.id === id && !s.isGroup) && (
                  <button
                    onClick={() => {
                      if (confirm("将本条摘录上传到选中的黑匣子？")) void refresh(() => syncNote(n, true));
                    }}
                  >
                    {n.syncError || "本地"} · 同步本条
                  </button>
                )
              )}
              <details>
                <summary>来源 · {n.sources.length} 条</summary>
                <small className="break-all">{n.sources.join(" / ")}</small>
              </details>
              <div className="flex justify-between mt-2">
                <button
                  onClick={() => {
                    const text = prompt("编辑记忆", n.text)?.trim();
                    if (text)
                      void refresh(() =>
                        chatDb.localNotes.update(n.id, {
                          text,
                          revision: (n.revision || 0) + 1,
                          receipt: "",
                          syncError: "",
                        }),
                      );
                  }}
                >
                  编辑
                </button>
                <button
                  onClick={() => refresh(() => chatDb.localNotes.update(n.id, { disabled: !n.disabled }))}
                >
                  {n.disabled ? "恢复" : "暂停回读"}
                </button>
                <button
                  onClick={() => {
                    if (confirm("删除本条摘录？原聊天不会删除。"))
                      void refresh(() => chatDb.localNotes.delete(n.id));
                  }}
                >
                  删除
                </button>
              </div>
            </article>
          ))}
        {rows.length === limit && (
          <button
            onClick={() => {
              setLimit(limit + 20);
              void refresh(undefined, limit + 20);
            }}
          >
            更多
          </button>
        )}
      </div>
    </details>
  );
}
