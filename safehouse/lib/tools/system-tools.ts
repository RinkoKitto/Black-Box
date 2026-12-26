// lib/tools/system-tools.ts
// Pluggable system-level AI tools (local data library, send file, agent computer,
// timed wake, and AI toolbox management) registered into `lib/core/tool-registry.ts`
// so `lib/tool-executor.ts` stays a pure dispatcher / orchestrator.

import {
  agentComputerRequest,
  characterWorkspace,
  isAgentComputerConfigured,
} from "@/lib/agent-computer";
import {
  registerToolHandler,
  type RegisteredToolEntry,
  type RegisteredToolResult,
  type ToolEffectKind,
} from "@/lib/core/tool-registry";
import {
  AGENT_COMPUTER_CAPABILITY_ID,
  LOCAL_DATA_LIBRARY_CAPABILITY_ID,
  SEND_FILE_CAPABILITY_ID,
  TIMED_WAKE_CAPABILITY_ID,
  getInternalCapability,
} from "@/lib/internal-capability-storage";
import {
  inspectLocalDataFields,
  listLocalDataDirectory,
  readLocalDataFile,
  readLocalDataRecord,
  searchLocalDataRecords,
} from "@/lib/local-data-fs";
import { storeMediaBlob } from "@/lib/media-cache-storage";
import { makeTimedWakeId, saveTimedWakeSchedule } from "@/lib/timed-wake-storage";
import { executeToolboxManagementTool } from "@/lib/tools/toolbox-manager";
import {
  cleanToolString,
  optionalStringArg,
  proxyFetch,
  requiredStringArg,
  stringArrayArg,
  stringifyLocalDataResult,
  type MediaAttachment,
} from "@/lib/tools/tool-shared";

function numberArg(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function inferMediaAttachmentType(url: string, title: string): MediaAttachment["type"] {
  const source = `${title} ${url.split(/[?#]/)[0]}`.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(source)) return "image";
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(source)) return "audio";
  if (/\.(mp4|webm|mov|m4v|avi|mkv)$/i.test(source)) return "video";
  return "file";
}

function agentComputerMimeFor(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    mp4: "video/mp4",
    webm: "video/webm",
    txt: "text/plain",
    md: "text/markdown",
    json: "application/json",
    html: "text/html",
  };
  return map[ext] || "application/octet-stream";
}

const LOCAL_DATA_TOOL_NAMES = [
  "列出资料目录",
  "读取资料文件",
  "查看资料字段",
  "搜索资料记录",
  "读取资料记录",
] as const;

const TOOLBOX_TOOL_META: ReadonlyArray<{ name: string; effect: ToolEffectKind }> = [
  { name: "添加REST套件", effect: "write" },
  { name: "更新REST套件", effect: "write" },
  { name: "设置REST套件启用", effect: "write" },
  { name: "删除REST套件", effect: "delete" },
  { name: "添加REST工具", effect: "write" },
  { name: "更新REST工具", effect: "write" },
  { name: "设置REST工具启用", effect: "write" },
  { name: "删除REST工具", effect: "delete" },
  { name: "添加组合工具套件", effect: "write" },
  { name: "更新组合工具套件", effect: "write" },
  { name: "设置组合工具套件启用", effect: "write" },
  { name: "删除组合工具套件", effect: "delete" },
  { name: "添加组合工具", effect: "write" },
  { name: "更新组合工具", effect: "write" },
  { name: "设置组合工具启用", effect: "write" },
  { name: "删除组合工具", effect: "delete" },
];

