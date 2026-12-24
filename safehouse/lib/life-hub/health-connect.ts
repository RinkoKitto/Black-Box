import { Capacitor } from "@capacitor/core";
import {
  loadHealthState,
  todayIsoDate,
  updateHealthConfig,
  upsertDailyVitals,
  upsertSleepRecord,
} from "./storage";
import type { SleepQuality } from "./types";

export type HealthSyncResult = {
  ok: boolean;
  message: string;
  syncedSleep?: boolean;
  syncedVitals?: boolean;
};

type RawHealthPayload = {
  date?: string;
  sleep?: {
    bedTime?: string;
    wakeTime?: string;
    durationMinutes?: number;
    quality?: SleepQuality;
    note?: string;
  };
  steps?: number;
  heartRateAvg?: number;
  waterMl?: number;
};

function applyHealthSnapshot(payload: RawHealthPayload, source: "health_connect" | "manual"): {
  syncedSleep: boolean;
  syncedVitals: boolean;
} {
  const date = payload.date || todayIsoDate();
  let syncedSleep = false;
  let syncedVitals = false;

  if (payload.sleep?.bedTime && payload.sleep?.wakeTime) {
    upsertSleepRecord({
      date,
      bedTime: payload.sleep.bedTime,
      wakeTime: payload.sleep.wakeTime,
      quality: payload.sleep.quality || "good",
      note: payload.sleep.note,
      source,
    });
    syncedSleep = true;
  }

  if (
    typeof payload.steps === "number" ||
    typeof payload.heartRateAvg === "number" ||
    typeof payload.waterMl === "number"
  ) {
    upsertDailyVitals(
      {
        steps: typeof payload.steps === "number" ? Math.round(payload.steps) : undefined,
        heartRateAvg: typeof payload.heartRateAvg === "number" ? Math.round(payload.heartRateAvg) : undefined,
        waterMl: typeof payload.waterMl === "number" ? Math.round(payload.waterMl) : undefined,
        source,
      },
      date,
    );
    syncedVitals = true;
  }

  return { syncedSleep, syncedVitals };
}

/**
 * 统一 Health Connect 同步入口：
 * 1. 安卓 APK 原生模式：优先调用 Capacitor 原生 HealthConnect 插件；
 * 2. 桥接接口模式：从局域网 H618 盒子健康服务或 Health Connect Webhook 拉取最新 JSON；
 *    浏览器端若遇 CORS，自动走本地开发代理 /__mcp_proxy。
 */
export async function syncHealthConnect(): Promise<HealthSyncResult> {
  const state = loadHealthState();
  const { syncMode, bridgeUrl, bridgeToken } = state.config;

  // 1. Android native Health Connect plugin (when packaged in APK)
  if (syncMode === "android_native") {
    const plugins = (Capacitor as unknown as { Plugins?: Record<string, { syncToday?: () => Promise<RawHealthPayload> }> }).Plugins;
    if (Capacitor.isNativePlatform() && plugins?.HealthConnect?.syncToday) {
      try {
        const data = await plugins.HealthConnect.syncToday();
        const { syncedSleep, syncedVitals } = applyHealthSnapshot(data, "health_connect");
        const msg = `Health Connect 同步成功（${[syncedSleep && "睡眠", syncedVitals && "步数/心率"].filter(Boolean).join(" + ") || "暂无新记录"}）`;
        updateHealthConfig({ lastSyncAt: new Date().toISOString(), lastSyncMessage: msg });
        return { ok: true, message: msg, syncedSleep, syncedVitals };
      } catch (err) {
        const msg = `原生 Health Connect 同步失败：${err instanceof Error ? err.message : String(err)}`;
        updateHealthConfig({ lastSyncMessage: msg });
        return { ok: false, message: msg };
      }
    }
    const msg = "当前在网页端运行：安卓 Health Connect 原生权限需打包 APK 后在真机授权。现在可先切到「盒子/接口同步」或直接手动记录。";
    updateHealthConfig({ lastSyncMessage: msg });
    return { ok: false, message: msg };
  }

  // 2. HTTP Bridge sync (e.g. H618 health service or Health Connect JSON endpoint)
  if (syncMode === "bridge_http") {
    const url = bridgeUrl.trim();
    if (!url) {
      return { ok: false, message: "请先填写健康同步接口 URL（例如你 H618 盒子的健康接口地址）" };
    }
    const headers: Record<string, string> = { Accept: "application/json" };
    if (bridgeToken.trim()) {
      const clean = bridgeToken.trim().replace(/^Bearer\s+/i, "");
      headers["Authorization"] = `Bearer ${clean}`;
    }
    try {
      let text = "";
      let status = 0;
      try {
        const res = await fetch(url, { method: "GET", headers });
        status = res.status;
        text = await res.text();
      } catch {
        const proxy = await fetch("/__mcp_proxy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url, method: "GET", headers }),
        });
        if (!proxy.ok) throw new Error(`代理返回 HTTP ${proxy.status}`);
        const wrapped = (await proxy.json()) as { status?: number; text?: string };
        status = wrapped.status || 0;
        text = wrapped.text || "";
      }
      if (status < 200 || status >= 300) {
        const msg = `健康接口返回 HTTP ${status}，请检查地址或 Token`;
        updateHealthConfig({ lastSyncMessage: msg });
        return { ok: false, message: msg };
      }
      const payload = JSON.parse(text) as RawHealthPayload;
      const { syncedSleep, syncedVitals } = applyHealthSnapshot(payload, "health_connect");
      const msg = `接口同步成功（${[syncedSleep && "睡眠", syncedVitals && "体征"].filter(Boolean).join(" + ") || "已连通"}）`;
      updateHealthConfig({ lastSyncAt: new Date().toISOString(), lastSyncMessage: msg });
      return { ok: true, message: msg, syncedSleep, syncedVitals };
    } catch (err) {
      const msg = `接口同步失败：${err instanceof Error ? err.message : String(err)}`;
      updateHealthConfig({ lastSyncMessage: msg });
      return { ok: false, message: msg };
    }
  }

  return { ok: true, message: "当前为本机手动记录模式，可直接在下方录入睡眠、吃药与体征。" };
}
