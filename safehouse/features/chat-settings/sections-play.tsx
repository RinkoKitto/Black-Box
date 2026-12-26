"use client";

// features/chat-settings/sections-play.tsx — 场景与玩法、自主行为、续火花、表情包、一起听、翻译、异地天气、语音进阶、翻手机、桌宠、外观接口

import { useRef, useState } from "react";
import { Bookmark, Flame, Heart, MessageCircleHeart, Sailboat, Ship, Trash2, Upload, Lock } from "lucide-react";
import type { ChatSettingsUiState, SafehouseChatSettingsData, VoiceLibraryItem } from "./types";
import { loadChatSessions, loadChatContacts } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { translationLanguages } from "@/lib/chat-language";
import { CssCodeEditor } from "@/components/ui/css-code-editor";
import { StreakCount } from "@/features/chat-history/interaction";
import { shipThreshold } from "@/features/chat-history/model";
import { SettingSliderRow, SettingSwitchRow } from "./shared-ui";

type PlaySectionProps = {
    charAvatarUrl?: string;
    data: SafehouseChatSettingsData;
    onChange: (patch: Partial<SafehouseChatSettingsData>) => void;
    uiState: ChatSettingsUiState;
    onUpdateUiState: (next: ChatSettingsUiState) => void;
    backgroundImage?: string;
    onChangeBackgroundImage: (url: string | undefined) => void;
};