const LOCAL_DATA_TOOLS: RegisteredToolEntry[] = LOCAL_DATA_TOOL_NAMES.map((toolName) => ({
  name: toolName,
  ownerFeature: "local_data",
  effect: "read",
  handler: async (call): Promise<RegisteredToolResult> => {
    const capability = getInternalCapability(LOCAL_DATA_LIBRARY_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
      return {
        name: call.name,
        success: false,
        error: "本地资料库能力未启用",
        userNotice: "本地资料库能力未启用",
      };
    }

    const args = call.arguments ?? {};
    let data: unknown;
    if (call.name === "列出资料目录") {
      data = await listLocalDataDirectory({
        path: optionalStringArg(args, "path"),
        limit: Number(args.limit),
        offset: Number(args.offset),
      });
    } else if (call.name === "读取资料文件") {
      data = await readLocalDataFile({
        path: requiredStringArg(args, "path"),
        limit: Number(args.limit),
        offset: Number(args.offset),
        fields: stringArrayArg(args, "fields"),
        select: stringArrayArg(args, "select"),
      });
    } else if (call.name === "查看资料字段") {
      data = await inspectLocalDataFields({
        path: requiredStringArg(args, "path"),
        sample: Number(args.sample),
      });
    } else if (call.name === "搜索资料记录") {
      data = await searchLocalDataRecords({
        path: optionalStringArg(args, "path"),
        query: typeof args.query === "string" ? args.query : "",
        limit: Number(args.limit),
        offset: Number(args.offset),
        fields: stringArrayArg(args, "fields"),
        select: stringArrayArg(args, "select"),
      });
    } else {
      data = await readLocalDataRecord({
        path: requiredStringArg(args, "path"),
        key: requiredStringArg(args, "key"),
        fields: stringArrayArg(args, "fields"),
        select: stringArrayArg(args, "select"),
      });
    }

    return {
      name: call.name,
      success: true,
      data: stringifyLocalDataResult(data),
      continueConversation: true,
      persistToHistory: true,
      userNotice: `${call.name}完成`,
    };
  },
}));

const TOOLBOX_TOOLS: RegisteredToolEntry[] = TOOLBOX_TOOL_META.map(({ name, effect }) => ({
  name,
  ownerFeature: "toolbox",
  effect,
  handler: async (call): Promise<RegisteredToolResult> => {
    const res = await executeToolboxManagementTool({
      name: call.name,
      args: call.arguments ?? {},
    });
    return {
      name: res.name,
      success: res.success,
      data: res.data,
      error: res.error,
      continueConversation: res.continueConversation ?? true,
      persistToHistory: res.persistToHistory ?? true,
      userNotice: res.userNotice,
    };
  },
}));

const MAX_GENERATED_FILE_BYTES = 512 * 1024;

function resolveGeneratedFileMeta(filename: string, title: string, content: string): { name: string; mime: string } {
  const looksHtml = /^\s*(<!doctype\s+html|<html[\s>])/i.test(content);
  let name = (filename || title || (looksHtml ? "page.html" : "document.md")).trim();
  name = name.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80) || (looksHtml ? "page.html" : "document.txt");
  if (!/\.[a-z0-9]{1,8}$/i.test(name)) {
    name += looksHtml ? ".html" : ".md";
  }
  const lower = name.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return { name, mime: "text/html;charset=utf-8" };
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return { name, mime: "text/markdown;charset=utf-8" };
  if (lower.endsWith(".json")) return { name, mime: "application/json;charset=utf-8" };
  if (lower.endsWith(".css")) return { name, mime: "text/css;charset=utf-8" };
  if (lower.endsWith(".js") || lower.endsWith(".ts")) return { name, mime: "text/javascript;charset=utf-8" };
  if (lower.endsWith(".csv")) return { name, mime: "text/csv;charset=utf-8" };
  return { name, mime: "text/plain;charset=utf-8" };
}

