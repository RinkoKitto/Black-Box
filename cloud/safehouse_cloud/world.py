"""World snapshots for background prompts. Scheduling always uses the real clock."""
from __future__ import annotations

from concurrent.futures import Future
from datetime import datetime, timezone
import json
import math
import threading
import time
from typing import Any
from urllib.parse import urlencode
from urllib.request import urlopen
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def zone(name: str) -> ZoneInfo:
    if not isinstance(name, str) or len(name) > 80:
        raise ValueError("invalid timezone")
    try:
        return ZoneInfo(name)
    except (ValueError, ZoneInfoNotFoundError) as exc:
        raise ValueError("unknown timezone") from exc


def normalize_world(raw: dict[str, Any]) -> dict[str, Any]:
    """Only city centroids, virtual names and clock settings belong in this snapshot."""
    if not isinstance(raw, dict) or raw.get("mode") not in ("real", "off", "custom"):
        raise ValueError("invalid world")
    world = {"mode": raw["mode"]}
    for field in ("userZone", "characterZone"):
        world[field] = zone(raw.get(field)).key
    if world["mode"] == "custom":
        fixed = raw.get("fixedAtMs")
        if type(fixed) is not int or not -2208988800000 <= fixed <= 253370678400000:
            raise ValueError("invalid custom time")
        world["fixedAtMs"] = fixed
    for side in ("user", "character"):
        if side not in raw:
            continue
        point = raw[side]
        if not isinstance(point, dict):
            raise ValueError("invalid mapping")
        place = {"name": str(point.get("name", "")).strip()[:80]}
        if "lat" in point or "lon" in point:
            for field, limit in (("lat", 90), ("lon", 180)):
                value = point.get(field)
                if type(value) not in (float, int) or not -limit <= value <= limit:
                    raise ValueError("invalid coordinates")
                place[field] = round(value, 2)
        world[side] = place
    return world


def condition(code: int) -> str:
    if code in (0, 1, 2, 3):
        return ("晴", "大部晴朗", "多云", "阴")[code]
    for codes, label in (
        ((45, 48), "雾"), ((51, 53, 55), "毛毛雨"), ((56, 57, 66, 67), "冻雨"),
        ((61, 63, 65), "雨"), ((71, 73, 75, 77), "雪"), ((80, 81, 82), "阵雨"),
        ((85, 86), "阵雪"), ((95, 96, 99), "雷暴"),
    ):
        if code in codes:
            return label
    return f"天气代码 {code}"


def fetch_weather(lat: float, lon: float) -> str:
    query = urlencode({"latitude": lat, "longitude": lon, "current": "temperature_2m,weather_code,is_day", "timeformat": "unixtime"})
    with urlopen("https://api.open-meteo.com/v1/forecast?" + query, timeout=4) as response:
        current = json.loads(response.read(65536))["current"]
    temp, code = current["temperature_2m"], current["weather_code"]
    if type(temp) not in (int, float) or not math.isfinite(temp) or type(code) is not int:
        raise ValueError("invalid weather")
    if type(current.get("time")) is not int or abs(time.time() - current["time"]) > 7200:
        raise ValueError("expired weather")
    return f"{temp:g}°C，{condition(code)}"


class WeatherCache:
    """Share in-flight requests for a city. Cool down failures instead of polling on every tick."""
    def __init__(self, fetch=fetch_weather):
        self.fetch = fetch
        self._lock = threading.Lock()
        self._entries: dict[tuple[float, float], tuple[float, str]] = {}
        self._busy: dict[tuple[float, float], Future[str]] = {}

    def get(self, lat: float, lon: float) -> str:
        key = lat, lon
        with self._lock:
            expires, cached = self._entries.get(key, (0, ""))
            if expires > time.monotonic():
                return cached
            pending = self._busy.get(key)
            if pending is None:
                self._busy[key] = Future()
        if pending:
            try:
                return pending.result(timeout=9)
            except TimeoutError:
                return ""
        result = ""
        try:
            for _ in range(2):
                try:
                    result = self.fetch(lat, lon)
                    break
                except (OSError, ValueError, TypeError, KeyError):
                    continue
        finally:
            with self._lock:
                self._busy.pop(key).set_result(result)
                now = time.monotonic()
                self._entries = {k: v for k, v in self._entries.items() if v[0] > now}
                self._entries[key] = (now + (1200 if result else 120), result)
        return result


def world_prompt(world: dict[str, Any], now_ms: int, weather: WeatherCache) -> str:
    lines = []
    instant = datetime.fromtimestamp(world.get("fixedAtMs", now_ms) / 1000, tz=timezone.utc)
    if world["mode"] != "off":
        for side, label in (("user", "用户"), ("character", "角色")):
            zone_name = world[side + "Zone"]
            clock = instant.astimezone(zone(zone_name))
            weekday = "一二三四五六日"[clock.weekday()]
            lines.append(f"{label}当地时间：{clock:%Y-%m-%d %H:%M} {zone_name} 星期{weekday}")
    for side, label in (("user", "用户"), ("character", "角色")):
        place = world.get(side, {})
        details = [place["name"]] if place.get("name") else []
        if "lat" in place:
            report = weather.get(place["lat"], place["lon"])
            details.append(report or "天气暂不可用")
        if details:
            lines.append(f"{label}所在地：" + "，".join(details))
    return "\n".join(lines)
