// lib/core/app-navigation.ts
// Unified navigation coordinator for Safehouse desktop apps.
// Replaces scattered `open-app` CustomEvents, `setActiveApp`, and ad-hoc launch params
// with a single typed API supporting target params, back stack, and unsaved-changes guards.

import type { IconId } from "@/lib/desktop-config";

export type AppNavigationParams = Record<string, unknown>;

export type AppNavigationTarget = {
  appId: IconId;
  params?: AppNavigationParams;
};

export type BeforeLeaveGuard = (
  next: AppNavigationTarget | null,
) => boolean | Promise<boolean>;

type NavigationListener = (target: AppNavigationTarget | null) => void;

let currentTarget: AppNavigationTarget | null = null;
const backStack: AppNavigationTarget[] = [];
const listeners = new Set<NavigationListener>();
const beforeLeaveGuards = new Set<BeforeLeaveGuard>();

const MAX_BACK_STACK = 12;

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener(currentTarget);
    } catch (err) {
      console.warn("[AppNavigation] listener error:", err);
    }
  }
}

async function canLeaveCurrent(next: AppNavigationTarget | null): Promise<boolean> {
  for (const guard of Array.from(beforeLeaveGuards)) {
    try {
      const allowed = await guard(next);
      if (!allowed) return false;
    } catch (err) {
      console.warn("[AppNavigation] beforeLeaveGuard threw; blocking navigation:", err);
      return false;
    }
  }
  return true;
}

export function getCurrentNavigation(): AppNavigationTarget | null {
  return currentTarget;
}

export function getNavigationBackStackLength(): number {
  return backStack.length;
}

export function subscribeNavigation(listener: NavigationListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function registerBeforeLeaveGuard(guard: BeforeLeaveGuard): () => void {
  beforeLeaveGuards.add(guard);
  return () => {
    beforeLeaveGuards.delete(guard);
  };
}

/**
 * Open an App with optional target params (e.g. `{ date, eventId }`, `{ sessionId, messageId }`, `{ songId }`).
 * Returns `false` if blocked by an active before-leave guard.
 */
export async function openApp(
  appId: IconId,
  params?: AppNavigationParams,
  options?: { replace?: boolean },
): Promise<boolean> {
  const next: AppNavigationTarget = params ? { appId, params } : { appId };
  if (!(await canLeaveCurrent(next))) return false;

  if (!options?.replace && currentTarget && currentTarget.appId !== appId) {
    backStack.push(currentTarget);
    if (backStack.length > MAX_BACK_STACK) backStack.shift();
  }
  currentTarget = next;
  notifyListeners();
  return true;
}

/**
 * Navigate back to the previous App on the stack, or close to desktop if stack is empty.
 */
export async function goBackApp(): Promise<boolean> {
  const prev = backStack.length > 0 ? backStack[backStack.length - 1] : null;
  if (!(await canLeaveCurrent(prev))) return false;
  currentTarget = backStack.pop() ?? null;
  notifyListeners();
  return true;
}

/**
 * Close the active App and return directly to the desktop home screen.
 */
export async function closeApp(): Promise<boolean> {
  if (!(await canLeaveCurrent(null))) return false;
  backStack.length = 0;
  currentTarget = null;
  notifyListeners();
  return true;
}

/**
 * Sync navigation state when DesktopShell changes activeApp directly (e.g. icon tap).
 * Does not re-run before-leave guards.
 */
export function syncNavigationState(target: AppNavigationTarget | null): void {
  currentTarget = target;
  if (!target) backStack.length = 0;
  notifyListeners();
}

/** Reset all navigation state (for tests). */
export function resetNavigationForTests(): void {
  currentTarget = null;
  backStack.length = 0;
  listeners.clear();
  beforeLeaveGuards.clear();
}
