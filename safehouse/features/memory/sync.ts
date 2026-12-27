import { chatDb } from "@/lib/chat-db";
import { loadMcpServers } from "@/lib/tool-storage";
import { executeMcpTool } from "@/lib/tools/mcp-client";
import { isAppToolEffectAllowed } from "@/lib/core/app-permissions";
import { createKvStore } from "@/lib/core/kv-store";
import { eligible, type LocalNote } from "./local";

export const bindings = createKvStore<Record<string, string>>("local-memory-targets-v1", {});
export function targets(actor: string) {
  return loadMcpServers().filter(
    (s) =>
      s.enabled &&
      s.connectionType !== "rest" &&
      (s.mode === "memory" || s.mode === "all") &&
      (!s.scenes || s.scenes.includes("online")) &&
      (s.scope !== "characters" || s.allowedCharacterIds?.includes(actor)) &&
      (!s.enabledToolNames || s.enabledToolNames.includes("record_memory")) &&
      s.discoveredTools?.some((t) => t.name === "record_memory"),
  );
}

const running = new Set<string>();
export async function syncNote(note: LocalNote, manual = false) {
  if (!manual || running.has(note.id) || note.receipt || note.disabled) return;
  running.add(note.id);
  const update = async (patch: Partial<LocalNote>) => {
    await chatDb.localNotes
      .where("id")
      .equals(note.id)
      .and((n) => n.revision === note.revision)
      .modify(patch);
  };
  try {
    const scope = await chatDb.sessions.get(note.sessionId);
    if (
      !scope ||
      scope.isGroup ||
      scope.isBlacklisted ||
      ("isIsolatedBranch" in scope && scope.isIsolatedBranch)
    )
      return;
    const actor = scope.contactId;
    const dest = bindings.load()[actor];
    if (!dest) return;
    const server = targets(actor).find((t) => t.id === dest);
    if (!server || !isAppToolEffectAllowed("memory", "write", actor)) throw Error("目标不可用或写入未授权");
    const current = await chatDb.localNotes.get(note.id);
    if (!current || current.disabled || current.receipt || note.revision !== current.revision) return;
    const rows = await chatDb.messages.bulkGet(note.sources);
    if (!rows.every((m) => m?.sessionId === scope.id && eligible(m))) throw Error("来源已删除或撤回");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const result = await executeMcpTool(
        { ...server, cacheResult: false },
        "record_memory",
        {
          ...(server.injectActor ? { _actor: { characterId: actor } } : {}),
          text: note.text,
          request_id: note.id + "-" + (note.revision || 0),
        },
        ctrl.signal,
      );
      if (!result.success) throw Error("MCP 请求失败，请检查连接和授权");
      const receipt = JSON.parse(result.data || "{}").id;
      if (typeof receipt !== "string" || !receipt) throw Error("黑匣子未返回记忆 ID");
      await update({ receipt, syncError: "" });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    await update({
      syncError: err instanceof Error && !(err instanceof SyntaxError) ? err.message : "无法确认黑匣子回执",
    });
  } finally {
    running.delete(note.id);
  }
}
