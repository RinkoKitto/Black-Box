// lib/core/app-registry.ts
// Pluggable desktop app registry so adding/removing a feature requires
// deleting its folder + 1 manifest line instead of editing desktop-shell.tsx.

import type { ComponentType } from "react";
import type { IconId } from "@/lib/desktop-config";

export interface SafehouseAppHostProps {
  onClose: () => void;
  onNotice?: (message: string | null) => void;
}

export interface SafehouseAppManifest {
  /** Unique desktop icon / app ID */
  id: IconId;
  /** Human-readable display label */
  label: string;
  /** Lazy or eager React component rendered inside DesktopShell's AppChunkBoundary */
  Component: ComponentType<SafehouseAppHostProps>;
  /** Optional async storage hydration executed during desktop startup */
  hydrate?: () => Promise<unknown>;
}

const registry = new Map<string, SafehouseAppManifest>();

export function registerApp(manifest: SafehouseAppManifest): void {
  registry.set(manifest.id, manifest);
}

export function unregisterApp(id: string): void {
  registry.delete(id);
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
