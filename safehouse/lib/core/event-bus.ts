// lib/core/event-bus.ts
// Centralized, strongly-typed cross-module event bus over window CustomEvent.
// New features must declare events here instead of scattering raw CustomEvent strings.

import type { IconId } from "@/lib/desktop-config";

export interface SafehouseEventMap {
  "collapse-app-overlays": void;
  "open-app": { appId: IconId | string; subPage?: string };
  "safehouse-achievement-unlocked": { id: string; title: string; description?: string };
  "chat-history-changed": void;
  "chat-messages-updated": { sessionId: string };
  "chat-message-pushed": { sessionId: string; messageId?: string };
  "chat-request-reply": { sessionId: string };
  "theme-package-installed": { packageId?: string };
  "custom-apps-updated": void;
  "moments-updated": void;
  "memory-updated": { characterId?: string };
  "sticker-vision-error": { sessionId: string; message: string };
  "chat-settings-updated": { characterId: string };
  "world-sync-status": { characterId: string };
  "message-actions-updated": { sessionId: string; systemMessage?: unknown };
  "chat-token-usage": {
    sessionId?: string;
    characterId?: string;
    localSentTokens: number;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    model?: string;
  };
}

export type SafehouseEventName = keyof SafehouseEventMap;

export function emitAppEvent<K extends SafehouseEventName>(
  name: K,
  ...args: SafehouseEventMap[K] extends void ? [] : [detail: SafehouseEventMap[K]]
): void {
  if (typeof window === "undefined") return;
  const detail = args[0];
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

export function onAppEvent<K extends SafehouseEventName>(
  name: K,
  handler: (detail: SafehouseEventMap[K]) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    handler((event as CustomEvent<SafehouseEventMap[K]>).detail);
  };
  window.addEventListener(name, listener);
  return () => window.removeEventListener(name, listener);
}
