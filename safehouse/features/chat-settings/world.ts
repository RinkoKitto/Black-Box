import {
    buildCharacterTimeContext, formatZonedPromptTimestamp, getSystemTimeZone,
    normalizeTimeZone, zonedDateTimeToEpoch, type CharacterTimeContext,
} from "@/lib/character-time";
import { loadChatSettings } from "./store";
import type { SafehouseChatSettingsData, WorldCity } from "./types";
import { cachedWeather, isFresh, refreshWeather, validCity } from "./weather";

type Place = { name: string; lat?: number; lon?: number };
export type World = {
    mode: SafehouseChatSettingsData["timeMode"];
    userZone: string;
    characterZone: string;
    fixedAtMs?: number;
    user?: Place;
    character?: Place;
};

function place(name: string, city?: WorldCity): Place {
    const result = { name: (name || "").trim().slice(0, 80) };
    return !city ? result : {
        name: result.name || city.label.split(" · ")[0],
        lat: Number(city.lat.toFixed(2)), lon: Number(city.lon.toFixed(2)),
    };
}

// Use an absolute instant for custom time so Python and JS agree even during a repeated DST hour.
export function worldSettings(data: SafehouseChatSettingsData, roleZone?: string, timeAware = true): World {
    const remote = data.longDistanceEnabled;
    const user = remote && validCity(data.userCity) ? data.userCity : undefined;
    const character = remote && validCity(data.charCity) ? data.charCity : undefined;
    const userZone = user?.zone || getSystemTimeZone();
    const world: World = {
        mode: timeAware ? data.timeMode : "off", userZone,
        characterZone: remote && data.weatherOnlyNoTimezone ? userZone : character?.zone || normalizeTimeZone(roleZone) || userZone,
    };
    if (remote) {
        world.user = place(data.userVirtualPlace, user);
        world.character = place(data.charVirtualPlace, character);
    }
    if (world.mode === "custom") {
        const [day, clock] = (data.customTimeText || "").split("T");
        const [hour, minute] = (clock || "").split(":").map(Number);
        const ms = zonedDateTimeToEpoch(day, hour * 60 + minute, userZone);
        if (ms >= -2208988800000 && ms <= 253370678400000 && formatZonedPromptTimestamp(new Date(ms), userZone) === day + " " + clock)
            world.fixedAtMs = ms;
        else world.mode = "off";
    }
    return world;
}

export function worldClock(world: World, now: Date): CharacterTimeContext {
    if (world.mode === "off") return {
        systemTime: "", systemWeekday: "", systemTimeZone: "", characterTime: "", characterWeekday: "",
        characterTimeZone: "", timeContext: "", hasDifference: false, promptClock: null,
    };
    const instant = new Date(world.fixedAtMs ?? now);
    const ctx = buildCharacterTimeContext(world.characterZone, instant, world.userZone);
    return { ...ctx, promptClock: { instant, zone: world.userZone } };
}

function describePlace(label: string, point?: Place, city?: WorldCity) {
    if (!point) return "";
    const details = [point.name];
    if (validCity(city)) {
        const cached = cachedWeather(city);
        if (isFresh(cached)) details.push(cached.tempC + "°C，" + cached.condition);
        else {
            details.push("天气暂不可用");
            void refreshWeather(city).catch(() => { /* Settings exposes a manual retry. */ });
        }
    }
    return details.some(Boolean) ? label + "所在地：" + details.filter(Boolean).join("，") : "";
}

export function chatWorld(character: { id: string; timeZone?: string }, timeAware = true, now = new Date()) {
    const data = loadChatSettings(character.id);
    const world = worldSettings(data, character.timeZone, timeAware);
    const time = worldClock(world, now);
    const places = [
        describePlace("用户", world.user, data.userCity), describePlace("角色", world.character, data.charCity),
    ].filter(Boolean).join("\n");
    return { time, places, real: world.mode === "real", remote: !!world.character };
}
