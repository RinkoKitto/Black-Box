import { normalizeTimeZone } from "@/lib/character-time";
import { createKvStore } from "@/lib/core/kv-store";
import { httpFetch } from "@/lib/native-http";
import type { WeatherSnapshot, WorldCity } from "./types";

const cache = createKvStore<Record<string, WeatherSnapshot>>("safehouse-world-weather-v1", {});
const inFlight = new Map<string, Promise<WeatherSnapshot>>();
const retryAfter = new Map<string, number>();
const keyOf = (city: WorldCity) => [city.lat, city.lon].join(",");

async function request(url: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
        const response = await httpFetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error("天气服务 HTTP " + response.status);
        return await response.json();
    } catch (error) {
        if (controller.signal.aborted) throw new Error("请求超时，请重试");
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

export function validCity(city?: WorldCity): city is WorldCity {
    return !!city && typeof city.label === "string" && !!city.label.trim() && !!normalizeTimeZone(city.zone)
        && Number.isFinite(city.lat) && Math.abs(city.lat) <= 90 && Number.isFinite(city.lon) && Math.abs(city.lon) <= 180;
}

export async function searchCities(name: string): Promise<WorldCity[]> {
    const params = new URLSearchParams({ name: name.trim(), count: "20", language: "zh" });
    const data = await request("https://geocoding-api.open-meteo.com/v1/search?" + params);
    const cities: WorldCity[] = [];
    for (const item of data.results ?? []) {
        if (!Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) continue;
        const city = {
            label: [item.name, item.admin1, item.country].filter(Boolean).join(" · "),
            zone: item.timezone,
            lat: Number(item.latitude.toFixed(2)), lon: Number(item.longitude.toFixed(2)),
        };
        if (validCity(city)) cities.push(city);
    }
    if (!cities.length) throw new Error("没有匹配地区，请试试当地拼写或英文名");
    return cities;
}

const conditions = new Map<number, string>([
    [0, "晴"], [1, "大部晴朗"], [2, "多云"], [3, "阴"], [45, "雾"], [48, "雾"],
    [51, "毛毛雨"], [53, "毛毛雨"], [55, "毛毛雨"], [56, "冻雨"], [57, "冻雨"],
    [61, "雨"], [63, "雨"], [65, "雨"], [66, "冻雨"], [67, "冻雨"],
    [71, "雪"], [73, "雪"], [75, "雪"], [77, "雪"], [80, "阵雨"], [81, "阵雨"],
    [82, "阵雨"], [85, "阵雪"], [86, "阵雪"], [95, "雷暴"], [96, "雷暴"], [99, "雷暴"],
]);

export function cachedWeather(city: WorldCity) {
    return cache.load()[keyOf(city)];
}

export function isFresh(snapshot?: WeatherSnapshot) {
    if (!snapshot) return false;
    const age = Date.now() - Date.parse(snapshot.fetchedAt);
    return age >= 0 && age < 20 * 60_000;
}

export function refreshWeather(city: WorldCity, force = false): Promise<WeatherSnapshot> {
    const key = keyOf(city);
    const existing = inFlight.get(key);
    if (existing) return existing;
    const cached = cachedWeather(city);
    if (!force && isFresh(cached)) return Promise.resolve(cached);
    if (!force && Date.now() < (retryAfter.get(key) ?? 0)) return Promise.reject(new Error("稍后重试"));
    const params = new URLSearchParams({
        latitude: String(city.lat), longitude: String(city.lon), current: "temperature_2m,weather_code,is_day", timeformat: "unixtime",
    });
    const promise = request("https://api.open-meteo.com/v1/forecast?" + params).then(({ current }) => {
        if (!Number.isFinite(current?.temperature_2m) || !Number.isInteger(current?.weather_code))
            throw new Error("天气服务未返回有效温度或天气");
        if (!Number.isInteger(current.time) || Math.abs(current.time * 1000 - Date.now()) > 7200000)
            throw new Error("天气服务返回的数据已过期");
        const result: WeatherSnapshot = {
            city: city.label, resolvedName: city.label, tempC: current.temperature_2m,
            condition: conditions.get(current.weather_code) ?? "天气代码 " + current.weather_code,
            icon: String(current.weather_code), isDay: current.is_day === 1, fetchedAt: new Date().toISOString(),
        };
        cache.update(prev => ({ ...prev, [key]: result }));
        retryAfter.delete(key);
        return result;
    }).catch(error => {
        retryAfter.set(key, Date.now() + 120000);
        throw error;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
}
