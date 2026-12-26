// lib/core/app-chat-context.ts
// Universal READ-ONLY bridge allowing any Safehouse App (Music, Calendar, Health,
// or any future app) to expose read-only state snapshots to Chat & AI prompts
// WITHOUT Chat importing the App's internal files or business logic.
//
// Design rule:
// - Apps push/register a read-only provider via `registerAppChatContext(...)`.
// - Chat only reads snapshots through this registry; it never mutates App state.
// - Deleting an App = deleting its folder + its registration entry; Chat keeps
//   working cleanly without edits.

import {
  registerPromptContributor,
  unregisterFeaturePromptContributors,
  type PromptContributionContext,
} from "./prompt-pipeline";
import { isAppContextAllowed } from "./app-permissions";

export interface AppChatReadContext {
  characterId: string;
  sessionId?: string;
  isGroup?: boolean;
  isIsolatedBranch?: boolean;
}

export interface AppChatSnapshot {
  /** Short human-readable one-line status for Chat UI / debug inspection (read-only). */
  summary?: string;
  /** Real-time system prompt block injected when chatting (e.g. Listen Together state). */
  promptBlock?: string;
  /** Optional read-only macro key-values (e.g. musicLocal, musicCloud, musicOnlineHint). */
  macros?: Record<string, string>;
}

export interface AppChatContextProvider {
  /** Unique App ID (e.g. "music", "health", "calendar"). */
  appId: string;
  /** Human-readable App display name (e.g. "音乐", "健康"). */
  label: string;
  /** Lower number runs earlier in prompt injection (default: 100). */
  priority?: number;
  /** Pure read-only snapshot builder. Must never mutate App state or throw. */
  getSnapshot: (ctx: AppChatReadContext) => AppChatSnapshot | null;
}

const providers = new Map<string, AppChatContextProvider>();

export function registerAppChatContext(provider: AppChatContextProvider): void {
  providers.set(provider.appId, provider);

  // Automatically bridge `promptBlock` into the shared prompt pipeline so
  // llm-prompt-assembler.ts injects it without importing any App directly.
  registerPromptContributor({
    id: `app_context:${provider.appId}`,
    ownerFeature: provider.appId,
    priority: provider.priority ?? 100,
    build: (ctx: PromptContributionContext) => {
      if (!isAppContextAllowed(provider.appId, ctx.characterId)) return null;
      const snap = provider.getSnapshot({
        characterId: ctx.characterId,
        sessionId: ctx.sessionId,
        isGroup: ctx.isGroup,
        isIsolatedBranch: ctx.isIsolatedBranch,
      });
      if (!snap?.promptBlock?.trim()) return null;
      return {
        id: `app_context:${provider.appId}`,
        content: snap.promptBlock.trim(),
        position: "system_tail",
      };
    },
  });
}

export function unregisterAppChatContext(appId: string): void {
  providers.delete(appId);
  unregisterFeaturePromptContributors(appId);
}

export function listAppChatContextProviders(): AppChatContextProvider[] {
  return Array.from(providers.values()).sort(
    (a, b) => (a.priority ?? 100) - (b.priority ?? 100),
  );
}

/**
 * Read all registered Apps' current read-only snapshots for a chat context.
 * Each provider is isolated in try/catch so a failing App can never break Chat.
 */
export function collectAppChatSnapshots(
  ctx: AppChatReadContext,
): Array<{ appId: string; label: string; snapshot: AppChatSnapshot }> {
  const results: Array<{ appId: string; label: string; snapshot: AppChatSnapshot }> = [];
  for (const provider of listAppChatContextProviders()) {
    if (!isAppContextAllowed(provider.appId, ctx.characterId)) continue;
    try {
      const snapshot = provider.getSnapshot(ctx);
      if (snapshot) {
        results.push({ appId: provider.appId, label: provider.label, snapshot });
      }
    } catch (err) {
      console.warn(`[AppChatContext] provider "${provider.appId}" failed:`, err);
    }
  }
  return results;
}

/**
 * Collect merged read-only macro key-values from all registered Apps.
 * Chat engines read e.g. `macros.musicLocal ?? ""` without importing Music.
 */
export function collectAppChatMacros(ctx: AppChatReadContext): Record<string, string> {
  const merged: Record<string, string> = {};
  const owners = new Map<string, string>();
  for (const { appId, snapshot } of collectAppChatSnapshots(ctx)) {
    if (!snapshot.macros) continue;
    for (const [key, value] of Object.entries(snapshot.macros)) {
      if (typeof value === "string") {
        const prevOwner = owners.get(key);
        if (prevOwner && prevOwner !== appId) {
          console.warn(
            `[AppChatContext] macro key "${key}" collision: "${appId}" overwrote "${prevOwner}". Consider prefixing macro keys with the appId.`,
          );
        }
        owners.set(key, appId);
        merged[key] = value;
      }
    }
  }
  return merged;
}
