// components/desktop/desktop-bootstrap.ts
// Desktop startup bootstrap: storage hydration, stale state cleanup,
// orphan DB cleanup, and idle-deferred background service startup.

import { watchAvatarNotices } from "@/features/message-actions/avatar-notices";
import { bgTimerCleanup } from "@/lib/bg-timer";
import { hydrateChatStorage } from "@/lib/chat-storage";
import { hydrateRegisteredApps } from "@/lib/core";
import { deleteDatabase } from "@/lib/data-management/idb";
import { hydrateKvDb, kvGet, kvKeysWithPrefix, kvRemove, kvSet } from "@/lib/kv-db";
import { hydrateSettingsDb } from "@/lib/settings-db";
import { ensureGlobalBindingDefaults } from "@/lib/settings-storage";

/**
 * Starts Safehouse desktop storage hydration and idle-deferred background services.
 * Returns a dispose function that stops started services and clears background timers.
 */
export function startDesktopBootstrap(): () => void {
  void navigator.storage?.persist?.().catch(() => false);
  let cancelled = false;
  const stops: Array<() => void> = [];

  void (async () => {
    try {
      await Promise.all([
        hydrateKvDb(),
        hydrateChatStorage(),
        hydrateSettingsDb(),
        hydrateRegisteredApps(),
      ]);
    } catch (err) {
      console.warn("[Desktop] storage hydration error:", err);
    }

    // Clear stale generating flags from previous browser session
    // (if the user closed the browser while AI was generating, the flag would be stuck forever)
    kvKeysWithPrefix("chat-generating:").forEach((k) => kvRemove(k));

    // 全局绑定「所见即所得」归一化：API/预设/身份未设置或悬空时落位为实际兜底值
    ensureGlobalBindingDefaults();

    // One-time cleanup of the orphaned folder-backup handle DB.
    if (!kvGet("ai_phone_orphan_db_cleaned_v1")) {
      void deleteDatabase("AiPhoneBackupHandleDB");
      kvSet("ai_phone_orphan_db_cleaned_v1", "1");
    }

    if (cancelled) return;

    stops.push(watchAvatarNotices());

    // Defer background engines until an idle window so first-frame desktop gestures stay smooth.
    await new Promise<void>((resolve) => {
      type IdleWin = Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      };
      const idleWin = window as IdleWin;
      if (typeof idleWin.requestIdleCallback === "function") {
        idleWin.requestIdleCallback(() => resolve(), { timeout: 2500 });
      } else {
        window.setTimeout(resolve, 1200);
      }
    });
    if (cancelled) return;

    try {
      const [followUp] = await Promise.all([import("@/lib/follow-up-service")]);
      if (cancelled) return;
      followUp.startFollowUpService();
      stops.push(followUp.stopFollowUpService);
    } catch (error) {
      console.warn("[Desktop] background services failed to start:", error);
    }
  })();

  return () => {
    cancelled = true;
    for (const stop of stops) stop();
    bgTimerCleanup();
  };
}
