"use client";

// features/chat-settings/sections-core.tsx — 聊天设定核心分组接口（进阶控制、心情系统、输出、黑匣子记忆、世界书、电话入口、视觉）

import { useEffect, useState } from "react";
import { Eye, EyeOff, Plus, Trash2, CheckCircle2, Circle, RotateCcw, ChevronDown, ChevronRight } from "lucide-react";
import type { MoodDecaySpeed, MoodDepth, SafehouseChatSettingsData } from "./types";
import { createDefaultMoodConfig } from "./store";
import { loadApiConfigs, loadPresets, loadWorldBooks } from "@/lib/settings-storage";
import { getMemoryCount } from "@/lib/memory-storage";
import { SettingNavRow, SettingSliderRow, SettingSwitchRow } from "./shared-ui";

type SectionProps = {
    characterId: string;
    characterName: string;
    data: SafehouseChatSettingsData;
    onChange: (patch: Partial<SafehouseChatSettingsData>) => void;
    onOpenBlackbox?: () => void;
    worldBookIds: string[];
    onToggleWorldBook: (wbId: string) => void;
};

export function AdvancedSection({ data, onChange }: SectionProps) {
    const [showKey, setShowKey] = useState(false);
    const presets = loadPresets();
    const apiConfigs = loadApiConfigs();

    return (
        <>
            <SettingSwitchRow
                label="静音站内横幅"
                desc="开启后，不在此聊天时 TA 的新消息不再弹出站内横幅"
                checked={data.muteBanner}
                onChange={(v) => onChange({ muteBanner: v })}
            />
            <SettingSwitchRow
                label="重 Roll 版本选择器"
                desc="重 Roll 时保留历史版本，可来回比较切换"
                checked={data.rerollVersionPicker}
                onChange={(v) => onChange({ rerollVersionPicker: v })}
            />
            <SettingSwitchRow
                label="查看控制台和 Token"
                desc="在输入栏上方显示可收起的深色控制台与本机实发 Token"
                checked={data.showConsoleToken}
                onChange={(v) => onChange({ showConsoleToken: v })}
            />
            <SettingSwitchRow
                label="显示思维链"
                desc="在 AI 气泡上方显示模型原生思维链折叠条（不加额外提示词）"
                checked={data.showThinkingChain}
                onChange={(v) => onChange({ showThinkingChain: v })}
            />

            <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="text-[13.5px] font-medium text-slate-800">专属预设</div>
                <select
                    value={data.presetId}
                    onChange={(e) => onChange({ presetId: e.target.value })}
                    className="text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 max-w-[170px]"
                >
                    <option value="">跟随全局预设</option>
                    {presets.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                </select>
            </div>

            <SettingSwitchRow
                label="专属 API 模型"
                desc="为此角色指定独立 API / 模型，关闭则沿用全局"
                checked={data.useCustomApi}
                onChange={(v) => onChange({ useCustomApi: v })}
            />
            {data.useCustomApi && (
                <div className="px-4 py-3 space-y-2.5 bg-slate-50/70">
                    <div>
                        <label className="block text-[11.5px] text-slate-500 mb-1">从 API 预设快速填入</label>
                        <select
                            defaultValue=""
                            onChange={(e) => {
                                const hit = apiConfigs.find((c) => c.id === e.target.value);
                                if (hit) {
                                    onChange({
                                        customApiUrl: hit.baseUrl || "",
                                        customApiKey: hit.apiKey || "",
                                        customModel: hit.defaultModel || "",
                                    });
                                }
                            }}
                            className="w-full text-[12.5px] bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700"
                        >
                            <option value="">从预设填入...</option>
                            {apiConfigs.map((c) => (
                                <option key={c.id} value={c.id}>{c.name || c.provider} ({c.defaultModel || "未选模型"})</option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className="block text-[11.5px] text-slate-500 mb-1">API URL</label>
                        <input
                            type="text"
                            value={data.customApiUrl}
                            onChange={(e) => onChange({ customApiUrl: e.target.value })}
                            placeholder="留空使用全局 URL"
                            className="w-full text-[12.5px] bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800"
                        />
                    </div>
                    <div>
                        <label className="block text-[11.5px] text-slate-500 mb-1">API Key</label>
                        <div className="relative">
                            <input
                                type={showKey ? "text" : "password"}
                                value={data.customApiKey}
                                onChange={(e) => onChange({ customApiKey: e.target.value })}
                                placeholder="留空使用全局 Key"
                                className="w-full text-[12.5px] bg-white border border-slate-200 rounded-lg pl-2.5 pr-9 py-1.5 text-slate-800"
                            />
                            <button
                                type="button"
                                onClick={() => setShowKey((s) => !s)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                            >
                                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                        </div>
                    </div>
                    <div>
                        <label className="block text-[11.5px] text-slate-500 mb-1">模型名称</label>
                        <input
                            type="text"
                            value={data.customModel}
                            onChange={(e) => onChange({ customModel: e.target.value })}
                            placeholder="例如 gemini-2.5-pro"
                            className="w-full text-[12.5px] bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800"
                        />
                    </div>
                </div>
            )}

            <SettingSwitchRow
                label="专属温度 (Temperature)"
                desc="控制回复随机度（低=稳重，高=更有起伏），关闭沿用全局"
                checked={data.useCustomTemp}
                onChange={(v) => onChange({ useCustomTemp: v })}
            />
            {data.useCustomTemp && (
                <SettingSliderRow
                    label="温度值"
                    value={data.customTemp}
                    min={0}
                    max={2}
                    step={0.05}
                    displayValue={data.customTemp.toFixed(2)}
                    onChange={(v) => onChange({ customTemp: v })}
                    onReset={() => onChange({ customTemp: 0.85 })}
                />
            )}

            <SettingSwitchRow
                label="启用角色生图"
                desc="开启后此角色可在聊天中生图；关闭则只发文字图描述"
                checked={data.enableCharImageGen}
                onChange={(v) => onChange({ enableCharImageGen: v })}
            />
            <SettingSwitchRow
                label="朋友圈也生图"
                desc="角色发朋友圈时同步生成配图"
                checked={data.enableMomentsImageGen}
                onChange={(v) => onChange({ enableMomentsImageGen: v })}
            />

            <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div>
                    <div className="text-[13.5px] font-medium text-slate-800">流式模式</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">只影响与这个角色的线上聊天</p>
                </div>
                <select
                    value={data.streamMode}
                    onChange={(e) => onChange({ streamMode: e.target.value as SafehouseChatSettingsData["streamMode"] })}
                    className="text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700"
                >
                    <option value="global">跟随全局设置</option>
                    <option value="on">开启流式</option>
                    <option value="off">关闭流式</option>
                </select>
            </div>
        </>
    );
}

export function MoodSection({ data, onChange }: SectionProps) {
    const mood = data.mood;
    const [newMoodLabel, setNewMoodLabel] = useState("");
    const [newMoodDepth, setNewMoodDepth] = useState<MoodDepth>("medium");
    const [newTodoText, setNewTodoText] = useState("");
    const [showArchive, setShowArchive] = useState(false);

    const updateMood = (patch: Partial<typeof mood>) => onChange({ mood: { ...mood, ...patch } });

    const addMoodEntry = () => {
        const label = newMoodLabel.trim();
        if (!label) return;
        const now = new Date().toISOString();
        updateMood({
            entries: [
                {
                    id: `mood_${Date.now().toString(36)}`,
                    label,
                    depth: newMoodDepth,
                    strength: 100,
                    createdAt: now,
                    updatedAt: now,
                },
                ...mood.entries,
            ],
        });
        setNewMoodLabel("");
    };

    const addTodo = () => {
        const text = newTodoText.trim();
        if (!text) return;
        updateMood({
            unresolved: [
                { id: `todo_${Date.now().toString(36)}`, text, resolved: false, createdAt: new Date().toISOString() },
                ...mood.unresolved,
            ],
        });
        setNewTodoText("");
    };

    const decayOptions: { value: MoodDecaySpeed; label: string }[] = [
        { value: "slow", label: "慢" },
        { value: "standard", label: "标准" },
        { value: "fast", label: "快" },
        { value: "very_fast", label: "很快" },
    ];
    const depthBadge: Record<MoodDepth, { label: string; cls: string }> = {
        shallow: { label: "浅", cls: "border-sky-300 text-sky-600 bg-sky-50" },
        medium: { label: "中", cls: "border-amber-300 text-amber-700 bg-amber-50" },
        deep: { label: "深", cls: "border-rose-300 text-rose-700 bg-rose-50" },
    };

    return (
        <>
            <SettingSwitchRow
                label="开启心情系统"
                desc="每回合顺带记录当下心情与余温，按浅/中/深自然减淡（不额外多调 API）"
                badge="待接入引擎"
                checked={mood.enabled}
                onChange={(v) => updateMood({ enabled: v })}
            />
            {mood.enabled && (
                <div className="px-4 py-3 space-y-4">
                    <div>
                        <div className="text-[12px] text-slate-500 mb-1.5">同时最多带几种情绪</div>
                        <div className="grid grid-cols-6 gap-1.5">
                            {[0, 1, 2, 3, 4, 5].map((n) => (
                                <button
                                    key={n}
                                    type="button"
                                    onClick={() => updateMood({ maxActive: n })}
                                    className={`py-1.5 rounded-lg text-[12px] font-medium ${mood.maxActive === n ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}`}
                                >
                                    {n === 0 ? "不限" : n}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div>
                        <div className="text-[12px] text-slate-500 mb-1.5">情绪消散快慢</div>
                        <div className="grid grid-cols-4 gap-1.5">
                            {decayOptions.map((opt) => (
                                <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => updateMood({ decaySpeed: opt.value })}
                                    className={`py-1.5 rounded-lg text-[12px] font-medium ${mood.decaySpeed === opt.value ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}`}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="space-y-2 pt-1 border-t border-slate-100">
                        <div>
                            <label className="text-[11.5px] text-slate-400">上一轮场景</label>
                            <input
                                type="text"
                                value={mood.lastScene}
                                onChange={(e) => updateMood({ lastScene: e.target.value })}
                                placeholder="例如：深夜催睡"
                                className="w-full mt-0.5 text-[12.5px] bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5 text-slate-800"
                            />
                        </div>
                        <div>
                            <label className="text-[11.5px] text-slate-400">当前情绪基调</label>
                            <textarea
                                rows={2}
                                value={mood.currentMoodText}
                                onChange={(e) => updateMood({ currentMoodText: e.target.value })}
                                placeholder="TA 当下的实时心情"
                                className="w-full mt-0.5 text-[12.5px] bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5 text-slate-800 resize-none"
                            />
                        </div>
                    </div>

                    <div className="space-y-2">
                        <div className="text-[12px] font-medium text-slate-600">当前持续情绪</div>
                        {mood.entries.map((item) => (
                            <div key={item.id} className="bg-slate-50/90 rounded-xl px-3 py-2">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className={`w-5 h-5 rounded-full border text-[10.5px] font-semibold flex items-center justify-center shrink-0 ${depthBadge[item.depth].cls}`}>
                                            {depthBadge[item.depth].label}
                                        </span>
                                        <span className="text-[12.5px] text-slate-700 truncate">{item.label}</span>
                                    </div>
                                    <button type="button" onClick={() => updateMood({ entries: mood.entries.filter((e) => e.id !== item.id) })} className="text-slate-300 hover:text-rose-500">
                                        <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                                <div className="mt-1.5 h-1 bg-slate-200/80 rounded-full overflow-hidden">
                                    <div className="h-full bg-[#576b95] rounded-full" style={{ width: `${Math.max(5, Math.min(100, item.strength))}%` }} />
                                </div>
                            </div>
                        ))}
                        <div className="flex items-center gap-1.5">
                            <select value={newMoodDepth} onChange={(e) => setNewMoodDepth(e.target.value as MoodDepth)} className="text-[12px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5">
                                <option value="shallow">浅</option>
                                <option value="medium">中</option>
                                <option value="deep">深</option>
                            </select>
                            <input
                                type="text"
                                value={newMoodLabel}
                                onChange={(e) => setNewMoodLabel(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && addMoodEntry()}
                                placeholder="手动加一种情绪..."
                                className="flex-1 text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                            />
                            <button type="button" onClick={addMoodEntry} className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[12px] flex items-center gap-1">
                                <Plus className="w-3.5 h-3.5" />添加
                            </button>
                        </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-slate-100">
                        <div className="text-[12px] font-medium text-slate-600">还没解决的事</div>
                        {mood.unresolved.map((u) => (
                            <div key={u.id} className="flex items-start gap-2 bg-slate-50/80 rounded-xl px-3 py-2">
                                <button
                                    type="button"
                                    onClick={() => updateMood({ unresolved: mood.unresolved.map((x) => (x.id === u.id ? { ...x, resolved: !x.resolved } : x)) })}
                                    className="mt-0.5 text-slate-400"
                                >
                                    {u.resolved ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <Circle className="w-4 h-4" />}
                                </button>
                                <span className={`flex-1 text-[12.5px] ${u.resolved ? "line-through text-slate-400" : "text-slate-700"}`}>{u.text}</span>
                                <button type="button" onClick={() => updateMood({ unresolved: mood.unresolved.filter((x) => x.id !== u.id) })} className="text-slate-300 hover:text-rose-500">
                                    <Trash2 className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        ))}
                        <div className="flex items-center gap-1.5">
                            <input
                                type="text"
                                value={newTodoText}
                                onChange={(e) => setNewTodoText(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && addTodo()}
                                placeholder="加一件还没解决的事..."
                                className="flex-1 text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                            />
                            <button type="button" onClick={addTodo} className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-[12px]">+ 添加</button>
                        </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                        <button type="button" onClick={() => setShowArchive((s) => !s)} className="flex items-center gap-1 text-[12px] text-slate-500">
                            {showArchive ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            情绪存档 ({mood.archive.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => updateMood({ ...createDefaultMoodConfig(), enabled: mood.enabled, decaySpeed: mood.decaySpeed, maxActive: mood.maxActive })}
                            className="flex items-center gap-1 text-[12px] text-rose-500"
                        >
                            <RotateCcw className="w-3.5 h-3.5" /> 重置情绪
                        </button>
                    </div>
                </div>
            )}
        </>
    );
}

export function OutputSection({ data, onChange }: SectionProps) {
    const fastEx = Math.min(data.maxWaitSec, (10 * data.secPerChar + data.msgIntervalSec) * 0.62).toFixed(1);
    const normEx = Math.min(data.maxWaitSec, 10 * data.secPerChar + data.msgIntervalSec).toFixed(1);
    const hesiEx = Math.min(data.maxWaitSec, (10 * data.secPerChar + data.msgIntervalSec) * 1.55).toFixed(1);

    return (
        <>
            <SettingSwitchRow label="最少回复句子" checked={data.minSentencesEnabled} onChange={(v) => onChange({ minSentencesEnabled: v })} />
            {data.minSentencesEnabled && (
                <SettingSliderRow label="最少句数" value={data.minSentences} min={1} max={12} step={1} displayValue={`${data.minSentences} 句`} onChange={(v) => onChange({ minSentences: v })} />
            )}
            <SettingSwitchRow label="最多回复句子" checked={data.maxSentencesEnabled} onChange={(v) => onChange({ maxSentencesEnabled: v })} />
            {data.maxSentencesEnabled && (
                <SettingSliderRow label="最多句数" value={data.maxSentences} min={1} max={20} step={1} displayValue={`${data.maxSentences} 句`} onChange={(v) => onChange({ maxSentences: v })} />
            )}
            <SettingSwitchRow label="消息一次全部发出" desc="关闭则逐条停顿打字" checked={data.sendAllAtOnce} onChange={(v) => onChange({ sendAllAtOnce: v })} />
            {!data.sendAllAtOnce && (
                <>
                    <SettingSwitchRow label="自定义打字速度" checked={data.customTypingSpeed} onChange={(v) => onChange({ customTypingSpeed: v })} />
                    {data.customTypingSpeed && (
                        <div className="bg-slate-50/70 divide-y divide-slate-100">
                            <SettingSliderRow label="每个字" value={data.secPerChar} min={0.03} max={1.2} step={0.01} displayValue={`${data.secPerChar.toFixed(2)} 秒`} onChange={(v) => onChange({ secPerChar: v })} />
                            <SettingSliderRow label="消息间隔" value={data.msgIntervalSec} min={0.2} max={6} step={0.1} displayValue={`${data.msgIntervalSec.toFixed(1)} 秒`} onChange={(v) => onChange({ msgIntervalSec: v })} />
                            <SettingSliderRow label="单条最长等待" value={data.maxWaitSec} min={2} max={30} step={1} displayValue={`${data.maxWaitSec} 秒`} onChange={(v) => onChange({ maxWaitSec: v })} />
                            <div className="px-4 py-2.5 text-[11.5px] text-slate-400">
                                例：10 字消息约等 —— 脱口而出 {fastEx}s · 普通 {normEx}s · 犹豫 {hesiEx}s
                            </div>
                        </div>
                    )}
                </>
            )}
        </>
    );
}

export function MemorySection({ characterId, characterName, onOpenBlackbox }: SectionProps) {
    const [count, setCount] = useState(0);
    useEffect(() => {
        if (!characterId) return;
        let cancelled = false;
        void getMemoryCount(characterId).then((n) => {
            if (!cancelled) setCount(n);
        });
        return () => { cancelled = true; };
    }, [characterId]);

    return (
        <SettingNavRow
            label="黑匣子记忆宫殿"
            desc={`查看与管理 ${characterName} 的长期记忆与时间线`}
            value={`${count} 条记忆`}
            badge="黑匣子"
            onClick={() => onOpenBlackbox?.()}
        />
    );
}

export function WorldbookSection({ data, onChange, worldBookIds, onToggleWorldBook }: SectionProps) {
    const books = loadWorldBooks();
    return (
        <>
            <div className="px-4 py-3 space-y-2">
                <div className="text-[13.5px] font-medium text-slate-800">生效的世界书</div>
                {books.length === 0 ? (
                    <div className="text-[12px] text-slate-400 py-1">还没有创建世界书</div>
                ) : (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                        {books.map((wb) => {
                            const active = worldBookIds.includes(wb.id);
                            return (
                                <button
                                    key={wb.id}
                                    type="button"
                                    onClick={() => onToggleWorldBook(wb.id)}
                                    className={`px-2.5 py-1 rounded-lg text-[12px] border ${active ? "bg-[#576b95] text-white border-[#576b95]" : "bg-slate-50 text-slate-600 border-slate-200"}`}
                                >
                                    {wb.name}
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>
            <SettingSwitchRow
                label="自定义 App 供稿"
                desc="允许角色通过只读桥接读取自定义 App 的状态摘要"
                checked={data.customAppFeedEnabled}
                onChange={(v) => onChange({ customAppFeedEnabled: v })}
            />
        </>
    );
}

export function CallSection({ data, onChange }: SectionProps) {
    return (
        <>
            <SettingSwitchRow label="启用语音 / 视频通话" desc="精简入口，通话模块后续独立完善" badge="入口" checked={data.callEnabled} onChange={(v) => onChange({ callEnabled: v })} />
            {data.callEnabled && (
                <>
                    <SettingSwitchRow label="通话开启语音生成 (TTS)" checked={data.callTtsEnabled} onChange={(v) => onChange({ callTtsEnabled: v })} />
                    <SettingSwitchRow label="禁止 AI 主动挂断" checked={data.preventAiHangup} onChange={(v) => onChange({ preventAiHangup: v })} />
                </>
            )}
        </>
    );
}

export function VisionSection({ data, onChange }: SectionProps) {
    return (
        <>
            <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div>
                    <div className="text-[13.5px] font-medium text-slate-800">图片质量</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">节省模式更快更省，高细节适合看清文字</p>
                </div>
                <select
                    value={data.imageQuality}
                    onChange={(e) => onChange({ imageQuality: e.target.value as SafehouseChatSettingsData["imageQuality"] })}
                    className="text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                >
                    <option value="auto">自动 (Auto)</option>
                    <option value="low">节省模式</option>
                    <option value="high">高细节</option>
                </select>
            </div>
            <SettingSwitchRow label="保存识图总结" checked={data.saveVisionSummary} onChange={(v) => onChange({ saveVisionSummary: v })} />
            <SettingSwitchRow label="让 TA 看到你的头像" checked={data.letCharSeeUserAvatar} onChange={(v) => onChange({ letCharSeeUserAvatar: v })} />
            <SettingSwitchRow label="允许 TA 自主换头像" checked={data.allowCharChangeAvatar} onChange={(v) => onChange({ allowCharChangeAvatar: v })} />
        </>
    );
}