export function ScenarioSection({ data, onChange }: PlaySectionProps) {
    const [newPoke, setNewPoke] = useState("");
    const addPoke = () => {
        const t = newPoke.trim();
        if (!t) return;
        onChange({ pokeUserTemplates: [...data.pokeUserTemplates, t] });
        setNewPoke("");
    };

    return (
        <>
            <SettingSwitchRow label="文件附件" checked={data.fileAttachments} onChange={(v) => onChange({ fileAttachments: v })} />
            <SettingSwitchRow label="线上模式动作描写" desc="开启后，动作与内心戏会以低透明度小底框贴在气泡上下方" checked={data.onlineActionDesc} onChange={(v) => onChange({ onlineActionDesc: v })} />
            <SettingSwitchRow label="线下面对面模式" desc="自动线下邀请入口（后续线下模块接入）" badge="入口" checked={data.autoOfflineInvite} onChange={(v) => onChange({ autoOfflineInvite: v })} />
            <SettingSwitchRow label="延迟自动回复" desc="发完消息后在设定分钟区间内随机自己回" checked={data.delayedAutoReply} onChange={(v) => onChange({ delayedAutoReply: v })} />
            {data.delayedAutoReply && (
                <div className="px-4 py-3 flex items-center gap-2 bg-slate-50/70 text-[12.5px] text-slate-700">
                    <span>回复时间</span>
                    <input type="number" min={1} max={60} value={data.delayMinMinutes} onChange={(e) => onChange({ delayMinMinutes: Math.max(1, Number(e.target.value) || 1) })} className="w-16 text-center bg-white border border-slate-200 rounded-lg py-1" />
                    <span>到</span>
                    <input type="number" min={1} max={120} value={data.delayMaxMinutes} onChange={(e) => onChange({ delayMaxMinutes: Math.max(data.delayMinMinutes, Number(e.target.value) || 10) })} className="w-16 text-center bg-white border border-slate-200 rounded-lg py-1" />
                    <span>分钟内</span>
                </div>
            )}
            <SettingSwitchRow label="角色发名片" desc="问角色要某人联系方式时可发送名片并一键建档为专属 NPC" checked={data.charSendContactCard} onChange={(v) => onChange({ charSendContactCard: v })} />
            <SettingSwitchRow label="关键词特效" desc="烟花/爱心雨/炸弹与自定义特效入口" checked={data.keywordEffectsEnabled} onChange={(v) => onChange({ keywordEffectsEnabled: v })} />
            <SettingSwitchRow label="启用拍一拍动作" desc="双击头像触发动作（自动使用备注名/群名片），支持 {char}" checked={data.pokeEnabled} onChange={(v) => onChange({ pokeEnabled: v })} />
            {data.pokeEnabled && (
                <div className="bg-slate-50/70 divide-y divide-slate-200/60">
                    <div className="px-4 py-3 space-y-2">
                        {data.pokeUserTemplates.map((tpl, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-2 bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5 text-[12.5px]">
                                <span className="truncate">{tpl}</span>
                                <button type="button" onClick={() => onChange({ pokeUserTemplates: data.pokeUserTemplates.filter((_, i) => i !== idx) })} className="text-slate-300 hover:text-rose-500">
                                    <Trash2 className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        ))}
                        <div className="flex gap-1.5">
                            <input type="text" value={newPoke} onChange={(e) => setNewPoke(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addPoke()} placeholder="例如：拍了拍{char}的脑袋" className="flex-1 text-[12.5px] bg-white border border-slate-200 rounded-lg px-2.5 py-1.5" />
                            <button type="button" onClick={addPoke} className="px-3 py-1.5 rounded-lg bg-[#576b95] text-white text-[12px]">添加</button>
                        </div>
                    </div>
                    <SettingSwitchRow
                        label="角色动作由 AI 即兴生成"
                        desc="开启后，角色对你做动作时 AI 会根据当下剧情即兴产出（任意肢体动作）"
                        checked={data.pokeAiImprov}
                        onChange={(v) => onChange({ pokeAiImprov: v })}
                    />
                </div>
            )}
        </>
    );
}

export function AutonomySection({ data, onChange }: PlaySectionProps) {
    return (
        <>
            <SettingSwitchRow label="允许角色更改自己的日程" checked={data.allowEditOwnSchedule} onChange={(v) => onChange({ allowEditOwnSchedule: v })} />
            <SettingSwitchRow label="允许角色帮你改日程" checked={data.allowEditUserSchedule} onChange={(v) => onChange({ allowEditUserSchedule: v })} />
            <SettingSwitchRow label="允许角色贴 Emoji 反应" checked={data.allowEmojiReact} onChange={(v) => onChange({ allowEmojiReact: v })} />
            <SettingSwitchRow label="允许主动分享歌 & 邀请一起听" checked={data.allowShareMusic} onChange={(v) => onChange({ allowShareMusic: v })} />
            <SettingSwitchRow label="键盘感知：反复删除" desc="打字又删掉时触发关心提示" checked={data.keyboardDeleteSense} onChange={(v) => onChange({ keyboardDeleteSense: v })} />
            {data.keyboardDeleteSense && (
                <SettingSliderRow label="触发删除字数阈值" value={data.keyboardDeleteThreshold} min={4} max={30} step={1} displayValue={`删掉 ${data.keyboardDeleteThreshold} 字以上`} onChange={(v) => onChange({ keyboardDeleteThreshold: v })} />
            )}
            <SettingSwitchRow label="角色社交圈模拟" desc="随群聊系统一起点亮" badge="入口" checked={data.socialSimEnabled} onChange={(v) => onChange({ socialSimEnabled: v })} />
        </>
    );
}

type BadgeKey = keyof SafehouseChatSettingsData["interactionBadges"];

const INTERACTION_BADGE_DEFS: Array<{
    key: BadgeKey;
    label: string;
    hint: string;
    color: string;
    bg: string;
}> = [
    { key: "spark", label: "火花", hint: "连续互动 ≥ 1 天", color: "#f97316", bg: "rgba(249,115,22,0.1)" },
    { key: "big_spark", label: "大火花", hint: "连续互动 ≥ 30 天", color: "#ef4444", bg: "rgba(239,68,68,0.1)" },
    { key: "hot_chat", label: "聊得火热", hint: "今日双方互动 ≥ 30 句", color: "#ec4899", bg: "rgba(236,72,153,0.1)" },
    { key: "boat", label: "友谊的小船", hint: "连续互动 ≥ 7 天", color: "#0ea5e9", bg: "rgba(14,165,233,0.1)" },
    { key: "ship", label: "友谊的巨轮", hint: "今日双方互动满 100 句（固定）", color: "#2563eb", bg: "rgba(37,99,235,0.1)" },
    { key: "bond_space", label: "羁绊空间", hint: "已开启羁绊空间", color: "#b98a82", bg: "rgba(185,138,130,0.14)" },
];

function renderDefaultBadgeGlyph(key: BadgeKey, color: string) {
    switch (key) {
        case "spark":
            return <Flame className="w-5 h-5" style={{ color }} fill="currentColor" />;
        case "big_spark":
            return <Flame className="w-5 h-5" style={{ color }} fill="currentColor" />;
        case "hot_chat":
            return <MessageCircleHeart className="w-5 h-5" style={{ color }} />;
        case "boat":
            return <Sailboat className="w-5 h-5" style={{ color }} />;
        case "ship":
            return <Ship className="w-5 h-5" style={{ color }} />;
        case "bond_space":
            return <Heart className="w-5 h-5" style={{ color }} fill="currentColor" />;
    }
}

async function compressBadgeIcon(file: File): Promise<string | null> {
    if (!file.type.startsWith("image/")) return null;
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onerror = () => resolve(null);
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => resolve(null);
            img.onload = () => {
                const size = 64;
                const canvas = document.createElement("canvas");
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext("2d");
                if (!ctx) { resolve(String(reader.result || "")); return; }
                const scale = Math.min(size / img.width, size / img.height);
                const w = img.width * scale;
                const h = img.height * scale;
                ctx.clearRect(0, 0, size, size);
                ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
                resolve(canvas.toDataURL("image/png"));
            };
            img.src = String(reader.result || "");
        };
        reader.readAsDataURL(file);
    });
}

