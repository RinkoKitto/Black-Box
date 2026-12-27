"""Autonomous heartbeat engine: randomized jitter wakeups + realistic-mode LLM judgment."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import logging
import random
import re
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Callable

from .store import CloudStore
from .world import WeatherCache, world_prompt, zone

TZ_SHANGHAI = timezone(timedelta(hours=8))

DECISION_SYSTEM_PROMPT = (
    "你正在扮演指定角色。请结合人设、提供的环境与近期互动信息以及主动度设定，判断是否想主动给用户发消息。"
    "不要猜测未提供的时间、天气或聊天内容。仅发送文字，不要输出表情包指令。\n"
    "规则：\n"
    "1. 如果你觉得此刻没必要打扰、刚聊完不久、或按人设你现在不会主动找对方，请返回 {\"send\": false, \"messages\": []}。\n"
    "2. 如果你想主动发消息，请用角色自然口吻返回 1 到 3 条简短真实的消息，不要像机器人报时。\n"
    "3. 如本轮主动联系需要使用工具，在消息里自然说明打算做什么，设 toolFollowup 为 true，手机会自行判断和执行。不要声称已经完成，不输出工具代码。普通问候用 false。\n"
    "4. 严格只输出 JSON：{\"send\": true, \"messages\": [\"第一句\", \"第二句\"], \"toolFollowup\": false} 或 {\"send\": false, \"messages\": []}\n"
)


def is_in_dnd(now_dt: datetime, dnd_enabled: bool, dnd_start: str, dnd_end: str) -> bool:
    if not dnd_enabled or not dnd_start or not dnd_end:
        return False
    try:
        sh, sm = (int(x) for x in dnd_start.split(":")[:2])
        eh, em = (int(x) for x in dnd_end.split(":")[:2])
    except (ValueError, AttributeError):
        return False
    cur = now_dt.hour * 60 + now_dt.minute
    start = sh * 60 + sm
    end = eh * 60 + em
    if start == end:
        return False
    if start < end:
        return start <= cur < end
    # 跨午夜（例如 23:30 到 07:30）
    return cur >= start or cur < end


def compute_next_wake_ms(
    now_ms: int,
    interval_value: int,
    interval_unit: str,
    frequency: str = "medium",
    *,
    rng: random.Random | None = None,
) -> int:
    """Calculate next wakeup with ±40% randomized jitter so messages feel genuinely spontaneous."""
    base_minutes = max(1, int(interval_value or 5)) * (60 if interval_unit == "hours" else 1)
    freq_scale = {"high": 0.65, "medium": 1.0, "low": 1.5}.get(frequency, 1.0)
    target_ms = base_minutes * 60_000 * freq_scale
    r = rng or random
    jitter = r.uniform(0.6, 1.4)
    return int(now_ms + max(60_000, target_ms * jitter))


def _extract_json(text: str) -> dict[str, Any]:
    raw = (text or "").strip()
    if raw.startswith("```"):
        lines = raw.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        raw = "\n".join(lines).strip()
    start = raw.find("{")
    end = raw.rfind("}")
    if start < 0 or end < start:
        raise ValueError("LLM did not return JSON")
    return json.loads(raw[start : end + 1])


def call_openai_compatible(api: dict[str, Any], system_prompt: str, user_prompt: str, timeout_sec: int = 45) -> dict[str, Any]:
    base_url = str(api.get("baseUrl") or "").strip().rstrip("/")
    api_key = str(api.get("apiKey") or "").strip()
    model = str(api.get("model") or "").strip()
    if not base_url or not api_key or not model:
        raise ValueError("Missing API baseUrl / apiKey / model")

    url = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
    payload = json.dumps(
        {
            "model": model,
            "temperature": 0.85,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    content = data["choices"][0]["message"]["content"]
    return _extract_json(content)


def send_push_webhook(webhook_url: str, title: str, body: str) -> None:
    """Optional instant phone push webhook (e.g. ntfy.sh / Gotify / Bark)."""
    url = (webhook_url or "").strip()
    if not url:
        return
    try:
        req = urllib.request.Request(
            url,
            data=body.encode("utf-8"),
            headers={"Title": title.encode("utf-8").decode("latin-1", errors="ignore") or "Safehouse"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=8).read()
    except Exception:
        pass


class HeartbeatBusy(RuntimeError):
    """A manual trigger collided with an in-flight heartbeat."""


class HeartbeatEngine:
    def __init__(
        self,
        store: CloudStore,
        *,
        on_new_message: Callable[[dict[str, Any]], None] | None = None,
        llm_caller: Callable[[dict[str, Any], str, str], dict[str, Any]] = call_openai_compatible,
        push_webhook_url: str = "",
    ):
        self.store = store
        self.on_new_message = on_new_message
        self.llm_caller = llm_caller
        self.push_webhook_url = push_webhook_url
        self.weather = WeatherCache()
        self._stop = threading.Event()
        self._tick_lock = threading.Lock()
        self._thread: threading.Thread | None = None

    def start(self, poll_interval_sec: float = 30.0) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, args=(poll_interval_sec,), daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread and self._thread is not threading.current_thread():
            self._thread.join(timeout=3)

    def _loop(self, poll_interval_sec: float) -> None:
        while not self._stop.is_set():
            try:
                self.tick(force=False)
            except Exception:
                pass
            self._stop.wait(poll_interval_sec)

    def tick(self, *, force: bool = False, now_ms: int | None = None) -> list[dict[str, Any]]:
        # HTTP triggers and the scheduler share this engine. Never queue a second
        # generation behind a slow model request.
        if not self._tick_lock.acquire(blocking=False):
            if force:
                raise HeartbeatBusy()
            return []
        try:
            return self._tick(force, now_ms)
        finally:
            self._tick_lock.release()

    def _tick(self, force: bool, now_ms: int | None) -> list[dict[str, Any]]:
        state = self.store.load_state()
        if not state:
            return []

        bg = state.get("bgConfig") or {}
        if not force and not bg.get("enabled"):
            return []

        device_zone = zone(bg["deviceZone"]) if bg.get("deviceZone") else TZ_SHANGHAI

        def clock_ms() -> int:
            return int(time.time() * 1000) if now_ms is None else int(now_ms)

        def allowed(stamp: int) -> bool:
            return not self._stop.is_set() and (force or not is_in_dnd(
                datetime.fromtimestamp(stamp / 1000, tz=device_zone),
                bool(bg.get("dndEnabled")), str(bg.get("dndStart") or ""),
                str(bg.get("dndEnd") or ""),
            ))

        api = state.get("api") or {}
        characters = state.get("characters") or []
        results: list[dict[str, Any]] = []

        for char in characters:
            cur_ms = clock_ms()
            if not allowed(cur_ms):
                break
            now_dt = datetime.fromtimestamp(cur_ms / 1000, tz=device_zone)
            char_id = str(char.get("characterId") or "")
            char_name = str(char.get("name") or char_id)
            if not char_id:
                continue

            sched = self.store.get_schedule(char_id)

            def count_for(day: str) -> int:
                return sched["daily_count"] if sched and sched["daily_date"] == day else 0

            def is_current(current: dict) -> bool:
                return (allowed(clock_ms()) and current.get("bgConfig", {}) == bg
                        and (current.get("api") or {}) == api
                        and char in current.get("characters", []))

            if not force and sched and cur_ms < int(sched["next_wake_ms"]):
                continue

            owner = None

            def finish(messages: list[str], followup: bool = False):
                completed = clock_ms()
                day = datetime.fromtimestamp(completed / 1000, tz=device_zone).date().isoformat()
                next_wake = compute_next_wake_ms(
                    completed, int(bg.get("intervalValue") or 5), str(bg.get("intervalUnit") or "hours"),
                    str(char.get("frequency") or "medium"),
                )
                return self.store.finish_round(char_id, char_name, sched, next_wake, day,
                                               count_for(day), completed, messages, followup, is_current, owner)

            if not force and (sched is None or (
                char.get("limitCountEnabled")
                and count_for(now_dt.date().isoformat()) >= int(char.get("maxProactiveCount") or 3)
            )):
                finish([])
                continue
            if not is_current(self.store.load_state() or {}):
                continue
            world = char.get("world")
            context = world_prompt(world, cur_ms, self.weather) if world else f"当前时间：{now_dt:%Y-%m-%d %H:%M}"
            recent_lines = char.get("recentActivity") or "\n".join(
                f"{'用户' if m.get('role') == 'user' else char_name}：{m.get('content', '')}"
                for m in (char.get("recentMessages") or [])[-12:]
            ) or "（暂无最近对话）"

            user_prompt = (
                f"{context}\n"
                f"{char.get('languagePrompt', '')}\n"
                f"角色名：{char_name}\n"
                f"角色人设：\n{char.get('persona', '')}\n\n"
                f"后台偏好：真人模式={'开启' if char.get('realisticMode', True) else '关闭'}，"
                f"退让程度={char.get('restraint', 'normal')}，主动度调整={char.get('proactivityOffset', 0)}%\n\n"
                f"【最近对话】\n{recent_lines}\n"
            )

            with self.store.generation_lease(char_id, sched) as owner:
                if owner is None:
                    if force:
                        results.append({"characterId": char_id, "characterName": char_name,
                                        "status": "error", "error": "该角色正在生成消息，请稍后再试"})
                    continue
                if not is_current(self.store.load_state() or {}):
                    continue
                try:
                    decision = self.llm_caller(api, DECISION_SYSTEM_PROMPT, user_prompt)
                except Exception as exc:
                    finish([])
                    results.append({"characterId": char_id, "characterName": char_name, "status": "error", "error": str(exc)})
                    continue

                should_send = decision.get("send") is True
                raw_msgs = decision.get("messages") if isinstance(decision.get("messages"), list) else []
                clean_msgs = []
                for message in raw_msgs:
                    if not isinstance(message, str):
                        continue
                    text = re.sub(r"[\[【]\s*(?:表情包?|贴纸|貼紙|sticker|stamp|スタンプ|CHAT_EMOJI)\s*[:：][^\]】]*[\]】]", "", message, flags=re.I).strip()
                    if text:
                        clean_msgs.append(text)
                    if len(clean_msgs) == 3:
                        break

                emitted = finish(clean_msgs if should_send else [], decision.get("toolFollowup") is True)
            if emitted is None:
                continue
            if not emitted:
                results.append({"characterId": char_id, "characterName": char_name, "status": "skipped", "messages": []})
                continue

            # SQLite is authoritative. A failed live notification can be recovered by pulling.
            for msg_obj in emitted:
                if self.on_new_message:
                    try:
                        self.on_new_message(msg_obj)
                    except Exception:
                        logging.warning("Live notification failed for %s", msg_obj["id"])
                if self.push_webhook_url:
                    send_push_webhook(self.push_webhook_url, char_name, msg_obj["content"])

            results.append({"characterId": char_id, "characterName": char_name, "status": "sent", "messages": emitted})

        return results
