// lib/core/app-permissions.ts
// Unified per-App & per-character permission policy for Safehouse:
// - Controls whether an App's read-only Chat Context (`allowContext`) is injected into Prompt
// - Controls which AI tool side-effects (`read` | `write` | `delete`) are permitted
//
// Example:
// - Allow Simon to see what song is playing (`allowContext: true`) and inspect playlists (`["read"]`),
//   without letting him skip songs (exclude `"write"`).
// - Allow Simon to read & add calendar events (`["read", "write"]`), without letting him delete (`"delete"`).

export type AppToolEffect = "read" | "write" | "delete";

export interface AppPermissionRule {
  /** Whether Chat Prompt may read this App's read-only snapshot (default: true). */
  allowContext?: boolean;
  /** Which AI tool side-effect classes are allowed (default: ["read", "write", "delete"]). */
  allowedEffects?: AppToolEffect[];
}

export interface AppPermissionStore {
  /** Default rules keyed by appId (e.g. "calendar", "music"). */
  defaults: Record<string, AppPermissionRule>;
  /** Optional per-character overrides keyed by `${characterId}::${appId}`. */
  byCharacter: Record<string, AppPermissionRule>;
}

const STORAGE_KEY = "safehouse_app_permissions_v1";
const ALL_EFFECTS: AppToolEffect[] = ["read", "write", "delete"];

let store: AppPermissionStore | null = null;

function readStore(): AppPermissionStore {
  if (store) return store;
  const empty: AppPermissionStore = { defaults: {}, byCharacter: {} };
  if (typeof window === "undefined") {
    store = empty;
    return store;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppPermissionStore>;
      store = {
        defaults: parsed.defaults && typeof parsed.defaults === "object" ? parsed.defaults : {},
        byCharacter:
          parsed.byCharacter && typeof parsed.byCharacter === "object" ? parsed.byCharacter : {},
      };
      return store;
    }
  } catch {
    // ignore corrupt storage
  }
  store = empty;
  return store;
}

function persistStore(): void {
  if (typeof window === "undefined" || !store) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

export function getAppPermissionRule(
  appId: string,
  characterId?: string,
): Required<AppPermissionRule> {
  const s = readStore();
  const base = s.defaults[appId];
  const charOverride = characterId ? s.byCharacter[`${characterId}::${appId}`] : undefined;
  return {
    allowContext: charOverride?.allowContext ?? base?.allowContext ?? true,
    allowedEffects: charOverride?.allowedEffects ?? base?.allowedEffects ?? ALL_EFFECTS,
  };
}

export function setAppPermissionRule(
  appId: string,
  rule: AppPermissionRule,
  characterId?: string,
): void {
  const s = readStore();
  if (characterId) {
    const key = `${characterId}::${appId}`;
    s.byCharacter[key] = { ...(s.byCharacter[key] ?? {}), ...rule };
  } else {
    s.defaults[appId] = { ...(s.defaults[appId] ?? {}), ...rule };
  }
  persistStore();
}

export function clearAppPermissionRule(appId: string, characterId?: string): void {
  const s = readStore();
  if (characterId) {
    delete s.byCharacter[`${characterId}::${appId}`];
  } else {
    delete s.defaults[appId];
  }
  persistStore();
}

export function isAppContextAllowed(appId: string, characterId?: string): boolean {
  return getAppPermissionRule(appId, characterId).allowContext;
}

export function isAppToolEffectAllowed(
  appId: string,
  effect: AppToolEffect,
  characterId?: string,
): boolean {
  return getAppPermissionRule(appId, characterId).allowedEffects.includes(effect);
}

export function resetAppPermissionsForTests(): void {
  store = { defaults: {}, byCharacter: {} };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
