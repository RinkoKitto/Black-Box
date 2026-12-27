// lib/core/app-registry.ts
// Pluggable desktop app registry (`defineApp` + `registerApp`) so adding or removing
// a feature requires only its own folder + 1 registration call instead of editing desktop-shell.tsx.

import type { ComponentType } from "react";
import { ICONS, PAGE_2_DEFAULT, type IconId, type DesktopIconId } from "@/lib/desktop-config";
import type { AppNavigationParams } from "./app-navigation";
import {
  registerAppChatContext,
  unregisterAppChatContext,
  type AppChatContextProvider,
} from "./app-chat-context";
import {
  registerToolHandler,
  unregisterFeatureTools,
  type RegisteredToolEntry,
} from "./tool-registry";

export interface SafehouseAppHostProps {
  onClose: () => void;
  onNotice?: (message: string | null) => void;
  /** Optional target params passed via `openApp(appId, params)` (e.g. `{ date, eventId }`). */
  navigationParams?: AppNavigationParams;
}

export interface SafehouseAppManifest {
  /** Unique desktop icon / app ID */
  id: IconId;
  /** Human-readable display label */
  label: string;
  /** Optional CSS tone color */
  tone?: string;
  iconPath?: string;
  /** Lazy or eager React component rendered inside DesktopShell's AppChunkBoundary */
  Component: ComponentType<SafehouseAppHostProps>;
  importText?: (title: string, lines: string[]) => Promise<unknown>;
  dispose?: () => void;
  ShellOverlay?: ComponentType<{ activeApp: DesktopIconId | null }>;
  /** Optional async storage hydration executed during desktop startup */
  hydrate?: () => Promise<unknown>;
}

export interface SafehouseAppDefinition extends SafehouseAppManifest {
  /** Optional read-only Chat Context provider (Chat reads, never mutates App state). */
  chatContext?: Omit<AppChatContextProvider, "appId" | "label"> & { label?: string };
  /** Optional AI tools owned by this App, registered into the unified ToolRegistry. */
  tools?: Array<Omit<RegisteredToolEntry, "ownerFeature">>;
}

const registry = new Map<string, SafehouseAppManifest>();

export function registerApp(manifest: SafehouseAppManifest): void {
  registry.set(manifest.id, manifest);
  if(manifest.id.startsWith("feature:")){
    const {id,label,tone,iconPath}=manifest;
    ICONS[id]={id,label,tone:tone||"var(--c-icon-teal)",placeholder:false,iconPath};
    if(!PAGE_2_DEFAULT.includes(id)) PAGE_2_DEFAULT.push(id);
  }
}

export function unregisterApp(id: string): void {
  const manifest = registry.get(id);
  registry.delete(id);
  manifest?.dispose?.();
  if(id.startsWith("feature:")){
    delete ICONS[id as IconId];
    const index=PAGE_2_DEFAULT.indexOf(id as IconId);
    if(index>=0) PAGE_2_DEFAULT.splice(index,1);
  }
}

/**
 * Define a self-contained Safehouse App module with its 3 separated capabilities:
 * 1. Navigation / UI (`Component`, `hydrate`)
 * 2. Read-Only Chat Context (`chatContext`)
 * 3. AI Tools (`tools`)
 *
 * Returns `{ register, unregister }` so adding or removing the App is a single call.
 */
export function defineApp(definition: SafehouseAppDefinition): {
  id: IconId;
  register: () => void;
  unregister: () => void;
} {
  let active = false;
  return {
    id: definition.id,
    register: () => {
      if (active) return;
      active = true;
      registerApp({
        id: definition.id,
        label: definition.label,
        tone: definition.tone,
        iconPath: definition.iconPath,
        Component: definition.Component,
        hydrate: definition.hydrate,
        ShellOverlay: definition.ShellOverlay,
        importText: definition.importText,
        dispose: definition.dispose,
      });
      if (definition.chatContext) {
        registerAppChatContext({
          appId: definition.id,
          label: definition.chatContext.label ?? definition.label,
          priority: definition.chatContext.priority,
          getSnapshot: definition.chatContext.getSnapshot,
        });
      }
      if (definition.tools) {
        for (const tool of definition.tools) {
          registerToolHandler({
            ...tool,
            ownerFeature: definition.id,
          });
        }
      }
    },
    unregister: () => {
      if (!active) return;
      active = false;
      unregisterFullApp(definition.id);
    },
  };
}

/** Remove an App's UI manifest, read-only Chat Context, and registered AI tools in one step. */
export function unregisterFullApp(id: string): void {
  unregisterApp(id);
  unregisterAppChatContext(id);
  unregisterFeatureTools(id);
}

export function getRegisteredApp(id: string | null | undefined): SafehouseAppManifest | undefined {
  if (!id) return undefined;
  return registry.get(id);
}

export function listRegisteredApps(): SafehouseAppManifest[] {
  return Array.from(registry.values());
}

export async function hydrateRegisteredApps(): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  for (const app of registry.values()) {
    if (app.hydrate) {
      tasks.push(
        app.hydrate().catch((err) => {
          console.warn(`[AppRegistry] hydrate failed for "${app.id}":`, err);
        }),
      );
    }
  }
  await Promise.all(tasks);
}
