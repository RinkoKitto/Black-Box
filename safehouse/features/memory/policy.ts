import type { McpServerConfig } from "@/lib/settings-types";

const userOnly = new Set(["ingest_raw", "import_bundle", "export_bundle"]);
export function allowModelTool(server: McpServerConfig, name: string) {
  if (userOnly.has(name)) return false;
  if (name === "search_memory" || name === "read_memory") return server.cloudMemorySearch === true;
  if (name === "record_memory") return server.cloudMemoryWrite === true;
  return server.mode !== "memory";
}

export function actorArguments(args: Record<string, unknown>, characterId: string, userId: string) {
  return { ...args, _actor: { characterId, userId } };
}
