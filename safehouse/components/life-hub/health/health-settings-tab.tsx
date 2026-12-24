"use client";

import { useMemo, useState } from "react";
import { Eye, EyeOff, Heart, Palette, RefreshCw, Search } from "lucide-react";
import { AppStyleButton } from "@/components/ui/app-style-drawer";
import { Avatar } from "@/components/ui/primitives";
import { Input, Toggle } from "@/components/ui/form";
import type { Character } from "@/lib/character-types";
import { updateHealthConfig } from "@/lib/life-hub/storage";
import { syncHealthConnect } from "@/lib/life-hub/health-connect";
import type { HealthShareFlags, HealthState } from "@/lib/life-hub/types";

const SHARE_ITEMS: Array<{ key: keyof HealthShareFlags; label: string }> = [
  { key: "period", label: "月经" },
  { key: "sleep", label: "睡眠" },
  { key: "steps", label: "步数" },
  { key: "stress", label: "压力" },
  { key: "exercise", label: "运动" },
  { key: "weight", label: "体重" },
  { key: "water", label: "喝水" },
  { key: "bodyFat", label: "体脂率" },
  { key: "medication", label: "用药" },
];

export function HealthSettingsTab({
  health,
  characters,
}: {
  health: HealthState;
  characters: Character[];
}) {
  const [charSearch, setCharSearch] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const filteredChars = useMemo(() => {
    const q = charSearch.trim().toLowerCase();
    if (!q) return characters;
    return characters.filter(c => c.name.toLowerCase().includes(q));
  }, [characters, charSearch]);

  const handleSync = async () => {
    setSyncing(true);
    setSyncNotice(null);
    const res = await syncHealthConnect();
    setSyncing(false);
    setSyncNotice({ ok: res.ok, text: res.message });
  };

  return (
    <div className="space-y-4">
      <div className="sh-health-title px-1">设置</div>

      {/* 1. Health Connect 同步 */}
      <div className="sh-glass-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[14px] font-semibold text-[#17171b] flex items-center gap-1.5">
              <Heart className="w-4 h-4 text-[#ff2d55]" />
              Health Connect 同步
            </div>
            <div className="text-[11px] text-[#747784] mt-0.5">
              支持安卓真机 Health Connect 或局域网盒子健康接口
            </div>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={handleSync}
            className="px-3.5 py-1.5 rounded-full text-[12px] font-semibold bg-[#007aff] text-white inline-flex items-center gap-1 shrink-0 shadow-sm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
            同步
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {([
            ["android_native", "安卓原生"],
            ["bridge_http", "盒子/接口"],
            ["manual", "纯手动"],
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => updateHealthConfig({ syncMode: mode })}
              className={`py-1.5 rounded-full text-[12px] font-semibold border transition ${
                health.config.syncMode === mode
                  ? "bg-[#007aff]/12 text-[#007aff] border-[#007aff]"
                  : "bg-white/60 text-[#626572] border-white/85"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {health.config.syncMode === "bridge_http" && (
          <div className="space-y-2 pt-1">
            <Input
              placeholder="健康同步接口 URL（如 http://192.168.0.113:xxxx/health/today）"
              value={health.config.bridgeUrl}
              onChange={e => updateHealthConfig({ bridgeUrl: e.target.value })}
            />
            <div className="relative">
              <Input
                type={showToken ? "text" : "password"}
                className="pr-10"
                placeholder="访问 Token（可选）"
                value={health.config.bridgeToken}
                onChange={e => updateHealthConfig({ bridgeToken: e.target.value })}
              />
              <button
                type="button"
                onClick={() => setShowToken(v => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}

        {syncNotice && (
          <div
            className={`rounded-2xl px-3 py-2 text-[11.5px] ${
              syncNotice.ok ? "bg-[#34c759]/12 text-[#16883e]" : "bg-[#ff9500]/12 text-[#d97700]"
            }`}
          >
            {syncNotice.text}
          </div>
        )}
      </div>

      {/* 2. 健康搭子 */}
      <div className="sh-glass-card p-4 space-y-3">
        <div>
          <div className="text-[14px] font-semibold text-[#17171b]">健康搭子</div>
          <div className="text-[11px] text-[#747784]">
            选一个角色陪你，「今天」页面圆环中央就会显示 TA，并按你的身体状态陪你说话
          </div>
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#747784] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={charSearch}
            onChange={e => setCharSearch(e.target.value)}
            placeholder="搜索角色"
            className="w-full rounded-2xl bg-white/70 border border-white/90 pl-8 pr-3 py-1.5 text-[12.5px] outline-none"
          />
        </div>
        <div className="flex gap-3 overflow-x-auto pb-1">
          {filteredChars.map(c => {
            const active = health.config.buddyCharacterId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => updateHealthConfig({ buddyCharacterId: c.id })}
                className="flex flex-col items-center gap-1 shrink-0 w-14"
              >
                <div className={`rounded-full p-0.5 ${active ? "ring-2 ring-[#007aff]" : ""}`}>
                  <Avatar src={c.avatar || undefined} name={c.name} size="md" />
                </div>
                <span className={`text-[11px] truncate w-full text-center ${active ? "text-[#007aff] font-semibold" : "text-[#626572]"}`}>
                  {c.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. 让角色知道（9 项精细开关） */}
      <div className="sh-glass-card p-4 space-y-1">
        <div className="pb-2">
          <div className="text-[14px] font-semibold text-[#17171b]">让角色知道</div>
          <div className="text-[11px] text-[#747784]">
            开启后，聊天时角色会自然感知并关心你对应的身体状态；关掉的项角色不会知道。
          </div>
        </div>
        <div className="divide-y divide-[rgba(80,90,120,0.1)]">
          {SHARE_ITEMS.map(item => (
            <div key={item.key} className="py-2.5 flex items-center justify-between">
              <span className="text-[13.5px] font-medium text-[#17171b]">{item.label}</span>
              <Toggle
                checked={health.config.shareFlags[item.key]}
                onChange={v =>
                  updateHealthConfig({
                    shareFlags: { ...health.config.shareFlags, [item.key]: v },
                  })
                }
              />
            </div>
          ))}
        </div>
        <div className="pt-2 text-[11px] text-[#747784]">
          打开「用药」后，药过点还没吃，角色会在聊天里顺口提醒你。
        </div>
      </div>

      {/* 4. 让角色帮你记录 */}
      <div className="sh-glass-card p-4 space-y-2">
        <div className="text-[14px] font-semibold text-[#17171b]">让角色帮你记录</div>
        <div className="text-[11px] text-[#747784]">
          开启后，聊天中你提到的步数 / 睡眠 / 喝水 / 吃过药了，角色会自动帮你记进健康 App。
        </div>
        <div className="pt-1 flex items-center justify-between">
          <span className="text-[13.5px] font-semibold text-[#17171b]">允许角色记录健康数据</span>
          <Toggle
            checked={health.config.allowCharacterRecord}
            onChange={v => updateHealthConfig({ allowCharacterRecord: v })}
          />
        </div>
      </div>

      {/* 5. 健康页面专属美化 */}
      <div className="sh-glass-card p-4 flex items-center justify-between gap-3">
        <div>
          <div className="text-[14px] font-semibold text-[#17171b] flex items-center gap-1.5">
            <Palette className="w-4 h-4 text-[#007aff]" />
            健康页面美化
          </div>
          <div className="text-[11px] text-[#747784] mt-0.5">
            切换主题色调或粘贴自定义 CSS，仅对健康 App 生效
          </div>
        </div>
        <AppStyleButton appId="health" label="美化" />
      </div>
    </div>
  );
}
