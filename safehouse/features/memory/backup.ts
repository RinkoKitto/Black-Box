import type { MemoryEntry } from "@/lib/memory-types";
import { buildBlackBoxBundle, type BlackBoxExportRecord } from "@/lib/memory-palace/transfer";
import { loadMcpServers } from "@/lib/tool-storage";
import { executeMcpTool } from "@/lib/tools/mcp-client";
import { saveUploadReceipt } from "@/lib/memory-storage";
import { isAppToolEffectAllowed } from "@/lib/core/app-permissions";

export function backupTargets(actor: string) {
  return loadMcpServers().filter(
    (s) =>
      s.enabled &&
      s.connectionType !== "rest" &&
      (s.mode === "memory" || s.mode === "all") &&
      (s.scope !== "characters" || s.allowedCharacterIds?.includes(actor)) &&
      (!s.scenes || s.scenes.includes("online")) &&
      (!s.enabledToolNames || s.enabledToolNames.includes("import_bundle")) &&
      s.discoveredTools?.some((t) => t.name === "import_bundle"),
  );
}
type Row = { entry: MemoryEntry; record: BlackBoxExportRecord; digest: string };
export type Range = "all" | "new" | "since";
const bytes = new TextEncoder();

export async function planUpload(
  entries: MemoryEntry[],
  actor: string,
  target: string,
  range: Range,
  date: string,
) {
  const rows: Row[] = [];
  if (!actor || !target || (range === "since" && !date)) return rows;
  if (!globalThis.crypto?.subtle) throw Error("请在 HTTPS 或本机安全环境中使用上传功能");
  const since = new Date(date + "T00:00:00").getTime();
  const selected = entries.filter(
    (e) => e.characterId === actor && (range !== "since" || Date.parse(e.updatedAt || e.createdAt) >= since),
  );
  const bundle = buildBlackBoxBundle({ characterId: actor, characterName: "", entries: selected });
  for (let i = 0; i < selected.length; i++) {
    const entry = selected[i],
      record = bundle.records[i];
    const data = bytes.encode(JSON.stringify(record));
    const hash = await crypto.subtle.digest("SHA-256", data);
    const digest = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
    const same = entry.metadata?.uploadTarget === target;
    if (same && (entry.metadata?.uploadedDigest === digest || (range === "new" && entry.metadata?.remoteId)))
      continue;
    rows.push({ entry, record, digest });
  }
  return rows;
}

export function* batches(rows: Row[], characterId: string, characterName = characterId) {
  for (let cursor = 0; cursor < rows.length;) {
    const records: BlackBoxExportRecord[] = [];
    const args = { schema: "safehouse-blackbox-v1", characterId, characterName, cursor, records };
    let size = bytes.encode(JSON.stringify(args)).length;
    for (const row of rows.slice(cursor, cursor + 100)) {
      size += bytes.encode(JSON.stringify(row.record)).length + (records.length ? 1 : 0);
      if (size > 200 * 1024) break;
      records.push(row.record);
    }
    if (!records.length) throw Error("第 " + (cursor + 1) + " 条记录超过 200 KiB，请先导出文件备份");
    yield args;
    cursor += records.length;
  }
}

export async function upload(
  rows: Row[],
  actor: string,
  target: string,
  signal: AbortSignal,
  progress: (msg: string) => void,
  characterName = actor,
) {
  let added = 0,
    updated = 0,
    skipped = 0,
    locked = 0;
  for (const args of batches(rows, actor, characterName)) {
    const server = backupTargets(actor).find((s) => s.id === target);
    if (!server || !isAppToolEffectAllowed("memory", "write", actor)) throw Error("上传目标或写入权限已关闭");
    if (signal.aborted) throw Error("上传已停止");
    const result = await executeMcpTool(
      { ...server, cacheResult: false, directFetch: true },
      "import_bundle",
      args,
      signal,
    );
    if (!result.success) throw Error(result.error || "上传失败");
    const reply = JSON.parse(result.data || "{}");
    const counts = [reply.added, reply.updated, reply.skipped];
    if (
      !Array.isArray(reply.mapping) ||
      reply.mapping.length !== args.records.length ||
      !counts.every((n) => Number.isSafeInteger(n) && n >= 0) ||
      counts.reduce((a, b) => a + b, 0) !== args.records.length ||
      reply.next_cursor !== args.cursor + args.records.length ||
      args.records.some(
        (item, i) => reply.mapping[i]?.local_id !== item.id || !/^mem-\d+$/.test(reply.mapping[i]?.memory_id),
      )
    )
      throw Error("未收到完整上传回执");
    for (const [i, receipt] of reply.mapping.entries()) {
      const row = rows[args.cursor + i];
      if (receipt.locked) {
        locked++;
        continue;
      }
      await saveUploadReceipt(row.entry, {
        remoteId: receipt.memory_id,
        uploadedDigest: row.digest,
        uploadTarget: target,
        lastUploadedAt: new Date().toISOString(),
      });
    }
    added += reply.added;
    updated += reply.updated;
    skipped += reply.skipped;
    progress(
      `${reply.next_cursor}/${rows.length} · 新增 ${added}，更新 ${updated}，跳过 ${skipped}（锁定 ${locked}）`,
    );
  }
}
