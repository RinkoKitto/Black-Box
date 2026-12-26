"use client";

import { useEffect, useRef, useState } from "react";
import { formatZonedPromptTimestamp } from "@/lib/character-time";
import { loadChatAppSettings } from "@/lib/chat-storage";
import { scheduleWorldSync, worldSyncStatus } from "@/lib/cloud-sync";
import { onAppEvent } from "@/lib/core/event-bus";
import { SettingSwitchRow } from "./shared-ui";
import type { SafehouseChatSettingsData, WeatherSnapshot, WorldCity } from "./types";
import { cachedWeather, isFresh, refreshWeather, searchCities, validCity } from "./weather";
import { worldClock, worldSettings } from "./world";

type Props = {
    data: SafehouseChatSettingsData;
    onChange: (patch: Partial<SafehouseChatSettingsData>) => void;
    characterId: string;
    roleZone?: string;
};
const field = "min-w-0 flex-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-[13px] text-slate-800";
const action = "text-[13px] text-[#405782] font-medium rounded-lg border border-slate-200 px-3 py-2 disabled:opacity-50";

function CityFields({ data, onChange, side, error, now }: Pick<Props, "data" | "onChange"> & {
    side: "user" | "char"; error?: string; now: Date;
}) {
    const user = side === "user";
    const query = data[user ? "userRealCity" : "charRealCity"];
    const city = data[user ? "userCity" : "charCity"];
    const old = data[user ? "userWeather" : "charWeather"];
    const title = user ? "我的设定" : "角色设定";
    const [matches, setMatches] = useState<WorldCity[]>([]);
    const [lookup, setLookup] = useState("");
    const revision = useRef(0);
    useEffect(() => {
        const current = ++revision.current;
        setMatches([]);
        setLookup("");
        if (!validCity(city) || isFresh(cachedWeather(city))) return;
        setLookup("正在更新天气…");
        void refreshWeather(city).then(() => {
            if (current === revision.current) setLookup("");
        }, () => {
            if (current === revision.current) setLookup("天气暂不可用，请重试");
        });
    }, [query, city]);
    async function search() {
        const current = ++revision.current;
        setLookup("正在查询地区…");
        setMatches([]);
        try {
            const results = await searchCities(query);
            if (current !== revision.current) return;
            setMatches(results);
            setLookup("");
        } catch (err) {
            if (current === revision.current) setLookup(err instanceof Error ? err.message : "请求失败，请重试");
        }
    }
    function edit(name: string, next?: WorldCity) {
        onChange(user ? { userRealCity: name, userCity: next, userWeather: undefined }
            : { charRealCity: name, charCity: next, charWeather: undefined });
        setMatches([]);
    }
    const snapshot: WeatherSnapshot | undefined = validCity(city)
        ? cachedWeather(city) ?? (old?.resolvedName === city.label ? old : undefined) : undefined;
    return <fieldset className="mx-4 my-3 min-w-0 space-y-2.5">
        <legend className="text-xs text-slate-600">{title}</legend>
        <label className="flex items-center gap-2 text-[13px] text-slate-800">虚拟位置
            <input aria-label={title + "虚拟位置"} className={field} maxLength={80} placeholder="对话中使用的地名"
                value={user ? data.userVirtualPlace : data.charVirtualPlace}
                onChange={e => onChange(user ? { userVirtualPlace: e.target.value } : { charVirtualPlace: e.target.value })} />
        </label>
        <div className="flex items-center gap-2">
            <input aria-label={title + "真实地区映射"} className={field} placeholder="输入城市名或英文名" maxLength={120}
                value={query} onChange={e => edit(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter" && query.trim() && !e.nativeEvent.isComposing) void search(); }} />
            <button type="button" className={action} onClick={search} disabled={!query.trim() || lookup.startsWith("正在")}>查找地区</button>
        </div>
        {lookup && !(lookup === "天气暂不可用，请重试" && (error || isFresh(snapshot))) &&
            <p role="status" className="text-xs text-slate-600">{lookup}</p>}
        {!!matches.length && <div className="max-h-44 overflow-auto divide-y divide-slate-100">
            {matches.map(item => <button key={[item.label, item.lat, item.lon].join()} type="button"
                className="w-full py-2 text-left text-[13px] text-[#405782]" onClick={() => edit(item.label, item)}>
                {item.label} <span className="block text-xs text-slate-600">{item.zone}</span>
            </button>)}
        </div>}
        {validCity(city) ? <div className="text-xs text-slate-600 leading-relaxed" aria-live="polite">
            <p>{city.label} · {city.zone}</p>
            <p>当地实时时间 {formatZonedPromptTimestamp(now, city.zone)}</p>
            {snapshot && <p>{!isFresh(snapshot) && "已过期 · "}{snapshot.tempC}°C · {snapshot.condition} · 更新于 {new Date(snapshot.fetchedAt).toLocaleString()}</p>}
            {error && <p className="text-rose-700">{error}</p>}
        </div> : <p className="text-xs text-slate-600">请查找并选择匹配的国家和地区。找不到时可换用英文名。</p>}
    </fieldset>;
}

export function WorldSection({ data, onChange, characterId, roleZone }: Props) {
    const [now, setNow] = useState(() => new Date());
    const [testing, setTesting] = useState(false);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [status, setStatus] = useState(() => worldSyncStatus(characterId));
    const timeAware = loadChatAppSettings().timeAware !== false;
    const world = worldSettings(data, roleZone, timeAware);
    const clock = worldClock(world, now);
    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), 30000);
        const stop = onAppEvent("world-sync-status", event => {
            if (event.characterId === characterId) setStatus(worldSyncStatus(characterId));
        });
        setStatus(worldSyncStatus(characterId));
        return () => { clearInterval(timer); stop(); };
    }, [characterId]);
    const cities = [data.userCity, data.charCity].filter(validCity);
    async function test() {
        setTesting(true);
        const failed: Record<string, string> = {};
        await Promise.all(cities.map(async city => {
            try { await refreshWeather(city, true); }
            catch (e) { failed[city.label] = e instanceof Error ? e.message : "获取天气失败，请重试"; }
        }));
        setErrors(failed);
        setTesting(false);
        setNow(new Date());
    }
    return <>
        <div className="px-4 py-3 space-y-2.5">
            <p className="text-[13.5px] font-medium text-slate-800">时间模式</p>
            <div className="grid grid-cols-3 gap-2">
                {(["real", "off", "custom"] as const).map((mode, index) =>
                    <button key={mode} type="button" aria-pressed={data.timeMode === mode}
                        className={data.timeMode === mode ? "rounded-lg bg-[#405782] text-white text-[13px] py-2" : action}
                        onClick={() => onChange({ timeMode: mode })}>{["真实", "关闭", "自定义"][index]}</button>)}
            </div>
            {data.timeMode === "custom" && <>
                <input className={field + " w-full"} type="datetime-local" aria-label="固定时间" min="1900-01-01T00:00" max="9998-12-31T23:59"
                    value={data.customTimeText} onChange={e => onChange({ customTimeText: e.target.value })} />
                <p className="text-xs text-slate-600">按我的时区固定在所选时刻，天气仍按现实更新。</p>
                {world.mode === "off" && timeAware && <p role="alert" className="text-xs text-rose-700">请选择有效的当地日期与时间，当前暂停时间感知。{data.customTimeText}</p>}
            </>}
            <p className="text-xs text-slate-600 leading-relaxed">{!timeAware ? "全局时间感知已关闭" :
                clock.systemTime ? "我 · " + clock.systemTime + "　角色 · " + (clock.characterTime || clock.systemTime) : "对话不提供当前时间"}</p>
        </div>
        <SettingSwitchRow label="异地模式" desc="用所选城市查询天气与时区，聊天中优先使用虚拟地名。"
            checked={data.longDistanceEnabled} onChange={longDistanceEnabled => onChange({ longDistanceEnabled })} />
        {data.longDistanceEnabled && <>
            <CityFields data={data} onChange={onChange} side="user" error={errors[data.userRealCity]} now={now} />
            <CityFields data={data} onChange={onChange} side="char" error={errors[data.charRealCity]} now={now} />
            <SettingSwitchRow label="不计时差（天气照映射）" desc="两边共用我的时间，分别获取天气。"
                checked={data.weatherOnlyNoTimezone} onChange={weatherOnlyNoTimezone => onChange({ weatherOnlyNoTimezone })} />
            <div className="px-4 py-3">
                <button type="button" onClick={test} disabled={testing || !cities.length} className={action + " w-full"}>
                    {testing ? "正在获取…" : Object.keys(errors).length ? "重试天气获取" : "测试天气获取"}
                </button>
                <p className="mt-2 text-xs text-slate-600">天气与地区数据来自 Open-Meteo 和 GeoNames。</p>
            </div>
        </>}
        <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div role="status" className="text-xs text-slate-600 leading-relaxed min-w-0 break-words">
                {status.pending ? "正在同步…" : status.error || (status.successAt ? "云端已确认设置" : "仅保存在本机")}
                {status.successAt && <p>上次成功 {new Date(status.successAt).toLocaleString()}</p>}
            </div>
            <button type="button" className={action + " shrink-0"} disabled={status.pending || status.unavailable}
                onClick={() => scheduleWorldSync(characterId, true)}>同步设定</button>
        </div>
    </>;
}