const SEND_FILE_TOOL: RegisteredToolEntry = {
  name: "发送文件",
  ownerFeature: "system",
  effect: "write",
  handler: async (call): Promise<RegisteredToolResult> => {
    const capability = getInternalCapability(SEND_FILE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
      return {
        name: call.name,
        success: false,
        error: "发送文件能力未启用",
        continueConversation: false,
        persistToHistory: false,
      };
    }

    const args = call.arguments ?? {};
    const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
    const rawContent = typeof args.content === "string" ? args.content : "";
    const rawFilename = typeof args.filename === "string" ? args.filename.trim() : "";
    const fileType = typeof args.type === "string" ? args.type : "";
    const title = typeof args.title === "string" ? args.title.trim() : "";

    // 分支 1：直接生成文档 / HTML / 文本文件
    if (rawContent) {
      const byteSize = new Blob([rawContent]).size;
      if (byteSize > MAX_GENERATED_FILE_BYTES) {
        return { name: call.name, success: false, error: "文件内容超过 512KB 上限", continueConversation: false };
      }
      const { name, mime } = resolveGeneratedFileMeta(rawFilename, title, rawContent);
      const blob = new Blob([rawContent], { type: mime });
      const storedUrl = await storeMediaBlob(blob, mime, "file");
      const attachment: MediaAttachment = {
        type: "file",
        url: storedUrl,
        title: name,
      };
      return {
        name: call.name,
        success: true,
        data: `已生成并发送文件：${name}`,
        continueConversation: true,
        persistToHistory: false,
        extra: { mediaAttachments: [attachment] },
      };
    }

    // 分支 2：发送已有外部 URL 文件
    if (!rawUrl) {
      return { name: call.name, success: false, error: "请提供文件 content 或 url", continueConversation: false };
    }

    const validTypes = ["audio", "image", "video", "file"] as const;
    const resolvedType = validTypes.includes(fileType as (typeof validTypes)[number])
      ? (fileType as (typeof validTypes)[number])
      : inferMediaAttachmentType(rawUrl, title);

    let finalUrl = rawUrl;
    if (/^https?:\/\//.test(rawUrl)) {
      try {
        const res = await proxyFetch(rawUrl, { method: "GET" });
        if (res.status >= 200 && res.status < 300) {
          let blob: Blob;
          try {
            const parsed = JSON.parse(res.text);
            if (parsed._binary && parsed.data) {
              const raw = Uint8Array.from(atob(parsed.data), (c) => c.charCodeAt(0));
              blob = new Blob([raw], { type: parsed.contentType || "application/octet-stream" });
            } else {
              blob = new Blob([res.text], { type: "application/octet-stream" });
            }
          } catch {
            blob = new Blob([res.text], { type: "application/octet-stream" });
          }
          finalUrl = await storeMediaBlob(blob, blob.type, resolvedType);
        }
      } catch {
        // proxy failed — fall back to raw URL
      }
    }

    const attachment: MediaAttachment = {
      type: resolvedType,
      url: finalUrl,
      title: title || undefined,
    };

    return {
      name: call.name,
      success: true,
      data: `文件已发送：${title || rawUrl}`,
      continueConversation: true,
      persistToHistory: false,
      extra: { mediaAttachments: [attachment] },
    };
  },
};

