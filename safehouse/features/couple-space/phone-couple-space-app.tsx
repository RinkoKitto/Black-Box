"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Award,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Gift,
  Heart,
  Image as ImageIcon,
  Mail,
  Palette,
  Settings,
  Star,
  X,
} from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { getCharacterWorldGroupId, loadCharacterWorldGroups } from "@/lib/character-world-storage";
import { loadApiConfigs, resolveUserIdentity } from "@/lib/settings-storage";
import { AppStyleDrawer, AppStyleInjector } from "@/components/ui/app-style-drawer";
import {
  calcBondBreakdown,
  calcExactDays,
  COUPLE_SPACE_UPDATED_EVENT,
  loadCoupleSpace, BONDS, switchBond, lockReason,
  maybeAutoWriteDailyDiary,
  updateCoupleSpace,
} from "./storage";
import {
  AchievementsSubpage,
  AnniversarySubpage,
  BondLevelSubpage,
  ExchangeDiarySubpage,
  GiftsSubpage,
  MailboxSubpage,
  TimelineSubpage,
  WishesSubpage,
} from "./couple-subpages";

type CoupleView =
  | "home"
  | "bond"
  | "timeline"
  | "anniversary"
  | "diary"
  | "wishes"
  | "gifts"
  | "mailbox"
  | "achievements";

