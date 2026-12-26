// lib/core/tool-registry.ts
// Pluggable LLM tool handler registry so new features register their own tools
// without growing the legacy 4,300-line tool-executor.ts switch statement.

export interface RegisteredToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type MemoryWriteScope = "main" | "isolated" | "readonly";

/**
 * Declares the side-effect level of a registered AI tool.
 * - "read": pure query, safe to replay on network retry
 * - "write": mutates local/remote state, protected by replay idempotency
 * - "delete": destructive mutation, protected by replay idempotency
 */
export type ToolEffectKind = "read" | "write" | "delete";

export interface RegisteredToolContext {
  characterId: string;
  sessionId?: string;
  isGroup?: boolean;
  /** Per-turn request identifier used for replay / idempotency protection. */
  requestId?: string;
  /** Explicit memory write authorization: only "main" (without isIsolatedBranch) may write mainline memory. */
  memoryWriteScope?: MemoryWriteScope;
  /** Hard isolation flag: when true (e.g. IF-line), tools must NOT write to mainline memory. */
  isIsolatedBranch?: boolean;
}

/**
 * Fail-closed guard for mainline memory writes:
 * requires explicit `memoryWriteScope === "main"` AND `!isIsolatedBranch`.
 * Missing, isolated, readonly, or conflicting scope is always rejected.
 */
export function isMainlineMemoryWriteBlocked(
  ctx?: Pick<RegisteredToolContext, "isIsolatedBranch" | "memoryWriteScope">,
): boolean {
  if (!ctx) return true;
  if (ctx.isIsolatedBranch) return true;
  return ctx.memoryWriteScope !== "main";
}

export interface RegisteredToolResult {
  name: string;
  success: boolean;
  data?: string;
  error?: string;
  continueConversation?: boolean;
  persistToHistory?: boolean;
  userNotice?: string;
}

export type ToolHandler = (
  call: RegisteredToolCall,
  ctx: RegisteredToolContext,
) => Promise<RegisteredToolResult>;

export interface RegisteredToolEntry {
  name: string;
  ownerFeature: string;
  /** Side-effect classification for safety & replay protection (defaults to "read"). */
  effect?: ToolEffectKind;
  /** When true, automatically blocked inside isolated IF-line branches. */
  writesMainlineMemory?: boolean;
  handler: ToolHandler;
}

const toolRegistry = new Map<string, RegisteredToolEntry>();

export function registerToolHandler(entry: RegisteredToolEntry): void {
  toolRegistry.set(entry.name, entry);
}

export function unregisterFeatureTools(ownerFeature: string): void {
  for (const [name, entry] of toolRegistry.entries()) {
    if (entry.ownerFeature === ownerFeature) {
      toolRegistry.delete(name);
    }
  }
}

export function hasRegisteredTool(name: string): boolean {
  return toolRegistry.has(name);
}

export function listRegisteredTools(): RegisteredToolEntry[] {
  return Array.from(toolRegistry.values());
}

export async function executeRegisteredTool(
  call: RegisteredToolCall,
  ctx: RegisteredToolContext,
): Promise<RegisteredToolResult | null> {
  const entry = toolRegistry.get(call.name);
  if (!entry) return null;

  // Program-level hard boundary: isolated branches (IF-line) and readonly scopes can never write mainline memory.
  if (entry.writesMainlineMemory && isMainlineMemoryWriteBlocked(ctx)) {
    return {
      name: call.name,
      success: false,
      error: "当前处于隔离/只读记忆作用域（如 IF 线），程序已拦截写入主线记忆。",
      continueConversation: true,
      persistToHistory: false,
    };
  }

  try {
    return await entry.handler(call, ctx);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      name: call.name,
      success: false,
      error: message,
      continueConversation: false,
      persistToHistory: false,
      userNotice: `${call.name}失败：${message}`,
    };
  }
}