const AGENT_COMPUTER_TOOL: RegisteredToolEntry = {
  name: "角色电脑",
  ownerFeature: "agent_computer",
  effect: "write",
  handler: async (call, ctx): Promise<RegisteredToolResult> => {
    const failed = (error: string, userNotice?: string): RegisteredToolResult => ({
      name: call.name,
      success: false,
      error,
      continueConversation: false,
      persistToHistory: false,
      userNotice,
    });
    const capability = getInternalCapability(AGENT_COMPUTER_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
      return failed("角色电脑能力未启用");
    }
    if (!isAgentComputerConfigured()) return failed("角色电脑尚未连接（设置 → 角色电脑）");
    if (!ctx.characterId) return failed("当前场景暂不支持角色电脑");

    const workspace = characterWorkspace(ctx.characterId);
    const args = call.arguments ?? {};
    const op = String(args.op ?? "").trim();
    const path = String(args.path ?? "").trim();
    const baseName = path.split("/").pop() || path;

    if (op === "write") {
      const content = String(args.content ?? "");
      if (!path) return failed("缺少 path");
      if (!content) return failed("缺少 content");
      await agentComputerRequest("write", workspace, { path, content });
      return {
        name: call.name,
        success: true,
        data: `已写入自己电脑：${path}（${content.length} 字符）`,
        continueConversation: true,
        persistToHistory: false,
        userNotice: `📂 在自己的电脑上写下了《${baseName}》`,
      };
    }
    if (op === "read") {
      if (!path) return failed("缺少 path");
      const data = await agentComputerRequest<{ content: string; truncated: boolean }>(
        "read",
        workspace,
        { path, maxChars: 20000 },
      );
      return {
        name: call.name,
        success: true,
        data: `${path} 的内容：\n${data.content}${data.truncated ? "\n…（已截断）" : ""}`,
        continueConversation: true,
        persistToHistory: false,
      };
    }
    if (op === "list") {
      const data = await agentComputerRequest<{
        entries: Array<{ name: string; dir: boolean }>;
      }>("list", workspace, { path: path || "/" });
      const listing = data.entries.length
        ? data.entries.map((entry) => `${entry.dir ? "[目录]" : "[文件]"} ${entry.name}`).join("\n")
        : "（空目录）";
      return {
        name: call.name,
        success: true,
        data: `${path || "/"} 下：\n${listing}`,
        continueConversation: true,
        persistToHistory: false,
      };
    }
    if (op === "send") {
      if (!path) return failed("缺少 path");
      const data = await agentComputerRequest<{ base64: string }>("read_base64", workspace, {
        path,
      });
      const mime = agentComputerMimeFor(path);
      const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
      const type = inferMediaAttachmentType(path, baseName);
      const url = await storeMediaBlob(new Blob([bytes], { type: mime }), mime, type);
      const attachment: MediaAttachment = { type, url, title: baseName };
      return {
        name: call.name,
        success: true,
        data: `文件已发送：${baseName}`,
        continueConversation: true,
        persistToHistory: false,
        extra: { mediaAttachments: [attachment] },
      };
    }
    if (op === "exec") {
      const command = String(args.command ?? "").trim();
      if (!command) return failed("缺少 command");
      try {
        const data = await agentComputerRequest<{
          exitCode: number;
          stdout: string;
          stderr: string;
        }>("exec", workspace, { command });
        const parts = [`$ ${command}`, `退出码：${data.exitCode}`];
        if (data.stdout) parts.push(`stdout：\n${data.stdout}`);
        if (data.stderr) parts.push(`stderr：\n${data.stderr}`);
        if (!data.stdout && !data.stderr) parts.push("（无输出）");
        return {
          name: call.name,
          success: true,
          data: parts.join("\n"),
          continueConversation: true,
          persistToHistory: false,
          userNotice: "💻 在自己的电脑上运行了一条命令",
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (/shell 不可用|execution backend/i.test(message)) {
          return failed("这台电脑是基础模式（没有 shell），改用 write / read / list 完成吧");
        }
        throw err;
      }
    }
    return failed("op 需为 write / read / list / send / exec 之一");
  },
};

const createTimedWakeEntry = (name: string): RegisteredToolEntry => ({
  name,
  ownerFeature: "timed_wake",
  effect: "write",
  handler: async (call, ctx): Promise<RegisteredToolResult> => {
    const capability = getInternalCapability(TIMED_WAKE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
      return {
        name: "稍后主动联系",
        success: false,
        error: "稍后主动联系能力未启用",
        userNotice: "稍后主动联系能力未启用",
      };
    }

    if (!ctx.sessionId || !ctx.characterId || ctx.isGroup) {
      return {
        name: "稍后主动联系",
        success: false,
        error: "当前场景暂不支持稍后主动联系",
        userNotice: "当前场景暂不支持稍后主动联系",
      };
    }

    const args = call.arguments ?? {};
    const intent = cleanToolString(args.intent, 300);
    if (!intent) {
      return {
        name: "稍后主动联系",
        success: false,
        error: "缺少 intent 参数",
        userNotice: "缺少主动联系的目的",
      };
    }

    const delayMinutes = numberArg(args.delayMinutes ?? args.delay_minutes, 1, 10080, 15);
    const now = Date.now();
    saveTimedWakeSchedule({
      id: makeTimedWakeId(ctx.sessionId),
      sessionId: ctx.sessionId,
      characterId: ctx.characterId,
      createdAt: now,
      fireAt: now + delayMinutes * 60 * 1000,
      delayMinutes,
      intent,
    });

    return {
      name: "稍后主动联系",
      success: true,
      data: `已设置稍后主动联系：约 ${delayMinutes} 分钟后到点。\n目的：${intent}`,
      continueConversation: true,
      persistToHistory: true,
      userNotice: `已设置 ${delayMinutes} 分钟后主动联系`,
    };
  },
});

export const SYSTEM_TOOLS: RegisteredToolEntry[] = [
  ...LOCAL_DATA_TOOLS,
  ...TOOLBOX_TOOLS,
  SEND_FILE_TOOL,
  AGENT_COMPUTER_TOOL,
  createTimedWakeEntry("稍后主动联系"),
  createTimedWakeEntry("设置定时醒来"),
];

let systemToolsRegistered = false;

export function registerSystemTools(): void {
  if (systemToolsRegistered) return;
  systemToolsRegistered = true;
  for (const entry of SYSTEM_TOOLS) {
    registerToolHandler(entry);
  }
}
