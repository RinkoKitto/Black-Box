// lib/cloud-config.ts
// Notification & Cloud relay configuration store.
// Separated from components/settings/notification-cloud-settings.tsx to avoid
// lib/cloud-sync.ts <-> settings UI circular imports.

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const NOTIFY_CLOUD_KEY = "safehouse_notify_cloud_v1";
registerKvMigration(NOTIFY_CLOUD_KEY);

export type NotifyCloudConfig = {
    browserNotifyEnabled: boolean;
    relayUrl: string;
    relayToken: string;
    syncEnabled: boolean;
};

const DEFAULT_CFG: NotifyCloudConfig = {
    browserNotifyEnabled: false,
    relayUrl: "",
    relayToken: "",
    syncEnabled: false,
};

export function loadNotifyCloudConfig(): NotifyCloudConfig {
    const raw = kvGet(NOTIFY_CLOUD_KEY);
    if (!raw) return { ...DEFAULT_CFG };
    try {
        return { ...DEFAULT_CFG, ...(JSON.parse(raw) as Partial<NotifyCloudConfig>) };
    } catch {
        return { ...DEFAULT_CFG };
    }
}

export function saveNotifyCloudConfig(next: NotifyCloudConfig): void {
    kvSet(NOTIFY_CLOUD_KEY, JSON.stringify(next));
}