export function StreakSection({ data, onChange, sessionId }: PlaySectionProps & { sessionId: string }) {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [uploadingKey, setUploadingKey] = useState<BadgeKey | null>(null);

    const updateBadge = (key: BadgeKey, patch: { enabled?: boolean; customIcon?: string | undefined }) => {
        const cur = data.interactionBadges[key] || { enabled: false };
        const nextItem = { ...cur, ...patch };
        if (nextItem.customIcon === undefined) delete nextItem.customIcon;
        onChange({
            interactionBadges: {
                ...data.interactionBadges,
                [key]: nextItem,
            },
        });
    };

    const handlePickIcon = (key: BadgeKey) => {
        setUploadingKey(key);
        if (fileInputRef.current) {
            fileInputRef.current.value = "";
            fileInputRef.current.click();
        }
    };

    const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        const key = uploadingKey;
        setUploadingKey(null);
        if (!file || !key) return;
        const dataUrl = await compressBadgeIcon(file);
        if (dataUrl) {
            updateBadge(key, { customIcon: dataUrl });
        }
    };

    return (
        <>
            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleFileChange(e)}
            />
            <SettingSwitchRow
                label="开启续火花与互动标识"
                desc="按真实日期统计。开启后名字旁显示火花等标识，角色也会知道你们的火花天数、今天续了没"
                checked={data.streakEnabled}
                onChange={(v) => onChange({ streakEnabled: v })}
            />
            {data.streakEnabled && (
                <div className="bg-slate-50/50">
                    <div className="px-4 py-2.5 flex items-center justify-between text-[12px] text-slate-500 border-b border-slate-100">
                        <span>开关决定要显示哪些标识；点图标可以换成自己的图片</span>
                        <span className="font-semibold text-amber-600 shrink-0 ml-2">
                            <StreakCount sessionId={sessionId} />
                        </span>
                    </div>
                    <div className="divide-y divide-slate-100 bg-white">
                        {INTERACTION_BADGE_DEFS.map((item) => {
                            const cfg = data.interactionBadges[item.key] || { enabled: false };
                            return (
                                <div key={item.key} className="px-4 py-3 flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <button
                                            type="button"
                                            onClick={() => handlePickIcon(item.key)}
                                            title={`更换「${item.label}」图标`}
                                            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 overflow-hidden cursor-pointer active:scale-95 transition-transform"
                                            style={{ backgroundColor: item.bg }}
                                        >
                                            {cfg.customIcon ? (
                                                <img src={cfg.customIcon} alt={item.label} className="w-full h-full object-cover" />
                                            ) : (
                                                renderDefaultBadgeGlyph(item.key, item.color)
                                            )}
                                        </button>
                                        <div className="min-w-0">
                                            <div className="text-[14px] font-medium text-slate-900 leading-tight">{item.label}</div>
                                            <div className="mt-0.5 flex items-center gap-2 text-[11.5px]">
                                                <button
                                                    type="button"
                                                    onClick={() => handlePickIcon(item.key)}
                                                    className="text-[#007aff] hover:underline cursor-pointer"
                                                >
                                                    换图标
                                                </button>
                                                {cfg.customIcon && (
                                                    <button
                                                        type="button"
                                                        onClick={() => updateBadge(item.key, { customIcon: undefined })}
                                                        className="text-slate-400 hover:text-slate-600 cursor-pointer"
                                                    >
                                                        恢复默认
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={cfg.enabled}
                                        aria-label={item.label}
                                        onClick={() => updateBadge(item.key, { enabled: !cfg.enabled })}
                                        className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                                            cfg.enabled ? "bg-slate-900" : "bg-slate-200"
                                        }`}
                                    >
                                        <span
                                            className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                                                cfg.enabled ? "translate-x-5" : "translate-x-0"
                                            }`}
                                        />
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </>
    );
}

export { StickersSection } from "@/features/stickers/settings";

export function ListenSection({ data, onChange }: PlaySectionProps) {
    return (
        <>
            <SettingSwitchRow label="允许角色换歌" checked={data.allowCharChangeSong} onChange={(v) => onChange({ allowCharChangeSong: v })} />
            {data.allowCharChangeSong && (
                <div className="px-4 py-3 flex items-center justify-between">
                    <span className="text-[13px] font-medium text-slate-700">换歌范围</span>
                    <select value={data.charChangeSongScope} onChange={(e) => onChange({ charChangeSongScope: e.target.value as "playlist" | "all" })} className="text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                        <option value="all">全曲库自由选歌</option>
                        <option value="playlist">仅当前播放列表内</option>
                    </select>
                </div>
            )}
        </>
    );
}

export function TranslationSection({ data, onChange }: PlaySectionProps) {
    return (
        <>
            <SettingSwitchRow label="自动翻译" checked={data.autoTranslate} onChange={(v) => onChange({ autoTranslate: v })} />
            <SettingSwitchRow label="自动展开翻译" checked={data.autoExpandTranslate} onChange={(v) => onChange({ autoExpandTranslate: v })} />
            {([["outputLanguage", "角色输出语言", "跟随人设"], ["secondLanguage", "夹杂第二语言", "无"], ["translateTo", "译文语言", ""]] as const).map(([key, label, fallback]) => (
                <label key={key} className="px-4 py-3 flex items-center justify-between text-[13.5px] font-medium text-slate-800">
                    {label}
                    <select value={data[key]} onChange={e => onChange({ [key]: e.target.value })} className="text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                        {fallback && <option>{fallback}</option>}
                        {translationLanguages.map(language => <option key={language}>{language}</option>)}
                    </select>
                </label>
            ))}
        </>
    );
}

export { WorldSection } from "./world-section";

export function VoiceSection({ data, onChange, uiState, onUpdateUiState }: PlaySectionProps) {
    const [bookmarkName, setBookmarkName] = useState("");
    const [showSaveBookmark, setShowSaveBookmark] = useState(false);

    const providerLabels: { id: SafehouseChatSettingsData["voiceProvider"]; label: string }[] = [
        { id: "Minimax", label: "MiniMax" },
        { id: "ElevenLabs", label: "ElevenLabs" },
        { id: "FishAudio", label: "Fish Audio" },
        { id: "OpenAI", label: "OpenAI TTS" },
        { id: "SoVITS", label: "SoVITS" },
    ];
    const el = data.elevenLabs;
    const updateEl = (patch: Partial<typeof el>) => onChange({ elevenLabs: { ...el, ...patch } });

    const saveToLibrary = () => {
        const vid = data.voiceId.trim();
        if (!vid) return;
        const item: VoiceLibraryItem = {
            id: `vlib_${Date.now().toString(36)}`,
            name: bookmarkName.trim() || vid.slice(0, 10),
            voiceId: vid,
            provider: data.voiceProvider,
        };
        onUpdateUiState({ ...uiState, voiceLibrary: [item, ...uiState.voiceLibrary] });
        setBookmarkName("");
        setShowSaveBookmark(false);
    };

    return (
        <>
            <SettingSwitchRow label="启用语音" checked={data.voiceEnabled} onChange={(v) => onChange({ voiceEnabled: v })} />
            {data.voiceEnabled && (
                <>
                    <SettingSwitchRow label="自动生成语音" checked={data.autoGenerateVoice} onChange={(v) => onChange({ autoGenerateVoice: v })} />
                    <div className="px-4 py-3 space-y-2">
                        <div className="text-[12.5px] font-medium text-slate-700">语音供应商</div>
                        <div className="grid grid-cols-2 gap-1.5">
                            {providerLabels.map((p) => (
                                <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => onChange({ voiceProvider: p.id })}
                                    className={`py-2 rounded-xl text-[12.5px] font-medium border ${data.voiceProvider === p.id ? "bg-[#576b95] text-white border-[#576b95]" : "bg-slate-50 text-slate-600 border-slate-200"}`}
                                >
                                    {p.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="px-4 py-3 space-y-2">
                        <div className="text-[12.5px] font-medium text-slate-700">{data.voiceProvider} 音色 ID</div>
                        <div className="flex gap-1.5">
                            <input type="text" value={data.voiceId} onChange={(e) => onChange({ voiceId: e.target.value })} placeholder="粘贴 Voice ID" className="flex-1 text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono" />
                            <button type="button" onClick={() => setShowSaveBookmark((s) => !s)} className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 flex items-center gap-1 text-[12px]">
                                <Bookmark className="w-3.5 h-3.5" /> 收藏
                            </button>
                        </div>
                        {showSaveBookmark && (
                            <div className="flex gap-1.5">
                                <input type="text" value={bookmarkName} onChange={(e) => setBookmarkName(e.target.value)} placeholder="给音色起个名字..." className="flex-1 text-[12px] bg-white border border-slate-200 rounded-lg px-2.5 py-1" />
                                <button type="button" onClick={saveToLibrary} className="px-3 py-1 rounded-lg bg-slate-900 text-white text-[12px]">保存</button>
                            </div>
                        )}
                        {uiState.voiceLibrary.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                                {uiState.voiceLibrary.map((v) => (
                                    <div key={v.id} className="inline-flex items-center gap-1 bg-slate-100 rounded-lg px-2 py-1 text-[11.5px]">
                                        <button type="button" onClick={() => onChange({ voiceId: v.voiceId, voiceProvider: v.provider })} className="text-slate-700 font-medium">{v.name}</button>
                                        <button type="button" onClick={() => onUpdateUiState({ ...uiState, voiceLibrary: uiState.voiceLibrary.filter((x) => x.id !== v.id) })} className="text-slate-400 hover:text-rose-500">×</button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="bg-slate-50/60 divide-y divide-slate-100">
                        <SettingSliderRow label="稳定性 (stability)" value={el.stability} min={0} max={1} step={0.05} displayValue={el.stability.toFixed(2)} onChange={(v) => updateEl({ stability: v })} onReset={() => updateEl({ stability: 0.35 })} />
                        <SettingSliderRow label="相似度 (similarity_boost)" value={el.similarityBoost} min={0} max={1} step={0.05} displayValue={el.similarityBoost.toFixed(2)} onChange={(v) => updateEl({ similarityBoost: v })} onReset={() => updateEl({ similarityBoost: 0.65 })} />
                        <SettingSliderRow label="风格夸张度 (style)" value={el.style} min={0} max={1} step={0.05} displayValue={el.style.toFixed(2)} onChange={(v) => updateEl({ style: v })} onReset={() => updateEl({ style: 0 })} />
                        <SettingSwitchRow label="说话者增强 (use_speaker_boost)" checked={el.speakerBoost} onChange={(v) => updateEl({ speakerBoost: v })} />
                        <SettingSwitchRow label="语音自动标注情绪" checked={el.autoEmotion} onChange={(v) => updateEl({ autoEmotion: v })} />
                        <SettingSliderRow label="语速" value={el.speed} min={0.5} max={2.0} step={0.05} displayValue={`${el.speed.toFixed(2)}x`} onChange={(v) => updateEl({ speed: v })} onReset={() => updateEl({ speed: 1.0 })} />
                        <div className="px-4 py-3 space-y-1.5">
                            <div className="text-[12.5px] font-medium text-slate-700">自定义读音字典（多音字修正）</div>
                            <textarea rows={3} value={el.pronunciationDict} onChange={(e) => updateEl({ pronunciationDict: e.target.value })} placeholder={"银行/(yin2)(hang2)"} className="w-full text-[12px] font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 resize-none" />
                        </div>
                    </div>
                </>
            )}
        </>
    );
}

export function PhonePeekSection({ data, onChange }: PlaySectionProps) {
    const sessions = loadChatSessions();
    const contacts = loadChatContacts();
    const chars = loadCharacters();

    const toggleLock = (sid: string) => {
        const exists = data.lockedSessionIds.includes(sid);
        onChange({ lockedSessionIds: exists ? data.lockedSessionIds.filter((id) => id !== sid) : [...data.lockedSessionIds, sid] });
    };

    const sessionLabel = (sid: string) => {
        const s = sessions.find((x) => x.id === sid);
        if (!s) return sid;
        if (s.isGroup) return s.groupName || "群聊";
        const c = contacts.find((ct) => ct.id === s.contactId);
        const ch = chars.find((x) => x.id === (c?.characterId || s.contactId));
        return s.alias || ch?.name || "会话";
    };

    return (
        <>
            <SettingSwitchRow label="允许角色翻我的手机" desc="上锁的对话不会被读取" checked={data.phonePeekEnabled} onChange={(v) => onChange({ phonePeekEnabled: v })} />
            {data.phonePeekEnabled && (
                <>
                    <SettingSwitchRow label="消息（你和其他人的对话）" checked={data.peekApps.messages} onChange={(v) => onChange({ peekApps: { ...data.peekApps, messages: v } })} />
                    <SettingSwitchRow label="日历（接下来的行程）" checked={data.peekApps.calendar} onChange={(v) => onChange({ peekApps: { ...data.peekApps, calendar: v } })} />
                    <SettingSwitchRow label="每次翻之前先问我" checked={data.peekAskFirst} onChange={(v) => onChange({ peekAskFirst: v })} />
                    <SettingSwitchRow label="允许 TA 动我的手机（可撤销）" badge="入口" checked={data.peekAllowActions} onChange={(v) => onChange({ peekAllowActions: v })} />
                    <div className="px-4 py-3 space-y-2">
                        <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-700">
                            <Lock className="w-3.5 h-3.5 text-slate-400" /> 上锁的对话
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {sessions.map((s) => {
                                const locked = data.lockedSessionIds.includes(s.id);
                                return (
                                    <button key={s.id} type="button" onClick={() => toggleLock(s.id)} className={`px-2.5 py-1 rounded-lg text-[12px] border ${locked ? "bg-slate-900 text-white border-slate-900" : "bg-slate-50 text-slate-600 border-slate-200"}`}>
                                        {locked ? "🔒 " : ""}{sessionLabel(s.id)}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </>
            )}
        </>
    );
}

export function MascotSection({ data, onChange }: PlaySectionProps) {
    return <SettingSwitchRow label="开启角色桌宠" desc="Shimeji 爬屏与待机台词预留入口" badge="入口" checked={data.mascotEnabled} onChange={(v) => onChange({ mascotEnabled: v })} />;
}

export function AppearanceSection({ data, onChange, charAvatarUrl, backgroundImage, onChangeBackgroundImage }: PlaySectionProps) {
    const handleBgUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => { if (typeof reader.result === "string") onChangeBackgroundImage(reader.result); };
        reader.readAsDataURL(file);
        e.target.value = "";
    };
    return (
        <>
            <SettingSwitchRow label="显示已读状态" checked={data.showReadStatus} onChange={(v) => onChange({ showReadStatus: v })} />
            <div className="px-4 py-3 space-y-2">
                <div className="text-[13.5px] font-medium text-slate-800">聊天背景</div>
                <div className="flex items-center gap-2">
                    <label className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[12px] cursor-pointer flex items-center gap-1.5">
                        <Upload className="w-3.5 h-3.5" /> 上传背景图
                        <input type="file" accept="image/*" className="hidden" onChange={handleBgUpload} />
                    </label>
                    {backgroundImage && (
                        <button type="button" onClick={() => onChangeBackgroundImage(undefined)} className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-600 text-[12px]">恢复默认</button>
                    )}
                </div>
            </div>

            <div className="px-4 py-3 space-y-3">
                <div className="text-[13px] font-medium text-slate-700">气泡样式预览</div>
                <div className="rounded-xl border border-slate-200/80 p-3 space-y-2.5 bg-slate-50" style={backgroundImage ? { backgroundImage: `url(${backgroundImage})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}>
                    <div className="flex items-end gap-2">
                        {data.showChatAvatars && (
                            <div className="bg-slate-200 shrink-0 overflow-hidden rounded-full" style={{ width: data.avatarSize, height: data.avatarSize }}>
                                {charAvatarUrl && <img src={charAvatarUrl} alt="" className="w-full h-full object-cover" />}
                            </div>
                        )}
                        <div className="px-3 py-2 rounded-2xl shadow-sm max-w-[75%]" style={{ backgroundColor: data.theirBubbleBg, color: data.theirBubbleText, fontSize: `${data.fontSize}px` }}>
                            期待我们下次见面 ✨
                        </div>
                    </div>
                    <div className="flex items-end justify-end gap-2">
                        <div className="px-3 py-2 rounded-2xl shadow-sm max-w-[75%]" style={{ backgroundColor: data.myBubbleBg, color: data.myBubbleText, fontSize: `${data.fontSize}px` }}>
                            我也很期待！
                        </div>
                        {data.showChatAvatars && (
                            <div className="bg-slate-300 text-slate-600 shrink-0 overflow-hidden rounded-full flex items-center justify-center text-[12px] font-semibold" style={{ width: data.avatarSize, height: data.avatarSize }}>
                                我
                            </div>
                        )}
                    </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1.5">
                        <div className="text-[12px] font-medium text-slate-600">我的气泡 (Me)</div>
                        <div className="flex items-center gap-2 text-[11.5px] text-slate-500">
                            <label className="flex items-center gap-1 cursor-pointer">
                                <input type="color" value={data.myBubbleBg} onChange={(e) => onChange({ myBubbleBg: e.target.value })} className="w-6 h-6 rounded border-0 cursor-pointer" /> 背景
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                                <input type="color" value={data.myBubbleText} onChange={(e) => onChange({ myBubbleText: e.target.value })} className="w-6 h-6 rounded border-0 cursor-pointer" /> 文字
                            </label>
                        </div>
                    </div>
                    <div className="space-y-1.5">
                        <div className="text-[12px] font-medium text-slate-600">对方的气泡 (Them)</div>
                        <div className="flex items-center gap-2 text-[11.5px] text-slate-500">
                            <label className="flex items-center gap-1 cursor-pointer">
                                <input type="color" value={data.theirBubbleBg} onChange={(e) => onChange({ theirBubbleBg: e.target.value })} className="w-6 h-6 rounded border-0 cursor-pointer" /> 背景
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                                <input type="color" value={data.theirBubbleText} onChange={(e) => onChange({ theirBubbleText: e.target.value })} className="w-6 h-6 rounded border-0 cursor-pointer" /> 文字
                            </label>
                        </div>
                    </div>
                </div>

                <div className="space-y-2.5 pt-1">
                    <div className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">我的气泡 CSS</div>
                        <CssCodeEditor value={data.myBubbleCss} onChange={(v) => onChange({ myBubbleCss: v })} placeholder="自定义我的气泡 CSS..." minHeight={110} />
                    </div>
                    <div className="space-y-1">
                        <div className="text-[12px] font-medium text-slate-600">对方气泡 CSS</div>
                        <CssCodeEditor value={data.theirBubbleCss} onChange={(v) => onChange({ theirBubbleCss: v })} placeholder="自定义对方气泡 CSS..." minHeight={110} />
                    </div>
                </div>
            </div>

            <SettingSwitchRow label="引用显示我的名称" checked={data.quoteShowMyName} onChange={(v) => onChange({ quoteShowMyName: v })} />
            <SettingSwitchRow label="显示聊天头像" desc="开启后在每组连续消息最下方显示双方圆形头像" checked={data.showChatAvatars} onChange={(v) => onChange({ showChatAvatars: v })} />
            <SettingSliderRow label="字体大小" value={data.fontSize} min={12} max={24} step={1} displayValue={`${data.fontSize}px`} onChange={(v) => onChange({ fontSize: v })} onReset={() => onChange({ fontSize: 15 })} />
            <SettingSliderRow label="头像大小" value={data.avatarSize} min={28} max={56} step={2} displayValue={`${data.avatarSize}px`} onChange={(v) => onChange({ avatarSize: v })} onReset={() => onChange({ avatarSize: 38 })} />
        </>
    );
}
