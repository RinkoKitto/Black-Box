// features/memory/tools.ts
// Pluggable AI tools for Black Box / Safehouse long-term memory (`写入记忆`, `检索记忆`, `整理记忆`).
// Registered via `lib/core/tool-registry.ts` with `writesMainlineMemory: true` on mutating tools
// so IF-line / readonly isolation is enforced at the registry boundary.

import {
  registerToolHandler,
  isMainlineMemoryWriteBlocked,
  type RegisteredToolEntry,
  type RegisteredToolResult,
} from "@/lib/core/tool-registry";
import {
  MEMORY_MANAGE_CAPABILITY_ID,
  MEMORY_WRITE_CAPABILITY_ID,
  getInternalCapability,
} from "@/lib/internal-capability-storage";
import { retrieveMemoriesForPrompt } from "@/lib/memory-service";
import { loadMemoryConfig, loadMemoryEntriesByType, saveMemoryEntry } from "@/lib/memory-storage";
import type { MemoryEntry } from "@/lib/memory-types";
import {
  cleanToolString,
  truncate,
  type MemoryWriteRequest,
  type ToolResult,
} from "@/lib/tools/tool-shared";

function clampImportance(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return 0.8;
  return Math.max(0, Math.min(1, parsed));
}

function numberArg(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function normalizeMemoryContent(text: string): string {
  return text
    .toLowerCase()
    .replace(/[，。！？；：、,.!?:;\s]+/g, "")
    .trim();
}

async function isDuplicateLongTermMemory(characterId: string, content: string): Promise<boolean> {
  const entries = await loadMemoryEntriesByType(characterId, "long_term");
  const recent = entries.slice(-20);
  const normalized = normalizeMemoryContent(content);
  return recent.some((entry) => normalizeMemoryContent(entry.content) === normalized);
}

export async function persistMemoryWriteRequest(
  request: MemoryWriteRequest,
  options?: { approvedByUser?: boolean },
): Promise<ToolResult> {
  const duplicate = await isDuplicateLongTermMemory(request.characterId, request.content);
  if (duplicate) {
    return {
      name: "写入记忆",
      success: true,
      data: "这条长期记忆已存在，未重复写入。",
      continueConversation: false,
      persistToHistory: false,
      userNotice: "这条记忆已存在，未重复写入",
    };
  }

  const now = new Date().toISOString();
  const entry: MemoryEntry = {
    id: `mem_lt_manual_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    characterId: request.characterId,
    sourceApp: "chat",
    type: "long_term",
    content: request.content,
    importance: request.importance,
    createdAt: now,
    updatedAt: now,
    metadata: {
      origin: "ai_tool",
      sessionId: request.sessionId,
      ...(request.reason ? { reason: request.reason } : {}),
      ...(options?.approvedByUser ? { approvedByUser: true } : {}),
    },
  };

  await saveMemoryEntry(entry);

  return {
    name: "写入记忆",
    success: true,
    data: `记忆写入成功：${request.content}`,
    continueConversation: false,
    persistToHistory: false,
    userNotice: options?.approvedByUser ? "已写入长期记忆" : "已自动写入长期记忆",
  };
}

export async function approveMemoryWriteRequest(request: MemoryWriteRequest): Promise<ToolResult> {
  return persistMemoryWriteRequest(request, { approvedByUser: true });
}

export const MEMORY_TOOLS: RegisteredToolEntry[] = [
  {
    name: "写入记忆",
    ownerFeature: "memory",
    description: "将重要信息写入长期记忆（支持确认模式与去重）",
    effect: "write",
    writesMainlineMemory: true,
    handler: async (call, ctx): Promise<RegisteredToolResult> => {
      if (isMainlineMemoryWriteBlocked(ctx)) {
        return {
          name: "写入记忆",
          success: false,
          error: "当前处于隔离/只读记忆作用域（如 IF 线），程序已拦截写入主线记忆。",
          continueConversation: true,
          persistToHistory: false,
          userNotice: "当前处于隔离模式，已拦截写入主线记忆",
        };
      }

      const capability = getInternalCapability(MEMORY_WRITE_CAPABILITY_ID);
      if (!capability || !capability.enabled || capability.mode === "off") {
        return {
          name: "写入记忆",
          success: false,
          error: "写入记忆能力未启用",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "写入记忆能力未启用",
        };
      }

      if (!ctx.characterId || !ctx.sessionId) {
        return {
          name: "写入记忆",
          success: false,
          error: "当前场景暂不支持写入记忆",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "当前场景暂不支持写入记忆",
        };
      }

      const args = call.arguments ?? {};
      const content = String(args.content ?? "").trim();
      if (!content) {
        return {
          name: "写入记忆",
          success: false,
          error: "缺少 content 参数",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "记忆内容为空，未写入",
        };
      }
      if (content.length > 240) {
        return {
          name: "写入记忆",
          success: false,
          error: "记忆内容过长，请精简后再写入",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "记忆内容过长，未写入",
        };
      }

      const importance = clampImportance(args.importance);
      const reason = String(args.reason ?? "").trim() || undefined;

      const duplicate = await isDuplicateLongTermMemory(ctx.characterId, content);
      if (duplicate) {
        return {
          name: "写入记忆",
          success: true,
          data: "这条长期记忆已存在，未重复写入。",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "这条记忆已存在，未重复写入",
        };
      }

      const request: MemoryWriteRequest = {
        capabilityId: MEMORY_WRITE_CAPABILITY_ID,
        sessionId: ctx.sessionId,
        characterId: ctx.characterId,
        content,
        importance,
        ...(reason ? { reason } : {}),
      };

      if (capability.mode === "confirm") {
        return {
          name: "写入记忆",
          success: true,
          data: "这条记忆需要用户确认后才会写入。",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "对方想记住一件事，等待你确认",
          extra: {
            pendingApproval: true,
            pendingRequest: request,
          },
        };
      }

      const saved = await persistMemoryWriteRequest(request, { approvedByUser: false });
      return {
        name: saved.name,
        success: saved.success,
        data: saved.data,
        error: saved.error,
        userNotice: saved.userNotice || "已写入长期记忆",
        continueConversation: false,
        persistToHistory: false,
      };
    },
  },
  {
    name: "检索记忆",
    ownerFeature: "memory",
    description: "按关键词检索角色长期记忆",
    effect: "read",
    handler: async (call, ctx): Promise<RegisteredToolResult> => {
      const capability = getInternalCapability(MEMORY_MANAGE_CAPABILITY_ID);
      if (!capability || !capability.enabled || capability.mode === "off") {
        return {
          name: "检索记忆",
          success: false,
          error: "记忆管理能力未启用",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "记忆管理能力未启用",
        };
      }
      if (!ctx.characterId) {
        return {
          name: "检索记忆",
          success: false,
          error: "当前场景暂不支持记忆管理动作",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "当前场景暂不支持记忆管理动作",
        };
      }
      const args = call.arguments ?? {};
      const query = cleanToolString(args.query ?? args.q ?? args.keyword, 200);
      if (!query) {
        return {
          name: "检索记忆",
          success: false,
          error: "缺少 query 参数",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "缺少检索内容",
        };
      }
      const limit = numberArg(args.limit, 1, 10, 5);
      const memConfig = loadMemoryConfig();
      const results = await retrieveMemoriesForPrompt(ctx.characterId, query, memConfig, { surface: ctx.isGroup ? "group" : "private" }).catch(
        () => null,
      );
      const top = (results ?? []).slice(0, limit).map((entry) => ({
        kind: entry.kind ?? "summary",
        salience: entry.salience ?? Math.round(entry.importance * 10),
        content: entry.content,
        createdAt: entry.createdAt,
      }));
      return {
        name: "检索记忆",
        success: true,
        data: truncate(JSON.stringify({ query, count: top.length, memories: top })),
        continueConversation: true,
        persistToHistory: true,
        userNotice: "检索了记忆",
      };
    },
  },
  {
    name: "整理记忆",
    ownerFeature: "memory",
    description: "引导前往黑匣子记忆宫殿进行记忆整理",
    effect: "write",
    writesMainlineMemory: true,
    handler: async (): Promise<RegisteredToolResult> => {
      const capability = getInternalCapability(MEMORY_MANAGE_CAPABILITY_ID);
      if (!capability || !capability.enabled || capability.mode === "off") {
        return {
          name: "整理记忆",
          success: false,
          error: "记忆管理能力未启用",
          continueConversation: false,
          persistToHistory: false,
          userNotice: "记忆管理能力未启用",
        };
      }
      return {
        name: "整理记忆",
        success: true,
        data: "旧版自动反思整理器已下线，请前往「黑匣子」记忆宫殿进行第一人称记忆整理。",
        continueConversation: true,
        persistToHistory: true,
        userNotice: "整理了记忆",
      };
    },
  },
];

let memoryToolsRegistered = false;

export function registerMemoryFeatureTools(): void {
  if (memoryToolsRegistered) return;
  memoryToolsRegistered = true;
  for (const entry of MEMORY_TOOLS) {
    registerToolHandler(entry);
  }
}
