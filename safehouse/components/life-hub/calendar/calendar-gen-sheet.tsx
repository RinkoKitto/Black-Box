"use client";

import { useState } from "react";
import { Plane, Plus, Sparkles, Trash2, X, Zap } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import {
  DEFAULT_CALENDAR_PROMPT_PRESET,
  loadCalendarGenSettings,
  saveCalendarGenSettings,
  type CalendarGenSettings,
} from "@/lib/life-hub/calendar-ext";

export function CalendarGenSheet({
  characterId,
  characterName,
  generating,
  onClose,
  onStartGenerate,
}: {
  characterId: string;
  characterName: string;
  generating: boolean;
  onClose: () => void;
  onStartGenerate: (duration: "day" | "week", extraPrompt: string) => void;
}) {
  const [settings, setSettings] = useState<CalendarGenSettings>(() => loadCalendarGenSettings());
  const [duration, setDuration] = useState<"day" | "week">("day");
  const [newType, setNewType] = useState("");
  const [showTravelForm, setShowTravelForm] = useState(false);
  const [travelDest, setTravelDest] = useState("");
  const [travelStart, setTravelStart] = useState("");
  const [travelEnd, setTravelEnd] = useState("");

  const patch = (p: Partial<CalendarGenSettings>) => {
    const next = saveCalendarGenSettings(p);
    setSettings(next);
  };

  const charTravels = settings.travelPlans.filter(t => t.characterId === characterId);

  const handleAddType = () => {
    const clean = newType.trim();
    if (!clean || settings.suddenTypes.includes(clean)) return;
    patch({ suddenTypes: [...settings.suddenTypes, clean] });
    setNewType("");
  };

  const handleAddTravel = () => {
    if (!travelDest.trim()) return;
    const item = {
      id: `tr_${Date.now()}`,
      characterId,
      destination: travelDest.trim(),
      startDate: travelStart || "近期",
      endDate: travelEnd || "",
    };
    patch({ travelPlans: [...settings.travelPlans, item] });
    setTravelDest("");
    setTravelStart("");
    setTravelEnd("");
    setShowTravelForm(false);
  };

  const buildExtraPrompt = () => {
    const parts: string[] = [];
    if (settings.customPromptPreset?.trim()) {
      parts.push(settings.customPromptPreset.trim());
    }
    if (settings.templatePreset.trim()) {
      parts.push(`角色作息模板：${settings.templatePreset.trim()}`);
    }
    if (settings.suddenEventsEnabled) {
      const styleMap = {
        daily: "细腻日常",
        drama: "戏剧冲突",
        humor: "轻松幽默",
        custom: settings.suddenCustomStyle || "自然随机",
      };
      const freqMap = { low: "克制（偶尔）", medium: "适中（可穿插1条）", high: "抓马（可穿插1-2条）" };
      parts.push(
        `允许穿插突发事件（标题前加⚡）：风格=${styleMap[settings.suddenStyle]}，频率=${freqMap[settings.suddenFrequency]}，可选类型=${settings.suddenTypes.join("、")}`,
      );
    }
    if (charTravels.length > 0) {
      parts.push(
        `出行计划：${charTravels.map(t => `${t.destination}(${t.startDate}${t.endDate ? `~${t.endDate}` : ""})`).join("；")}`,
      );
    }
    return parts.join("\n");
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="sh-cal-sheet w-full max-w-[430px] p-5 space-y-4 max-h-[88vh] overflow-y-auto"
        style={{ paddingBottom: "calc(24px + env(safe-area-inset-bottom, 0px))" }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="text-[16px] font-bold text-[#141824]">生成 {characterName} 的行程</div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full bg-black/5 text-[#5e677c]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 1. 生成时长 */}
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-[#5e677c]">生成时长</div>
          <div className="grid grid-cols-2 gap-2 rounded-2xl bg-black/5 p-1">
            {(["day", "week"] as const).map(d => (
              <button
                key={d}
                type="button"
                onClick={() => setDuration(d)}
                className={`py-2 rounded-xl text-[13px] font-semibold transition ${
                  duration === d ? "bg-white text-[#007aff] shadow-xs" : "text-[#5e677c]"
                }`}
              >
                {d === "day" ? "1 天" : "1 周"}
              </button>
            ))}
          </div>
        </div>

        {/* 2. 推进方式（双模式自由切换） */}
        <div className="rounded-2xl bg-[#edf5ff] border border-[#007aff]/15 p-3.5 space-y-2">
          <div className="text-[12.5px] font-bold text-[#141824]">轨迹推进方式</div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => patch({ revealMode: "pregen_unlock" })}
              className={`py-2 px-2 rounded-xl text-[12px] font-semibold border transition ${
                settings.revealMode === "pregen_unlock"
                  ? "bg-[#007aff] text-white border-[#007aff]"
                  : "bg-white/80 text-[#3a4256] border-white"
              }`}
            >
              预生成·到点解锁
            </button>
            <button
              type="button"
              onClick={() => patch({ revealMode: "realtime_step" })}
              className={`py-2 px-2 rounded-xl text-[12px] font-semibold border transition ${
                settings.revealMode === "realtime_step"
                  ? "bg-[#007aff] text-white border-[#007aff]"
                  : "bg-white/80 text-[#3a4256] border-white"
              }`}
            >
              到点实时调 API
            </button>
          </div>
          <div className="text-[11px] text-[#5e677c] leading-relaxed">
            {settings.revealMode === "pregen_unlock"
              ? "一次生成全天藏在后台，未到时间不剧透，省 API 且作息连贯。"
              : "随时间推进实时调 API 续写下一段轨迹，自动融入你们刚聊过的内容。"}
          </div>
          {settings.revealMode === "realtime_step" && (
            <div className="pt-1.5 border-t border-[#007aff]/12 space-y-1.5">
              <div className="text-[11.5px] font-semibold text-[#354056]">实时调用间隔</div>
              <div className="grid grid-cols-4 gap-1.5">
                {([
                  ["1h", "每 1 小时"],
                  ["2h", "每 2 小时"],
                  ["3h", "每 3 小时"],
                  ["random", "完全随机"],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => patch({ realtimeInterval: val })}
                    className={`py-1.5 rounded-xl text-[11px] font-semibold transition ${
                      settings.realtimeInterval === val
                        ? "bg-[#007aff] text-white"
                        : "bg-white/85 text-[#5e677c]"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="text-[10.5px] text-[#6b7489]">
                {settings.realtimeInterval === "random"
                  ? "完全随机模式会在 1.5 ~ 4 小时之间自然随机触发，更有真人感。"
                  : `每隔 ${settings.realtimeInterval.replace("h", " 小时")} 自动续写一段最新轨迹。`}
              </div>
            </div>
          )}
        </div>

        {/* 3. 行程模板预设 */}
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-[#5e677c]">行程模板预设</div>
          <textarea
            rows={2}
            value={settings.templatePreset}
            onChange={e => patch({ templatePreset: e.target.value })}
            placeholder="输入该角色的日常作息模式（如：07:00 晨跑、上午值守训练、晚上独处看书...）"
            className="w-full rounded-2xl border border-black/10 bg-white/90 p-3 text-[12.5px] outline-none resize-none"
          />
        </div>

        {/* 3.5 日程生成预设提示词 */}
        <div className="rounded-2xl bg-white/85 border border-white p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13px] font-bold text-[#141824]">生成预设提示词</div>
              <div className="text-[11px] text-[#7b849b]">控制 AI 写日程的口吻、留白与忙碌等级规则</div>
            </div>
            <button
              type="button"
              onClick={() => patch({ customPromptPreset: DEFAULT_CALENDAR_PROMPT_PRESET })}
              className="text-[11px] font-semibold text-[#007aff]"
            >
              恢复默认
            </button>
          </div>
          <textarea
            rows={4}
            value={settings.customPromptPreset}
            onChange={e => patch({ customPromptPreset: e.target.value })}
            placeholder="自定义日程生成提示词..."
            className="w-full rounded-xl border border-black/10 bg-[#f8fbff] p-2.5 text-[12px] leading-relaxed outline-none resize-none"
          />
        </div>

        {/* 4. 自动生成行程 */}
        <div className="rounded-2xl bg-white/85 border border-white p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13px] font-bold text-[#141824]">自动生成行程</div>
              <div className="text-[11px] text-[#7b849b]">打开日历时自动补齐当日行程</div>
            </div>
            <Toggle checked={settings.autoGenerate} onChange={v => patch({ autoGenerate: v })} />
          </div>
          {settings.autoGenerate && (
            <div className="grid grid-cols-2 gap-1.5">
              {(["same_day", "day_before"] as const).map(t => (
                <button
                  key={t}
                  type="button"
                  onClick={() => patch({ autoTiming: t })}
                  className={`py-1.5 rounded-xl text-[12px] font-semibold ${
                    settings.autoTiming === t ? "bg-[#007aff] text-white" : "bg-[#f0f4fa] text-[#5e677c]"
                  }`}
                >
                  {t === "same_day" ? "当天生成" : "提早一天"}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 5. ⚡ 突发事件 */}
        <div className="rounded-2xl bg-white/85 border border-white p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-[#ff9500]" />
              <div>
                <div className="text-[13px] font-bold text-[#141824]">突发事件</div>
                <div className="text-[11px] text-[#7b849b]">跟着日程一起产出，不多花 API</div>
              </div>
            </div>
            <Toggle
              checked={settings.suddenEventsEnabled}
              onChange={v => patch({ suddenEventsEnabled: v })}
            />
          </div>

          {settings.suddenEventsEnabled && (
            <div className="space-y-2.5 pt-1 border-t border-black/5">
              <div>
                <div className="text-[11.5px] font-semibold text-[#5e677c] mb-1">事件文风</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {([
                    ["daily", "细腻日常"],
                    ["drama", "戏剧冲突"],
                    ["humor", "轻松幽默"],
                    ["custom", "自定义"],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => patch({ suddenStyle: key })}
                      className={`py-1.5 rounded-xl text-[11px] font-semibold ${
                        settings.suddenStyle === key ? "bg-[#007aff] text-white" : "bg-[#f0f4fa] text-[#5e677c]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {settings.suddenStyle === "custom" && (
                  <textarea
                    rows={2}
                    value={settings.suddenCustomStyle}
                    onChange={e => patch({ suddenCustomStyle: e.target.value })}
                    className="mt-2 w-full rounded-xl border border-black/10 bg-white p-2.5 text-[12px] outline-none resize-none"
                  />
                )}
              </div>

              <div>
                <div className="text-[11.5px] font-semibold text-[#5e677c] mb-1">频率</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    ["low", "克制"],
                    ["medium", "适中"],
                    ["high", "抓马"],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => patch({ suddenFrequency: key })}
                      className={`py-1.5 rounded-xl text-[11.5px] font-semibold ${
                        settings.suddenFrequency === key ? "bg-[#007aff] text-white" : "bg-[#f0f4fa] text-[#5e677c]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11.5px] font-semibold text-[#5e677c] mb-1">事件类型标签</div>
                <div className="flex flex-wrap gap-1.5">
                  {settings.suddenTypes.map(tag => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#007aff]/12 text-[#007aff]"
                    >
                      {tag}
                      <button
                        type="button"
                        onClick={() => patch({ suddenTypes: settings.suddenTypes.filter(t => t !== tag) })}
                        className="opacity-60 hover:opacity-100"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-1.5 mt-2">
                  <input
                    type="text"
                    value={newType}
                    onChange={e => setNewType(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") handleAddType(); }}
                    placeholder="+ 自定义类型（如：基地日常、突发任务）"
                    className="flex-1 rounded-xl border border-black/10 bg-white px-2.5 py-1 text-[12px] outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddType}
                    className="px-3 py-1 rounded-xl bg-[#007aff]/12 text-[#007aff] text-[12px] font-semibold"
                  >
                    添加
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 6. ✈️ 出行计划 */}
        <div className="rounded-2xl bg-white/85 border border-white p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Plane className="w-4 h-4 text-[#007aff]" />
              <div>
                <div className="text-[13px] font-bold text-[#141824]">出行计划</div>
                <div className="text-[11px] text-[#7b849b]">{characterName} 去外地 / 出差 / 休假的安排</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowTravelForm(v => !v)}
              className="px-2.5 py-1 rounded-full bg-[#007aff]/12 text-[#007aff] text-[11.5px] font-semibold inline-flex items-center gap-0.5"
            >
              <Plus className="w-3 h-3" />
              新增
            </button>
          </div>
          {showTravelForm && (
            <div className="space-y-2 pt-1">
              <input
                type="text"
                value={travelDest}
                onChange={e => setTravelDest(e.target.value)}
                placeholder="目的地（如：曼彻斯特、苏格兰高地）"
                className="w-full rounded-xl border border-black/10 bg-white px-3 py-1.5 text-[12.5px] outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={travelStart}
                  onChange={e => setTravelStart(e.target.value)}
                  className="rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-[12px]"
                />
                <input
                  type="date"
                  value={travelEnd}
                  onChange={e => setTravelEnd(e.target.value)}
                  className="rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-[12px]"
                />
              </div>
              <button
                type="button"
                onClick={handleAddTravel}
                className="w-full py-1.5 rounded-xl bg-[#007aff] text-white text-[12px] font-semibold"
              >
                保存出行计划
              </button>
            </div>
          )}
          {charTravels.length > 0 && (
            <div className="space-y-1">
              {charTravels.map(t => (
                <div key={t.id} className="flex items-center justify-between text-[12px] bg-[#f4f8ff] rounded-xl px-3 py-1.5">
                  <span className="font-medium text-[#141824]">
                    ✈️ {t.destination} <span className="text-[#7b849b] font-normal">{t.startDate}{t.endDate ? ` ~ ${t.endDate}` : ""}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => patch({ travelPlans: settings.travelPlans.filter(x => x.id !== t.id) })}
                    className="text-[#b0bac9] hover:text-[#ff2d55]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Start button */}
        <button
          type="button"
          disabled={generating}
          onClick={() => {
            onStartGenerate(duration, buildExtraPrompt());
            onClose();
          }}
          className="w-full py-3 rounded-full bg-[#007aff] text-white text-[14.5px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-md active:scale-[0.99] disabled:opacity-60"
        >
          <Sparkles className="w-4 h-4" />
          {generating ? "正在生成行程..." : "开始生成行程"}
        </button>
      </div>
    </div>
  );
}
