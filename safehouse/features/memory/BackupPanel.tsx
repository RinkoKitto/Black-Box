import { useEffect, useRef, useState } from "react";
import { createKvStore } from "@/lib/core/kv-store";
import type { MemoryEntry } from "@/lib/memory-types";
import { backupTargets, planUpload, upload, type Range } from "./backup";

const history = createKvStore<Record<string, string>>("palace-exports-v1", {});
export function markExport(id: string) {
  history.update((all) => ({ ...all, [id]: new Date().toLocaleString() }));
  window.dispatchEvent(new Event("palace-exported"));
}

type Props = {
  characterId: string;
  characterName?: string;
  entries: MemoryEntry[];
  refresh: () => void | Promise<void>;
};
export function BackupPanel({ characterId, characterName, entries, refresh }: Props) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [range, setRange] = useState<Range>("all");
  const [date, setDate] = useState("");
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof planUpload>>>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [last, setLast] = useState(history.load()[characterId]);
  const [storage, setStorage] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const notify = () => setLast(history.load()[characterId]);
    window.addEventListener("palace-exported", notify);
    return () => {
      controller.current?.abort();
      window.removeEventListener("palace-exported", notify);
    };
  }, [characterId]);
  useEffect(() => {
    void navigator.storage
      ?.estimate?.()
      .then(({ usage = 0, quota = 0 }) => {
        const mb = (n: number) => (n / 1048576).toFixed(1);
        setStorage(
          `本机已用 ${mb(usage)} MB / ${mb(quota)} MB` +
            (quota && usage >= quota * 0.8 ? " · 空间紧张，请尽快导出备份" : ""),
        );
      })
      .catch(() => setStorage("无法读取存储容量"));
  }, [entries]);
  useEffect(() => {
    let live = true;
    setPlan([]);
    if (open && !busy)
      void planUpload(entries, characterId, target, range, date)
        .then((rows) => {
          if (live) setPlan(rows);
        })
        .catch((e) => {
          if (live) setError(String(e));
        });
    return () => {
      live = false;
    };
  }, [entries, characterId, target, range, date, open, busy]);
  async function start() {
    if (
      controller.current ||
      !plan.length ||
      !confirm(`将向所选服务上传 ${plan.length} 条记忆，包含版本、关联及来源编号。继续吗？`)
    )
      return;
    const work = new AbortController();
    controller.current = work;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      await upload(plan, characterId, target, work.signal, setStatus, characterName);
    } catch (err) {
      setError(work.signal.aborted ? "已停止，可继续上传" : String(err));
    } finally {
      try {
        await refresh();
      } catch {
        setError("请重新打开记忆宫殿以刷新回执");
      }
      controller.current = null;
      setBusy(false);
    }
  }
  return (
    <section className="rounded-2xl bg-white/80 p-4 space-y-2 text-xs">
      <strong>本地记忆与备份</strong>
      <p>本机保存与召回，云端仅按需备份。{storage}</p>
      <p>上次发起导出 · {last || "尚未导出"}</p>
      <button
        className="rounded-full bg-slate-900 text-white px-4 py-2"
        onClick={() => setOpen(!open)}
        disabled={busy}
      >
        {open ? "收起" : "上传到云端"}
      </button>
      {open && (
        <>
          <fieldset disabled={busy} className="grid gap-2">
            <select
              className="p-2 rounded-xl"
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                setStatus("");
                setError("");
              }}
            >
              <option value="">选择已发现 import_bundle 的记忆服务</option>
              {backupTargets(characterId).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <p>请单独配置 raw 凭据并核对角色。仅直连，已备份且未变化的记录自动跳过。</p>
            <select
              className="p-2 rounded-xl"
              value={range}
              onChange={(e) => setRange(e.target.value as Range)}
            >
              <option value="all">全部（含修改）</option>
              <option value="new">仅新增</option>
              <option value="since">自指定日期更新</option>
            </select>
            {range === "since" && (
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            )}
            <button
              disabled={!plan.length}
              className="bg-slate-900 text-white rounded-xl py-2 disabled:opacity-50"
              onClick={start}
            >
              {busy
                ? "上传中…"
                : !target
                  ? "请先选择目标"
                  : range === "since" && !date
                    ? "请选择日期"
                    : plan.length
                      ? (error ? "重试上传 " : "确认上传 ") + plan.length + " 条"
                      : "没有待上传的记忆"}
            </button>
          </fieldset>
          {busy && <button onClick={() => controller.current?.abort()}>停止上传</button>}
          <p role="status">{status}</p>
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