export function PhoneCoupleSpaceApp({ onClose }: { onClose: () => void }) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [worldGroups, setWorldGroups] = useState(() =>
    typeof window !== "undefined" ? loadCharacterWorldGroups() : [],
  );
  const [selectedCharId, setSelectedCharId] = useState<string>("");
  const [view, setView] = useState<CoupleView>("home");
  const [tick, setTick] = useState(0);
  const [showPicker, setShowPicker] = useState(false);
  const [worldFilter, setWorldFilter] = useState("all");
  const [showSettings, setShowSettings] = useState(false);
  const [showStyleDrawer, setShowStyleDrawer] = useState(false);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const chars = loadCharacters();
    setCharacters(chars);
    setWorldGroups(loadCharacterWorldGroups());
    if (chars.length > 0) {
      setSelectedCharId(prev => prev || chars[0].id);
    }
    const onUpd = () => setTick(t => t + 1);
    window.addEventListener(COUPLE_SPACE_UPDATED_EVENT, onUpd);
    return () => window.removeEventListener(COUPLE_SPACE_UPDATED_EVENT, onUpd);
  }, []);

  const activeChar = useMemo(
    () => characters.find(c => c.id === selectedCharId) || characters[0] || null,
    [characters, selectedCharId],
  );

  // 开启「每天主动写日记」且已过设定时间时，打开羁绊空间自动幂等补写当天角色日记
  useEffect(() => {
    if (!activeChar?.id) return;
    void maybeAutoWriteDailyDiary(activeChar.id);
  }, [activeChar?.id]);

  const userIdentity = useMemo(
    () => (typeof window !== "undefined" ? resolveUserIdentity(activeChar?.id) : null),
    [activeChar?.id],
  );

  const record = useMemo(
    () => (activeChar ? loadCoupleSpace(activeChar.id) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeChar?.id, tick],
  );

  const filteredChars = useMemo(() => {
    if (worldFilter === "all") return characters;
    return characters.filter(c => getCharacterWorldGroupId(c.id) === worldFilter);
  }, [characters, worldFilter]);

  const handleCoverUpload = (file: File | null) => {
    if (!file || !activeChar) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      if (dataUrl && loadCoupleSpace(activeChar.id).kind===record?.kind) {
        updateCoupleSpace(activeChar.id, p => ({ ...p, coverImage: dataUrl }));
      }
    };
    reader.readAsDataURL(file);
  };

  if (!activeChar || !record) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#faf7f4] text-[#6d5955] gap-3 p-6 text-center">
        <div>还没有创建角色，先去档案里新建一位角色吧</div>
        <button type="button" onClick={onClose} className="px-5 py-2 rounded-full bg-[#c48b92] text-white text-[13px]">
          返回桌面
        </button>
      </div>
    );
  }

  const kind = record.kind || "恋爱";
  const locked=lockReason(record);
  function visit(next:CoupleView){
    if(locked) setShowSettings(true);
    else setView(next);
  }
  if (record.detached) return <div className="h-full flex flex-col items-center justify-center gap-5 bg-stone-50">
    <p>{activeChar.name} · 已解除，记录保留在本机</p>
    <button onClick={()=>{if(confirm("恢复这个空间和历史记录？")) switchBond(activeChar.id,kind)}}>恢复{kind}空间</button>
    {characters.filter(c=>c.id!==activeChar.id).map(c=><button key={c.id} onClick={()=>setSelectedCharId(c.id)}>{c.name}</button>)}
    <button onClick={onClose}>返回</button>
  </div>;
  if (view === "timeline") return <TimelineSubpage char={activeChar} record={record} onBack={() => setView("home")} />;
  if (view === "anniversary") return <AnniversarySubpage char={activeChar} record={record} onBack={() => setView("home")} />;
  if (view === "achievements") return <AchievementsSubpage char={activeChar} record={record} onBack={() => setView("home")} />;
  if (view === "bond") return <BondLevelSubpage char={activeChar} record={record} onBack={() => setView("home")} />;
  if (view === "diary") return <ExchangeDiarySubpage char={activeChar} record={record} onBack={() => setView("home")} />;
  if (view === "wishes") return <WishesSubpage char={activeChar} record={record} onBack={() => setView("home")} />;
  if (view === "gifts") return <GiftsSubpage char={activeChar} record={record} onBack={() => setView("home")} />;
  if (view === "mailbox") return <MailboxSubpage char={activeChar} record={record} onBack={() => setView("home")} />;

  const days = calcExactDays(record.startDate);
  const bond = calcBondBreakdown(record);

  return (
    <div data-app-style="couple_space" className="w-full h-full flex flex-col overflow-hidden bg-[#faf7f4] text-[#3f3430]">
      <AppStyleInjector appId="couple_space" />
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={e => {
          handleCoverUpload(e.target.files?.[0] || null);
          e.target.value = "";
        }}
      />

      <div className="flex-1 overflow-y-auto" style={{ paddingBottom: "calc(36px + env(safe-area-inset-bottom, 0px))" }}>
        {/* 顶部封面区 */}
        <div
          className="relative w-full min-h-[320px] flex flex-col justify-between overflow-hidden"
          style={{
            background: record.coverImage
              ? `url("${record.coverImage}") center ${record.coverY??50}%/${record.coverScale?record.coverScale+"%":"cover"} no-repeat`
              : kind==="友情" ? "linear-gradient(160deg,#bcdbef,#faf7f4)" : kind==="亲情" ? "linear-gradient(160deg,#f6d49f,#faf7f4)" : "linear-gradient(160deg, #ffd6dc 0%, #fce8e4 48%, #f7efe8 100%)",
          }}
        >
          {/* 底部渐变遮罩确保天数清晰可读 */}
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-40"
            style={{ background: "linear-gradient(180deg, transparent 0%, rgba(250,247,244,0.92) 78%, #faf7f4 100%)" }}
          />

          {/* 顶栏：< 返回 | 双人头像切人 | ⚙ 设置 */}
          <div className="relative z-20">
            <div className="page-header-safe-area" />
            <div className="px-4 pt-1 flex items-center justify-between">
              <button
                type="button"
                onClick={onClose}
                aria-label="返回桌面"
                className="w-9 h-9 rounded-full bg-white/75 backdrop-blur-md border border-white/80 flex items-center justify-center text-[#5b4d48] shadow-xs cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => setShowPicker(true)}
                className="px-2 py-1 rounded-full bg-white/80 backdrop-blur-md border border-white/85 shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <div className="w-7 h-7 rounded-full bg-[#f3e5e6] overflow-hidden flex items-center justify-center text-[11px] font-semibold">
                  {userIdentity?.avatarUrl ? (
                    <img src={userIdentity.avatarUrl} alt="我" className="w-full h-full object-cover" />
                  ) : (
                    (userIdentity?.name || "我").slice(0, 1)
                  )}
                </div>
                <Heart className="w-3 h-3 text-[#d27d87] fill-[#d27d87]" />
                <div className="w-7 h-7 rounded-full bg-[#f3e5e6] overflow-hidden flex items-center justify-center text-[11px] font-semibold">
                  {activeChar.avatar ? (
                    <img src={activeChar.avatar} alt={activeChar.name} className="w-full h-full object-cover" />
                  ) : (
                    activeChar.name.slice(0, 1)
                  )}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setShowSettings(true)}
                aria-label="羁绊空间设置"
                className="w-9 h-9 rounded-full bg-white/75 backdrop-blur-md border border-white/80 flex items-center justify-center text-[#5b4d48] shadow-xs cursor-pointer"
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 封面底部：DAYS WITH YOU + 精准天数 + 专属羁绊进度条 */}
          <div className="relative z-10 px-5 pb-4 pt-16 text-center space-y-2">
            <div className="text-[10.5px] tracking-[0.26em] text-[#8d7d77] uppercase">{kind} · {record.position || "相伴时光"}</div>
            <div className="flex items-baseline justify-center gap-1">
              <span className="text-[48px] font-serif leading-none text-[#2c2523]">{days}</span>
              <span className="text-[13px] text-[#7d6f68]">天</span>
            </div>

            <button
              type="button"
              onClick={() => visit("bond")}
              className="w-full pt-1 space-y-1.5 text-left cursor-pointer"
            >
              <div className="flex items-center justify-between text-[11.5px] text-[#6d5955]">
                <span className="font-medium">Lv.{bond.level} 专属羁绊</span>
                <span className="inline-flex items-center gap-0.5 text-[#8d7d77]">
                  升级还需 {bond.needXp} 点 <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#e9ded7] overflow-hidden">
                <div className="h-full rounded-full bg-[#c48b92]" style={{ width: `${(bond.inLevelXp / 200) * 100}%` }} />
              </div>
            </button>
          </div>
        </div>

        {/* 主体卡片区 */}
        <div className="px-4 pt-2 space-y-4">
          {/* 牵绊日志 */}
          <div className="space-y-2">
            <div className="text-[11.5px] font-medium text-[#9b8b84] px-1">{locked || "羁绊日志"}</div>
            <button
              type="button"
              onClick={() => visit("timeline")}
              className="w-full rounded-[22px] bg-[#f4eee7] border border-[#ebe2d8] px-5 py-4 flex items-center justify-between text-left cursor-pointer active:scale-[0.99] transition"
            >
              <div>
                <div className="text-[16px] font-bold text-[#3f3430]">羁绊时光</div>
                <div className="text-[12px] text-[#8d7d77] mt-0.5">
                  共同珍藏的消息 · {record.collectedMoments.length} 条
                </div>
              </div>
              <span className="w-8 h-8 rounded-full bg-white flex items-center justify-center text-[#8d7d77] shadow-xs">
                <ChevronRight className="w-4 h-4" />
              </span>
            </button>
          </div>

          {/* 专属组件（6 个精选模块，匀称排列） */}
          <div className="space-y-2.5">
            <div className="text-[11.5px] font-medium text-[#9b8b84] px-1">专属组件</div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => visit("anniversary")}
                className="rounded-[24px] bg-[#f4efe9] border border-[#ece3da] p-4 flex flex-col justify-between min-h-[112px] text-left cursor-pointer active:scale-[0.98] transition"
              >
                <Heart className="w-5 h-5 text-[#b97a82]" />
                <div>
                  <div className="text-[10px] tracking-[0.16em] text-[#9b8b84]">ANNIVERSARY</div>
                  <div className="text-[15px] font-semibold text-[#3f3430] mt-0.5">纪念日</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => visit("diary")}
                className="rounded-[24px] bg-[#f4efe9] border border-[#ece3da] p-4 flex flex-col justify-between min-h-[112px] text-left cursor-pointer active:scale-[0.98] transition"
              >
                <BookOpen className="w-5 h-5 text-[#9c8279]" />
                <div>
                  <div className="text-[10px] tracking-[0.16em] text-[#9b8b84]">EXCHANGE DIARY</div>
                  <div className="text-[15px] font-semibold text-[#3f3430] mt-0.5">交换日记</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => visit("wishes")}
                className="rounded-[22px] bg-white border border-[#efe7e0] p-4 flex items-center justify-between text-left cursor-pointer active:scale-[0.98] transition"
              >
                <div>
                  <div className="text-[14.5px] font-semibold text-[#3f3430]">愿望清单</div>
                  <div className="text-[11px] text-[#9b8b84] mt-0.5">{record.wishes.length} 个约定</div>
                </div>
                <Star className="w-4 h-4 text-[#c48b92]" />
              </button>

              <button
                type="button"
                onClick={() => visit("gifts")}
                className="rounded-[22px] bg-white border border-[#efe7e0] p-4 flex items-center justify-between text-left cursor-pointer active:scale-[0.98] transition"
              >
                <div>
                  <div className="text-[14.5px] font-semibold text-[#3f3430]">礼物图鉴</div>
                  <div className="text-[11px] text-[#9b8b84] mt-0.5">{record.gifts.length} 件典藏</div>
                </div>
                <Gift className="w-4 h-4 text-[#c48b92]" />
              </button>

              <button
                type="button"
                onClick={() => visit("mailbox")}
                className="rounded-[22px] bg-[#f4efe9] border border-[#ece3da] p-4 flex items-center justify-between text-left cursor-pointer active:scale-[0.98] transition"
              >
                <div>
                  <div className="text-[9.5px] tracking-[0.14em] text-[#9b8b84]">TIME CAPSULE</div>
                  <div className="text-[14.5px] font-semibold text-[#3f3430]">时光信箱</div>
                </div>
                <Mail className="w-4 h-4 text-[#9c8279]" />
              </button>

              <button
                type="button"
                onClick={() => visit("achievements")}
                className="rounded-[22px] bg-[#f4efe9] border border-[#ece3da] p-4 flex items-center justify-between text-left cursor-pointer active:scale-[0.98] transition"
              >
                <div>
                  <div className="text-[9.5px] tracking-[0.14em] text-[#9b8b84]">MILESTONES</div>
                  <div className="text-[14.5px] font-semibold text-[#3f3430]">成就墙</div>
                </div>
                <Award className="w-4 h-4 text-[#c48b92]" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 选择角色弹窗 */}
      {showPicker && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-end justify-center" onClick={() => setShowPicker(false)}>
          <div className="w-full max-h-[75%] rounded-t-[26px] bg-white p-4 space-y-3 overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="text-[16px] font-bold text-[#1d1d1f]">选择角色</span>
              <button type="button" onClick={() => setShowPicker(false)} className="text-[13px] text-[#8e8e93] cursor-pointer">关闭</button>
            </div>
            {worldGroups.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setWorldFilter("all")}
                  className={`px-3 py-1 rounded-full text-[11.5px] shrink-0 cursor-pointer ${worldFilter === "all" ? "bg-[#e5e5ea] font-semibold" : "bg-[#f5f5f7] text-[#6b7280]"}`}
                >
                  全部 {characters.length}
                </button>
                {worldGroups.map(g => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setWorldFilter(g.id)}
                    className={`px-3 py-1 rounded-full text-[11.5px] shrink-0 cursor-pointer ${worldFilter === g.id ? "bg-[#e5e5ea] font-semibold" : "bg-[#f5f5f7] text-[#6b7280]"}`}
                  >
                    {g.name}
                  </button>
                ))}
              </div>
            )}
            <div className="space-y-1.5">
              {filteredChars.map(c => {
                const selected = c.id === activeChar.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedCharId(c.id);
                      setShowPicker(false);
                    }}
                    className={`w-full rounded-2xl px-3 py-2.5 flex items-center gap-3 text-left cursor-pointer ${selected ? "bg-[#faf5f3]" : "hover:bg-[#f7f7f9]"}`}
                  >
                    <div className="w-10 h-10 rounded-full bg-[#f0e6e4] overflow-hidden shrink-0 flex items-center justify-center font-semibold">
                      {c.avatar ? <img src={c.avatar} alt={c.name} className="w-full h-full object-cover" /> : c.name.slice(0, 1)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14.5px] font-semibold truncate">{c.name}</div>
                      {selected && <div className="text-[11px] text-[#9b8b84]">当前角色</div>}
                    </div>
                    {selected && <Check className="w-4 h-4 text-[#b97a82]" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 羁绊空间设置弹窗（含封面图 / 恋爱开始日 / 独立美化入口） */}
      {showSettings && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setShowSettings(false)}>
          <div className="w-full max-w-[340px] max-h-[85dvh] overflow-y-auto rounded-3xl bg-[#faf7f4] p-4 space-y-3.5 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center">
              <span className="text-[15px] font-bold">羁绊空间设置</span>
              <button type="button" onClick={() => setShowSettings(false)}><X className="w-4 h-4 text-[#8d7d77]" /></button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(BONDS) as (keyof typeof BONDS)[]).map(k=><button key={k} aria-pressed={kind===k}
                className={"rounded-2xl py-2 "+(kind===k?"bg-stone-800 text-white":"bg-white")}
                onClick={()=>{if(k!==kind && confirm("切换后使用独立的日记、任务与封面，原记录保留。")) switchBond(activeChar.id,k)}}>{k}</button>)}
            </div>
            <label className="block text-sm">关系定位
              <input className="block w-full rounded-xl bg-white p-2 mt-1" maxLength={80} placeholder={BONDS[kind]} value={record.position||""}
                onChange={e=>updateCoupleSpace(activeChar.id,p=>({...p,position:e.target.value}))}/>
            </label>
            <label className="flex justify-between text-sm">功能解锁
              <select value={record.unlock||"direct"} onChange={e=>updateCoupleSpace(activeChar.id,p=>({...p,unlock:e.target.value as typeof record.unlock}))}>
                <option value="direct">全部开启</option><option value="days">相伴满 7 天</option><option value="pledge">约定书</option>
              </select>
            </label>
            {record.unlock==="pledge" && <button onClick={()=>{const pledge=prompt("写下共同约定",record.pledge||"");if(pledge!==null)updateCoupleSpace(activeChar.id,p=>({...p,pledge:pledge.trim().slice(0,300)}))}}>{record.pledge||"写下共同约定后解锁"}</button>}
            {locked && <p className="text-xs text-stone-600">{locked}</p>}
            <label className="flex justify-between text-sm">空间 API
              <select className="max-w-[60%]" value={record.apiId||""} onChange={e=>updateCoupleSpace(activeChar.id,p=>({...p,apiId:e.target.value}))}>
                <option value="">跟随聊天</option>{loadApiConfigs().map(c=><option value={c.id} key={c.id}>{c.name}</option>)}
              </select>
            </label>
            {record.coverImage && <div className="space-y-2 text-sm">
              <img src={record.coverImage} alt="封面预览" className="h-24 w-full rounded-xl object-cover" style={{objectPosition:"center "+(record.coverY??50)+"%"}}/>
              <label>上下位置 <input type="range" value={record.coverY??50} onChange={e=>updateCoupleSpace(activeChar.id,p=>({...p,coverY:+e.target.value}))}/></label>
              <label className="block">封面缩放 <input type="range" min="100" max="240" value={record.coverScale||100} onChange={e=>updateCoupleSpace(activeChar.id,p=>({...p,coverScale:+e.target.value}))}/></label>
              <button onClick={()=>updateCoupleSpace(activeChar.id,p=>({...p,coverImage:undefined,coverScale:undefined,coverY:undefined}))}>移除封面</button>
            </div>}
            <button className="text-sm text-red-500" onClick={()=>{if(confirm("解除后暂停空间感知、写入和日记，保留记录供恢复？")){
                switchBond(activeChar.id,kind,true); setShowSettings(false);
            }}}>解除空间</button>
            <label className="block text-[12px] text-[#7d6f68]">
              相伴起始日
              <input
                type="date"
                value={record.startDate}
                onChange={e => updateCoupleSpace(activeChar.id, p => ({ ...p, startDate: e.target.value || p.startDate }))}
                className="mt-1 w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]"
              />
            </label>

            <button
              type="button"
              onClick={() => coverInputRef.current?.click()}
              className="w-full rounded-xl bg-white border border-[#e6dcd4] px-3.5 py-2.5 flex items-center justify-between text-[13px] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2"><ImageIcon className="w-4 h-4 text-[#c48b92]" /> 更换顶部封面图</span>
              <ChevronRight className="w-4 h-4 text-[#b4a6a0]" />
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSettings(false);
                setShowStyleDrawer(true);
              }}
              className="w-full rounded-xl bg-white border border-[#e6dcd4] px-3.5 py-2.5 flex items-center justify-between text-[13px] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2"><Palette className="w-4 h-4 text-[#c48b92]" /> 羁绊空间页面美化（CSS）</span>
              <ChevronRight className="w-4 h-4 text-[#b4a6a0]" />
            </button>
          </div>
        </div>
      )}

      <AppStyleDrawer appId="couple_space" open={showStyleDrawer} onClose={() => setShowStyleDrawer(false)} />
    </div>
  );
}
