"use client";

import { useState } from "react";
import {
  Award,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  Gift,
  Heart,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Star,
  Swords,
  Trash2,
  X,
} from "lucide-react";
import type { Character } from "@/lib/character-types";
import {
  addCollectedMoment,
  calcAnniversaryCountdown,
  calcBondBreakdown,
  computeLiveFixedTaskCounts,
  EASTER_EGG_LEVELS,
  evaluateMilestoneBadges,
  generateCoupleAiText,
  getEasterEggTitle,
  todayIso,
  unlockStoryAchievement,
  updateCoupleSpace,
} from "./storage";
import {
  FIXED_BOND_TASKS,
  type CoupleSpaceRecord,
  type GiftCategory,
  type WishCategory,
} from "./types";

function SubHeader({
  title,
  subtitle,
  onBack,
  rightAction,
}: {
  title: string;
  subtitle?: string;
  onBack: () => void;
  rightAction?: React.ReactNode;
}) {
  return (
    <div className="shrink-0 bg-[#faf7f4]/95 backdrop-blur-md border-b border-[#ece4dd]">
      <div className="page-header-safe-area" />
      <div className="px-4 py-2.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="w-8 h-8 rounded-full bg-white shadow-xs border border-[#ece4dd] flex items-center justify-center text-[#5b4d48] cursor-pointer"
          aria-label="返回"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="text-center min-w-0">
          <div className="text-[15px] font-semibold text-[#3f3430] truncate">{title}</div>
          {subtitle ? <div className="text-[10.5px] text-[#9b8b84]">{subtitle}</div> : null}
        </div>
        <div className="min-w-8 flex justify-end">{rightAction}</div>
      </div>
    </div>
  );
}

// ── 1. 牵绊时光（TA 收藏的我们的消息）──
export function TimelineSubpage({
  char,
  record,
  onBack,
}: {
  char: Character;
  record: CoupleSpaceRecord;
  onBack: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [quote, setQuote] = useState("");
  const [comment, setComment] = useState("");

  const handleAdd = () => {
    if (!quote.trim()) return;
    addCollectedMoment(char.id, {
      quote: quote.trim(),
      comment: comment.trim() || "想把这一刻留在牵绊时光里。",
      savedBy: "user",
      tag: "收藏",
    });
    setQuote("");
    setComment("");
    setAdding(false);
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#faf7f4] text-[#3f3430]">
      <SubHeader
        title="牵绊时光"
        subtitle="OUR STORY · 心动消息收藏"
        onBack={onBack}
        rightAction={
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="w-8 h-8 rounded-full bg-[#c48b92] text-white flex items-center justify-center cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        }
      />
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3" style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}>
        <div className="text-center py-2 space-y-1">
          <div className="text-[20px] font-serif italic text-[#b97a82]">Love & All the Little Things</div>
          <div className="text-[11px] text-[#9b8b84]">聊天里 TA 觉得戳心的句子会自动收藏到这里，并附上一句评语</div>
        </div>

        {record.collectedMoments.length === 0 ? (
          <div className="rounded-2xl bg-white border border-[#efe7e0] p-8 text-center text-[12.5px] text-[#9b8b84]">
            还没有收藏的消息。聊天里 TA 会悄悄收藏戳心瞬间，也可以点右上角 + 手动珍藏。
          </div>
        ) : (
          record.collectedMoments.map(m => {
            const d = new Date(m.createdAt);
            const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
            return (
              <div key={m.id} className="rounded-2xl bg-white border border-[#efe7e0] p-4 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="text-[11px] text-[#a3948d] font-mono">{dateStr}</div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-[#f8eff0] text-[#b97a82] text-[10.5px]">
                      {m.savedBy === "character" ? `${char.name} 收藏` : "我收藏的"}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateCoupleSpace(char.id, prev => ({
                          ...prev,
                          collectedMoments: prev.collectedMoments.filter(x => x.id !== m.id),
                        }))
                      }
                      className="text-[#c5b8b2] hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="text-[13.5px] leading-relaxed text-[#3f3430]">「{m.quote}」</div>
                {m.comment ? (
                  <div className="rounded-xl bg-[#faf5f3] border border-[#f2e6e4] p-3 text-[12.5px] text-[#6d5955] leading-relaxed">
                    <span className="font-semibold text-[#b97a82] mr-1.5">{char.name}：</span>
                    {m.comment}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {adding && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[340px] rounded-3xl bg-[#faf7f4] p-4 space-y-3 shadow-xl">
            <div className="text-[15px] font-bold text-[#3f3430]">手动珍藏一句话</div>
            <textarea
              rows={3}
              value={quote}
              onChange={e => setQuote(e.target.value)}
              placeholder="输入想珍藏的对话或瞬间…"
              className="w-full rounded-xl border border-[#e6dcd4] bg-white p-2.5 text-[13px] outline-none"
            />
            <input
              type="text"
              value={comment}
              onChange={e => setComment(e.target.value)}
              placeholder="写一句备注或评语（可选）"
              className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px] outline-none"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdding(false)} className="px-4 py-1.5 rounded-full bg-[#ece4dd] text-[12.5px] text-[#5b4d48]">取消</button>
              <button type="button" onClick={handleAdd} className="px-4 py-1.5 rounded-full bg-[#c48b92] text-white text-[12.5px] font-semibold">收藏</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 2. 纪念日 D'DAY MEMO（强联动聊天上下文）──
export function AnniversarySubpage({
  char,
  record,
  onBack,
}: {
  char: Character;
  record: CoupleSpaceRecord;
  onBack: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(todayIso());
  const [repeatYearly, setRepeatYearly] = useState(true);

  const sorted = [...record.anniversaries]
    .map(a => ({ item: a, cd: calcAnniversaryCountdown(a) }))
    .sort((a, b) => a.cd.days - b.cd.days);
  const top = sorted[0];

  const handleAdd = () => {
    if (!title.trim() || !date) return;
    updateCoupleSpace(char.id, prev => ({
      ...prev,
      anniversaries: [
        ...prev.anniversaries,
        { id: `ann_${Date.now()}`, title: title.trim(), date, repeatYearly },
      ],
    }));
    setTitle("");
    setAdding(false);
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#f5f2ed] text-[#3f3430]">
      <SubHeader title="纪念日" subtitle="D'DAY MEMO · 自动提醒 TA" onBack={onBack} />
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5" style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}>
        {top ? (
          <div className="py-4 space-y-1">
            <div className="text-[10.5px] tracking-[0.2em] uppercase text-[#9b8b84]">
              {top.cd.label === "TODAY" ? "TODAY IS THE DAY" : "APPROACHING EVENT"}
            </div>
            <div className="text-[56px] font-serif leading-none text-[#2c2523]">{top.cd.days}</div>
            <div className="text-[18px] font-medium text-[#3f3430] pt-1">{top.item.title}</div>
            <div className="text-[12px] italic text-[#9b8b84]">{top.cd.nextDateStr}</div>
          </div>
        ) : (
          <div className="py-6 text-[13px] text-[#9b8b84]">
            添加你们的生日、纪念日或重要日子，临近和当天会强提醒注入聊天，让 {char.name} 牢牢记住并主动提起。
          </div>
        )}

        <div className="rounded-3xl bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] tracking-[0.16em] uppercase text-[#9b8b84]">ALL MEMOS</span>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="px-3.5 py-1.5 rounded-full bg-[#2c2523] text-white text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>

          {sorted.length === 0 ? (
            <div className="py-6 text-center text-[12.5px] text-[#a3948d]">还没有添加任何纪念日</div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {sorted.map(({ item, cd }) => (
                <div key={item.id} className="rounded-2xl bg-[#faf8f5] border border-[#efe7e0] p-3.5 relative">
                  <button
                    type="button"
                    onClick={() =>
                      updateCoupleSpace(char.id, prev => ({
                        ...prev,
                        anniversaries: prev.anniversaries.filter(x => x.id !== item.id),
                      }))
                    }
                    className="absolute top-2.5 right-2.5 text-[#c5b8b2] hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <div className="text-[24px] font-serif text-[#2c2523] leading-tight">{cd.days}</div>
                  <div className="inline-block mt-1 px-2 py-0.5 rounded bg-[#ece6df] text-[9.5px] tracking-wider text-[#7d6f68]">
                    {cd.label === "TODAY" ? "就是今天" : cd.label === "AWAITING" ? "AWAITING" : "已过去"}
                  </div>
                  <div className="text-[13px] font-medium text-[#3f3430] mt-2.5 truncate">{item.title}</div>
                  <div className="text-[10.5px] text-[#9b8b84] mt-0.5">{item.date}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {adding && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[340px] rounded-3xl bg-[#faf7f4] p-4 space-y-3 shadow-xl">
            <div className="text-[15px] font-bold">添加重要纪念日</div>
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="例如：Simon 的生日 / 结婚纪念日"
              className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px] outline-none"
            />
            <input
              type="date"
              value={date}
              onChange={e => setDate(e.target.value)}
              className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px] outline-none"
            />
            <label className="flex items-center gap-2 text-[12.5px] text-[#5b4d48]">
              <input type="checkbox" checked={repeatYearly} onChange={e => setRepeatYearly(e.target.checked)} />
              <span>每年循环倒数（生日 / 周年）</span>
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdding(false)} className="px-4 py-1.5 rounded-full bg-[#ece4dd] text-[12.5px]">取消</button>
              <button type="button" onClick={handleAdd} className="px-4 py-1.5 rounded-full bg-[#2c2523] text-white text-[12.5px] font-semibold">保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 3. 成就墙（固定里程碑 + 聊天实时触发的剧情成就）──
export function AchievementsSubpage({
  char,
  record,
  onBack,
}: {
  char: Character;
  record: CoupleSpaceRecord;
  onBack: () => void;
}) {
  const milestones = evaluateMilestoneBadges(record);
  const unlockedCount = milestones.filter(m => m.unlocked).length + record.storyAchievements.length;
  const totalCount = milestones.length + record.storyAchievements.length;
  const [addingStory, setAddingStory] = useState(false);
  const [stTitle, setStTitle] = useState("");
  const [stDesc, setStDesc] = useState("");

  const tierBg = (tier: "pink" | "silver" | "gold" | "cyan", unlocked: boolean) => {
    if (!unlocked) return "linear-gradient(135deg, #e5e7eb, #d1d5db)";
    if (tier === "pink") return "linear-gradient(135deg, #fbcfe8, #f472b6)";
    if (tier === "silver") return "linear-gradient(135deg, #cbd5e1, #94a3b8)";
    if (tier === "cyan") return "linear-gradient(135deg, #a5f3fc, #22d3ee)";
    return "linear-gradient(135deg, #fde68a, #f59e0b)";
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#faf7f4] text-[#3f3430]">
      <SubHeader
        title="成就墙"
        subtitle={`${unlockedCount} / ${totalCount} 已解锁`}
        onBack={onBack}
        rightAction={
          <button
            type="button"
            onClick={() => setAddingStory(true)}
            className="px-2.5 py-1 rounded-full bg-[#f3e5e6] text-[#b97a82] text-[11.5px] font-medium cursor-pointer"
          >
            + 补录剧情
          </button>
        }
      />
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5" style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}>
        {/* 剧情成就区 */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[13px] font-semibold text-[#6d5955] inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#06b6d4]" /> 剧情成就（聊天触发）
            </span>
            <span className="text-[11.5px] text-[#9b8b84]">{record.storyAchievements.length}</span>
          </div>

          {record.storyAchievements.length === 0 ? (
            <div className="rounded-2xl bg-white border border-[#efe7e0] p-4 text-[12px] text-[#9b8b84] leading-relaxed">
              聊天中发生动人或里程碑剧情时，{char.name} 会自动弹出「🏆 解锁剧情成就」横幅并永久珍藏在这里。
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {record.storyAchievements.map(ach => (
                <div key={ach.id} className="rounded-2xl bg-white border border-[#efe7e0] p-3.5 flex flex-col items-center text-center relative shadow-xs">
                  <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-full bg-[#06b6d4] text-white text-[9.5px] font-semibold">
                    剧情
                  </span>
                  <div
                    className="w-11 h-11 rounded-full flex items-center justify-center text-white shadow-sm mt-1 mb-2"
                    style={{ background: "linear-gradient(135deg, #fbcfe8, #f472b6)" }}
                  >
                    <Heart className="w-5 h-5 fill-white/80" />
                  </div>
                  <div className="text-[13px] font-semibold text-[#3f3430]">{ach.title}</div>
                  <div className="text-[11px] text-[#8d7d77] mt-1 leading-relaxed">{ach.desc}</div>
                  <div className="text-[10px] text-[#b4a6a0] mt-2 font-mono">{ach.unlockedAt}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 固定里程碑成就 */}
        <div className="space-y-2.5">
          <div className="text-[13px] font-semibold text-[#6d5955] px-1">里程碑徽章</div>
          <div className="grid grid-cols-2 gap-2.5">
            {milestones.map(m => (
              <div
                key={m.id}
                className={`rounded-2xl bg-white border border-[#efe7e0] p-3.5 flex flex-col items-center text-center ${
                  m.unlocked ? "shadow-xs" : "opacity-60"
                }`}
              >
                <div
                  className="w-11 h-11 rounded-full flex items-center justify-center text-white mb-2"
                  style={{ background: tierBg(m.tier, m.unlocked) }}
                >
                  <Award className="w-5 h-5" />
                </div>
                <div className="text-[13px] font-semibold text-[#3f3430]">{m.title}</div>
                <div className="text-[11px] text-[#9b8b84] mt-0.5">{m.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {addingStory && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[340px] rounded-3xl bg-[#faf7f4] p-4 space-y-3 shadow-xl">
            <div className="text-[15px] font-bold">手动补录剧情成就</div>
            <input
              type="text"
              value={stTitle}
              onChange={e => setStTitle(e.target.value)}
              placeholder="成就标题（如：星空与吻痕）"
              className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px] outline-none"
            />
            <textarea
              rows={3}
              value={stDesc}
              onChange={e => setStDesc(e.target.value)}
              placeholder="一句话记录这一刻发生了什么…"
              className="w-full rounded-xl border border-[#e6dcd4] bg-white p-2.5 text-[13px] outline-none"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddingStory(false)} className="px-4 py-1.5 rounded-full bg-[#ece4dd] text-[12.5px]">取消</button>
              <button
                type="button"
                onClick={() => {
                  if (!stTitle.trim() || !stDesc.trim()) return;
                  unlockStoryAchievement(char.id, stTitle, stDesc);
                  setStTitle("");
                  setStDesc("");
                  setAddingStory(false);
                }}
                className="px-4 py-1.5 rounded-full bg-[#c48b92] text-white text-[12.5px] font-semibold"
              >
                解锁并保存
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 4. 羁绊等级（任务 / 挑战 / 彩蛋 / 经验来源）──
export function BondLevelSubpage({
  char,
  record,
  onBack,
}: {
  char: Character;
  record: CoupleSpaceRecord;
  onBack: () => void;
}) {
  const [tab, setTab] = useState<"tasks" | "challenge" | "easter" | "xp">("tasks");
  const bond = calcBondBreakdown(record);
  const today = todayIso();

  // Agreed task modal & AI design
  const [addingTask, setAddingTask] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDesc, setTaskDesc] = useState("");
  const [taskCadence, setTaskCadence] = useState<"daily" | "weekly">("daily");
  const [taskXp, setTaskXp] = useState(15);
  const [aiBusy, setAiBusy] = useState(false);

  // Challenge state
  const [answerDraft, setAnswerDraft] = useState("");
  const [activeEggLv, setActiveEggLv] = useState<number | null>(null);

  const randomPool = [
    `一小时内和 ${char.name} 聊 15 句`,
    `给 ${char.name} 分享一件今天发生的小事`,
    `和 ${char.name} 互道一次认真的晚安`,
    `问问 ${char.name} 今天心情打几分`,
  ];
  const randomTask =
    record.randomTask && record.randomTask.date === today
      ? record.randomTask
      : { date: today, title: randomPool[0], xp: 35, accepted: false, completed: false };

  const handleDesignWithAi = async () => {
    if (aiBusy) return;
    setAiBusy(true);
    const res = await generateCoupleAiText(
      char.id,
      "请你和用户一起设计一条温馨、贴合你性格的情侣日常约定任务。请严格按「标题|具体内容|daily或weekly|分值(10-40)」的单行格式回复，不要多余废话。",
      "帮我想一个我们之间可以一起坚持的专属约定任务。",
    );
    setAiBusy(false);
    if (res.ok && res.text) {
      const parts = res.text.split("|").map(s => s.trim());
      if (parts.length >= 2) {
        updateCoupleSpace(char.id, prev => ({
          ...prev,
          agreedTasks: [
            {
              id: `at_${Date.now()}`,
              title: parts[0],
              desc: parts[1],
              cadence: parts[2] === "weekly" ? "weekly" : "daily",
              xp: Math.min(50, Math.max(10, Number(parts[3]) || 20)),
              createdBy: "both",
              userDoneKeys: [],
              charDoneKeys: [],
            },
            ...prev.agreedTasks,
          ],
        }));
      }
    }
  };

  const handleAskChallenge = async () => {
    if (aiBusy) return;
    setAiBusy(true);
    const res = await generateCoupleAiText(
      char.id,
      "请以你的口吻给用户出一道有趣的默契/情侣挑战小题（1-2句话），不要给答案。",
      "给我出一道今天的羁绊挑战题吧！",
    );
    setAiBusy(false);
    if (res.ok && res.text) {
      updateCoupleSpace(char.id, prev => ({
        ...prev,
        challenges: [{ id: `ch_${Date.now()}`, question: res.text!, createdAt: Date.now() }, ...prev.challenges],
      }));
    }
  };

  const handleSubmitChallenge = async (challengeId: string, question: string) => {
    if (!answerDraft.trim() || aiBusy) return;
    setAiBusy(true);
    const res = await generateCoupleAiText(
      char.id,
      "请对用户的回答打分(0-100)并写一句符合你人设的简短评语。格式严格为「分数|评语」。",
      `题目：${question}\n用户回答：${answerDraft.trim()}`,
    );
    setAiBusy(false);
    const parts = (res.text || "90|答得不错。").split("|");
    const score = Math.min(100, Math.max(0, Number(parts[0]) || 90));
    const feedback = (parts[1] || res.text || "答得不错。").trim();
    updateCoupleSpace(char.id, prev => ({
      ...prev,
      challenges: prev.challenges.map(c =>
        c.id === challengeId ? { ...c, userAnswer: answerDraft.trim(), score, feedback, xpEarned: score } : c,
      ),
    }));
    setAnswerDraft("");
  };

  const handleOpenEasterEgg = async (lv: number) => {
    if (bond.level < lv) return;
    setActiveEggLv(lv);
    if (record.easterEggs[lv]) return;
    setAiBusy(true);
    const res = await generateCoupleAiText(
      char.id,
      `你们的羁绊达到了 ${getEasterEggTitle(lv)}。请用真挚、符合你人设的口吻给用户写一封 180-300 字的专属彩蛋信，聊聊这段时间对她、对这段关系的感想。`,
      "拆开这封羁绊等级彩蛋信。",
    );
    setAiBusy(false);
    if (res.ok && res.text) {
      updateCoupleSpace(char.id, prev => ({
        ...prev,
        easterEggs: { ...prev.easterEggs, [lv]: { content: res.text!, createdAt: today } },
      }));
    }
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#faf7f4] text-[#3f3430]">
      <SubHeader title="羁绊等级" onBack={onBack} />
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3.5" style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}>
        {/* 顶部等级进度卡 */}
        <div className="rounded-2xl p-4 space-y-2.5" style={{ background: "linear-gradient(135deg, #f5e2e5 0%, #f1d9dc 100%)" }}>
          <div className="text-[24px] font-bold text-[#6e3b43]">Lv.{bond.level}</div>
          <div className="h-2 rounded-full bg-white/60 overflow-hidden">
            <div className="h-full rounded-full bg-[#c48b92]" style={{ width: `${(bond.inLevelXp / 200) * 100}%` }} />
          </div>
          <div className="flex justify-between text-[11.5px] text-[#8d5c63] font-mono">
            <span>{bond.inLevelXp} / 200</span>
            <span>升级还需 {bond.needXp} 点</span>
          </div>
        </div>

        {/* 4 Tabs */}
        <div className="grid grid-cols-4 gap-1.5">
          {(
            [
              { key: "tasks", label: "任务" },
              { key: "challenge", label: "挑战" },
              { key: "easter", label: "彩蛋" },
              { key: "xp", label: "经验来源" },
            ] as const
          ).map(t => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`py-2 rounded-xl text-[12px] font-medium border cursor-pointer ${
                tab === t.key
                  ? "bg-white border-[#d6b3b8] text-[#6e3b43] shadow-xs"
                  : "bg-white/60 border-transparent text-[#8d7d77]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "tasks" && (
          <div className="space-y-4">
            {/* 今日随机任务 */}
            <div className="rounded-2xl bg-white border border-dashed border-[#dcc9cc] p-3.5 space-y-2.5">
              <div className="flex justify-between text-[11.5px]">
                <span className="text-[#9b8b84]">今日随机任务</span>
                <span className="text-[#c48b92] font-semibold">经验 +{randomTask.xp}</span>
              </div>
              <div className="text-[14px] font-semibold">{randomTask.title}</div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updateCoupleSpace(char.id, prev => ({
                      ...prev,
                      randomTask: { ...randomTask, accepted: true, completed: randomTask.accepted ? true : false },
                    }))
                  }
                  className="px-3.5 py-1 rounded-full bg-[#c48b92] text-white text-[12px] font-medium cursor-pointer"
                >
                  {randomTask.completed ? "已完成 ✓" : randomTask.accepted ? "标记完成" : "接下"}
                </button>
                {!randomTask.completed && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextTitle = randomPool[(randomPool.indexOf(randomTask.title) + 1) % randomPool.length];
                      updateCoupleSpace(char.id, prev => ({
                        ...prev,
                        randomTask: { date: today, title: nextTitle, xp: 35, accepted: false, completed: false },
                      }));
                    }}
                    className="px-3 py-1 rounded-full bg-[#f5efec] text-[#6d5955] text-[12px] cursor-pointer"
                  >
                    换一个
                  </button>
                )}
              </div>
            </div>

            {/* 我们约好的任务 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-[#8d7d77]">我们约好的任务</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={aiBusy}
                    onClick={() => void handleDesignWithAi()}
                    className="px-2.5 py-1 rounded-full bg-white border border-[#e6dcd4] text-[11.5px] text-[#5b4d48] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3 h-3 text-[#c48b92]" />
                    {aiBusy ? "设计中…" : `跟 ${char.name} 一起设计`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddingTask(true)}
                    className="px-2.5 py-1 rounded-full bg-white border border-[#e6dcd4] text-[11.5px] text-[#5b4d48] cursor-pointer"
                  >
                    + 自己加
                  </button>
                </div>
              </div>

              {record.agreedTasks.map(t => {
                const userDone = t.userDoneKeys.includes(today);
                const charDone = t.charDoneKeys.includes(today);
                return (
                  <div key={t.id} className="rounded-2xl bg-white border border-[#efe7e0] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[14px] font-semibold">{t.title}</span>
                        <span className="text-[10.5px] text-[#9b8b84]">{t.cadence === "daily" ? "每日" : "每周"}</span>
                        {t.createdBy === "both" && (
                          <span className="px-1.5 py-0.5 rounded bg-[#f8eff0] text-[#b97a82] text-[10px]">一起定的</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateCoupleSpace(char.id, prev => ({
                            ...prev,
                            agreedTasks: prev.agreedTasks.filter(x => x.id !== t.id),
                          }))
                        }
                        className="text-[#c5b8b2] hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-[12px] text-[#8d7d77]">{t.desc}</div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (userDone) return;
                          updateCoupleSpace(char.id, prev => ({
                            ...prev,
                            agreedTasks: prev.agreedTasks.map(x =>
                              x.id === t.id ? { ...x, userDoneKeys: [...x.userDoneKeys, today] } : x,
                            ),
                          }));
                        }}
                        className={`px-3 py-1 rounded-full text-[11.5px] border cursor-pointer ${
                          userDone ? "bg-[#f8eff0] border-[#d6b3b8] text-[#b97a82]" : "bg-white border-[#e6dcd4] text-[#5b4d48]"
                        }`}
                      >
                        {userDone ? "我已完成 ✓" : `我完成了 +${t.xp}`}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (charDone) return;
                          updateCoupleSpace(char.id, prev => ({
                            ...prev,
                            agreedTasks: prev.agreedTasks.map(x =>
                              x.id === t.id ? { ...x, charDoneKeys: [...x.charDoneKeys, today] } : x,
                            ),
                          }));
                        }}
                        className={`px-3 py-1 rounded-full text-[11.5px] border cursor-pointer ${
                          charDone ? "bg-[#f8eff0] border-[#d6b3b8] text-[#b97a82]" : "bg-white border-[#e6dcd4] text-[#5b4d48]"
                        }`}
                      >
                        {charDone ? `${char.name} 已完成 ✓` : `${char.name} +${Math.round(t.xp / 2)}`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 固定日常 / 周 / 里程碑任务（只读统计真实聊天/通话进度） */}
            <div className="space-y-2">
              <div className="text-[12px] font-medium text-[#8d7d77]">日常与里程碑任务</div>
              {(() => {
                const liveCounts = computeLiveFixedTaskCounts(char.id, record);
                return FIXED_BOND_TASKS.map(ft => {
                  const key = `${today}:${ft.id}`;
                  const claimed = (record.dailyCounts[key] || 0) >= ft.target;
                  const live = liveCounts[ft.id] || 0;
                  const cur = Math.max(record.dailyCounts[key] || 0, live);
                  const reached = cur >= ft.target;
                  return (
                    <div key={ft.id} className="rounded-2xl bg-white border border-[#efe7e0] p-3.5 flex items-center gap-3">
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13.5px] font-semibold">{ft.title}</span>
                          <span className="text-[10.5px] text-[#9b8b84]">
                            {ft.cadence === "daily" ? "每日" : ft.cadence === "weekly" ? "每周" : "里程碑"}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#f0eae6] overflow-hidden">
                          <div className="h-full bg-[#c48b92]" style={{ width: `${Math.min(100, (cur / ft.target) * 100)}%` }} />
                        </div>
                        <div className="text-[11px] text-[#9b8b84]">
                          {Math.min(cur, ft.target)} / {ft.target} · 经验 +{ft.xp}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={claimed}
                        onClick={() =>
                          updateCoupleSpace(char.id, prev => ({
                            ...prev,
                            dailyCounts: { ...prev.dailyCounts, [key]: ft.target },
                            extraBondXp: (prev.extraBondXp || 0) + ft.xp,
                          }))
                        }
                        className={`px-3 py-1 rounded-full text-[11.5px] font-semibold shrink-0 cursor-pointer ${
                          claimed
                            ? "bg-[#f3e5e6] text-[#b97a82]"
                            : reached
                              ? "bg-[#c48b92] text-white"
                              : "bg-[#f5e7e8] text-[#9b5b64]"
                        }`}
                      >
                        {claimed ? "✓" : reached ? `领 +${ft.xp}` : `+${ft.xp}`}
                      </button>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        )}

        {tab === "challenge" && (
          <div className="space-y-3">
            <div className="text-[12.5px] text-[#8d7d77] leading-relaxed">
              让 {char.name} 给你出一道题。你交了答案，TA 会打分、写评语，满分给 100 经验！
            </div>
            <button
              type="button"
              disabled={aiBusy}
              onClick={() => void handleAskChallenge()}
              className="w-full py-3 rounded-2xl bg-[#c48b92] text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Swords className="w-4 h-4" />
              {aiBusy ? "正在出题…" : `请 ${char.name} 出题`}
            </button>
            {record.challenges.map(ch => (
              <div key={ch.id} className="rounded-2xl bg-white border border-[#efe7e0] p-4 space-y-2.5">
                <div className="text-[13.5px] font-semibold">{ch.question}</div>
                {ch.userAnswer ? (
                  <>
                    <div className="text-[12.5px] text-[#6d5955]">你的回答：{ch.userAnswer}</div>
                    <div className="rounded-xl bg-[#faf5f3] p-3 text-[12.5px] text-[#7c4d54]">
                      <strong>{ch.score} 分</strong> · {ch.feedback}
                    </div>
                  </>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={answerDraft}
                      onChange={e => setAnswerDraft(e.target.value)}
                      placeholder="写下你的回答…"
                      className="flex-1 rounded-xl border border-[#e6dcd4] px-3 py-1.5 text-[12.5px] outline-none"
                    />
                    <button
                      type="button"
                      disabled={aiBusy || !answerDraft.trim()}
                      onClick={() => void handleSubmitChallenge(ch.id, ch.question)}
                      className="px-3.5 py-1.5 rounded-xl bg-[#c48b92] text-white text-[12px] font-semibold cursor-pointer disabled:opacity-45"
                    >
                      交卷
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {tab === "easter" && (
          <div className="space-y-2.5">
            <div className="text-[12px] text-[#8d7d77] leading-relaxed">
              每到十级与特殊等级（如 Lv.52），{char.name} 会为你写一封专属彩蛋信。到了等级点开才会写。
            </div>
            {EASTER_EGG_LEVELS.map(lv => {
              const unlocked = bond.level >= lv;
              const opened = Boolean(record.easterEggs[lv]);
              return (
                <button
                  key={lv}
                  type="button"
                  disabled={!unlocked}
                  onClick={() => void handleOpenEasterEgg(lv)}
                  className={`w-full rounded-2xl bg-white border border-[#efe7e0] p-3.5 flex items-center gap-3 text-left ${
                    unlocked ? "cursor-pointer" : "opacity-55"
                  }`}
                >
                  {unlocked ? <Mail className="w-4 h-4 text-[#c48b92]" /> : <Lock className="w-4 h-4 text-[#a3948d]" />}
                  <div className="flex-1 min-w-0">
                    <div className="text-[13.5px] font-semibold">{getEasterEggTitle(lv)}</div>
                    <div className="text-[11px] text-[#9b8b84]">
                      {!unlocked ? `还差 ${lv - bond.level} 级` : opened ? "已拆开，点击重读" : "点一下拆开"}
                    </div>
                  </div>
                  {unlocked && !opened && <span className="w-2 h-2 rounded-full bg-[#e17b89]" />}
                </button>
              );
            })}
          </div>
        )}

        {tab === "xp" && (
          <div className="rounded-2xl bg-white border border-[#efe7e0] p-4 space-y-2.5">
            <div className="text-[11.5px] text-[#9b8b84]">每 200 点升一级，经验只会累积不会掉落。</div>
            {bond.rows.map(r => (
              <div key={r.label} className="flex items-center justify-between py-1.5 border-b border-[#f4eee9] text-[13px]">
                <span>{r.label}</span>
                <span className="text-[11.5px] text-[#9b8b84]">{r.detail}</span>
                <span className="font-semibold font-mono">{r.xp}</span>
              </div>
            ))}
            <div className="flex items-center justify-between pt-2 text-[14px] font-bold text-[#6e3b43]">
              <span>合计</span>
              <span className="font-mono">{bond.totalXp}</span>
            </div>
          </div>
        )}
      </div>

      {addingTask && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[340px] rounded-3xl bg-[#faf7f4] p-4 space-y-3 shadow-xl">
            <div className="text-[15px] font-bold">新建约好任务</div>
            <input type="text" value={taskTitle} onChange={e => setTaskTitle(e.target.value)} placeholder="任务标题（如：按时填饱肚皮）" className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]" />
            <input type="text" value={taskDesc} onChange={e => setTaskDesc(e.target.value)} placeholder="任务说明…" className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]" />
            <div className="flex gap-2">
              <select value={taskCadence} onChange={e => setTaskCadence(e.target.value as "daily" | "weekly")} className="flex-1 rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]">
                <option value="daily">每日</option>
                <option value="weekly">每周</option>
              </select>
              <input type="number" min={5} max={100} value={taskXp} onChange={e => setTaskXp(Number(e.target.value))} className="w-24 rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddingTask(false)} className="px-4 py-1.5 rounded-full bg-[#ece4dd] text-[12.5px]">取消</button>
              <button
                type="button"
                onClick={() => {
                  if (!taskTitle.trim()) return;
                  updateCoupleSpace(char.id, prev => ({
                    ...prev,
                    agreedTasks: [
                      { id: `at_${Date.now()}`, title: taskTitle.trim(), desc: taskDesc.trim(), cadence: taskCadence, xp: taskXp, createdBy: "user", userDoneKeys: [], charDoneKeys: [] },
                      ...prev.agreedTasks,
                    ],
                  }));
                  setTaskTitle("");
                  setTaskDesc("");
                  setAddingTask(false);
                }}
                className="px-4 py-1.5 rounded-full bg-[#c48b92] text-white text-[12.5px] font-semibold"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {activeEggLv !== null && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setActiveEggLv(null)}>
          <div className="w-full max-w-[340px] rounded-3xl bg-[#faf7f4] p-5 space-y-3 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center">
              <div className="text-[15px] font-bold text-[#6e3b43]">{getEasterEggTitle(activeEggLv)}</div>
              <button type="button" onClick={() => setActiveEggLv(null)}><X className="w-4 h-4 text-[#9b8b84]" /></button>
            </div>
            <div className="text-[13.5px] leading-relaxed text-[#4b3e3a] whitespace-pre-wrap min-h-[100px]">
              {record.easterEggs[activeEggLv]?.content || (aiBusy ? `${char.name} 正在提笔为你写这封信…` : "加载失败，请重试")}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 5. 交换日记（双人日记本 + 完整设定）──
export function ExchangeDiarySubpage({
  char,
  record,
  onBack,
}: {
  char: Character;
  record: CoupleSpaceRecord;
  onBack: () => void;
}) {
  const [ownerTab, setOwnerTab] = useState<"user" | "character">("character");
  const [showSettings, setShowSettings] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [aiBusy, setAiBusy] = useState(false);

  const list = record.diaries.filter(d => d.author === ownerTab);

  const handleSaveUserDiary = async (asDraft: boolean) => {
    if (!draftText.trim()) return;
    const entryId = `diary_${Date.now()}`;
    const content = draftText.trim();
    updateCoupleSpace(char.id, prev => ({
      ...prev,
      diaries: [{ id: entryId, author: "user", date: todayIso(), content, draft: asDraft, createdAt: Date.now() }, ...prev.diaries],
    }));
    setDraftText("");
    if (!asDraft) {
      setAiBusy(true);
      const res = await generateCoupleAiText(
        char.id,
        `用户刚写了一篇交换日记。请用简短温暖的便利贴口吻（40-90字）回复她的日记。${record.diarySettings.styleHint}`,
        content,
      );
      setAiBusy(false);
      if (res.ok && res.text) {
        updateCoupleSpace(char.id, prev => ({
          ...prev,
          diaries: prev.diaries.map(d => (d.id === entryId ? { ...d, replyNote: res.text } : d)),
        }));
      }
    }
  };

  const handleCharWriteDiary = async () => {
    if (aiBusy) return;
    setAiBusy(true);
    const res = await generateCoupleAiText(
      char.id,
      `请写一篇今天的交换日记，字数约 ${record.diarySettings.minWords}-${record.diarySettings.maxWords} 字。文风要求：${record.diarySettings.styleHint}`,
      `今天是 ${todayIso()}，写下你今天的想法和想对用户说的话。`,
    );
    setAiBusy(false);
    if (res.ok && res.text) {
      updateCoupleSpace(char.id, prev => ({
        ...prev,
        diaries: [{ id: `diary_${Date.now()}`, author: "character", date: todayIso(), content: res.text!, createdAt: Date.now() }, ...prev.diaries],
      }));
    }
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#faf7f4] text-[#3f3430]">
      <SubHeader
        title="专属交换日记"
        subtitle="Exchange Diary"
        onBack={onBack}
        rightAction={
          <button type="button" onClick={() => setShowSettings(true)} className="w-8 h-8 rounded-full bg-white border border-[#ece4dd] flex items-center justify-center text-[#6d5955] cursor-pointer">
            <Settings className="w-4 h-4" />
          </button>
        }
      />
      <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4" style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}>
        <div className="flex justify-center gap-2">
          <button
            type="button"
            onClick={() => setOwnerTab("user")}
            className={`px-4 py-1.5 rounded-full text-[12.5px] font-medium border cursor-pointer ${
              ownerTab === "user" ? "bg-[#c48b92] text-white border-transparent" : "bg-white border-[#e6dcd4] text-[#6d5955]"
            }`}
          >
            我的日记本
          </button>
          <button
            type="button"
            onClick={() => setOwnerTab("character")}
            className={`px-4 py-1.5 rounded-full text-[12.5px] font-medium border cursor-pointer ${
              ownerTab === "character" ? "bg-[#c48b92] text-white border-transparent" : "bg-white border-[#e6dcd4] text-[#6d5955]"
            }`}
          >
            {char.name} 的日记本
          </button>
        </div>

        {ownerTab === "user" ? (
          <div className="rounded-2xl bg-white border border-[#efe7e0] p-3.5 space-y-2.5">
            <textarea
              rows={4}
              value={draftText}
              onChange={e => setDraftText(e.target.value)}
              placeholder="写下今天的日记，交给 TA 贴便利贴回信…"
              className="w-full rounded-xl bg-[#faf7f4] p-2.5 text-[13px] outline-none resize-none"
            />
            <div className="flex justify-end gap-2">
              {record.diarySettings.manualSubmitDraft && (
                <button type="button" onClick={() => void handleSaveUserDiary(true)} className="px-3.5 py-1.5 rounded-full bg-[#ece4dd] text-[12px] cursor-pointer">
                  先存草稿
                </button>
              )}
              <button
                type="button"
                disabled={aiBusy || !draftText.trim()}
                onClick={() => void handleSaveUserDiary(false)}
                className="px-4 py-1.5 rounded-full bg-[#c48b92] text-white text-[12px] font-semibold cursor-pointer disabled:opacity-45"
              >
                {aiBusy ? "等 TA 回信…" : "写完了交给 TA"}
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-3xl bg-[#1e2636] text-white p-6 text-center space-y-3 shadow-md">
            <BookOpen className="w-8 h-8 mx-auto text-sky-200/80" />
            <div className="text-[19px] font-serif tracking-wider">{char.name} Diary</div>
            <button
              type="button"
              disabled={aiBusy}
              onClick={() => void handleCharWriteDiary()}
              className="px-4 py-1.5 rounded-full bg-white/15 border border-white/25 text-[12px] text-white cursor-pointer disabled:opacity-50"
            >
              {aiBusy ? `${char.name} 正在写今日日记…` : `让 ${char.name} 写一篇今天的日记`}
            </button>
          </div>
        )}

        <div className="space-y-3">
          {list.map(d => (
            <div key={d.id} className="rounded-2xl bg-white border border-[#efe7e0] p-4 space-y-2.5">
              <div className="flex justify-between text-[11px] text-[#9b8b84]">
                <span className="font-mono">{d.date}</span>
                {d.draft && <span className="text-amber-600">草稿</span>}
              </div>
              <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap">{d.content}</div>
              {d.replyNote && (
                <div className="rounded-xl bg-[#fef9e7] border border-[#f5e7b8] p-3 text-[12.5px] text-[#6d5940]">
                  <span className="font-semibold mr-1">📌 {char.name} 的便利贴：</span>
                  {d.replyNote}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {showSettings && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setShowSettings(false)}>
          <div className="w-full max-w-[350px] max-h-[82%] overflow-y-auto rounded-3xl bg-[#faf7f4] p-4 space-y-3.5 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center">
              <span className="text-[15px] font-bold">日记设定</span>
              <button type="button" onClick={() => setShowSettings(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11.5px] text-[#7d6f68]">
                最少字数
                <input
                  type="number"
                  value={record.diarySettings.minWords}
                  onChange={e => updateCoupleSpace(char.id, p => ({ ...p, diarySettings: { ...p.diarySettings, minWords: Number(e.target.value) || 200 } }))}
                  className="mt-1 w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-1.5 text-[13px]"
                />
              </label>
              <label className="text-[11.5px] text-[#7d6f68]">
                最多字数
                <input
                  type="number"
                  value={record.diarySettings.maxWords}
                  onChange={e => updateCoupleSpace(char.id, p => ({ ...p, diarySettings: { ...p.diarySettings, maxWords: Number(e.target.value) || 1200 } }))}
                  className="mt-1 w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-1.5 text-[13px]"
                />
              </label>
            </div>
            <label className="block text-[11.5px] text-[#7d6f68]">
              文风要求
              <textarea
                rows={2}
                value={record.diarySettings.styleHint}
                onChange={e => updateCoupleSpace(char.id, p => ({ ...p, diarySettings: { ...p.diarySettings, styleHint: e.target.value } }))}
                className="mt-1 w-full rounded-xl border border-[#e6dcd4] bg-white p-2 text-[12.5px]"
              />
            </label>
            <label className="flex items-center justify-between text-[13px]">
              <span>日记进入聊天上下文</span>
              <input
                type="checkbox"
                checked={record.diarySettings.injectToChat}
                onChange={e => updateCoupleSpace(char.id, p => ({ ...p, diarySettings: { ...p.diarySettings, injectToChat: e.target.checked } }))}
              />
            </label>
            <label className="flex items-center justify-between text-[13px]">
              <span>{char.name} 每天主动写日记（{record.diarySettings.autoWriteHour}:00 后）</span>
              <input
                type="checkbox"
                checked={record.diarySettings.autoWriteEnabled}
                onChange={e => updateCoupleSpace(char.id, p => ({ ...p, diarySettings: { ...p.diarySettings, autoWriteEnabled: e.target.checked } }))}
              />
            </label>
            <label className="flex items-center justify-between text-[13px]">
              <span>手动交出日记（先存草稿）</span>
              <input
                type="checkbox"
                checked={record.diarySettings.manualSubmitDraft}
                onChange={e => updateCoupleSpace(char.id, p => ({ ...p, diarySettings: { ...p.diarySettings, manualSubmitDraft: e.target.checked } }))}
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 6. 愿望清单 ──
export function WishesSubpage({ char, record, onBack }: { char: Character; record: CoupleSpaceRecord; onBack: () => void }) {
  const [filter, setFilter] = useState<"all" | WishCategory>("all");
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [cat, setCat] = useState<WishCategory>("do");

  const doneCount = record.wishes.filter(w => w.done).length;
  const pct = record.wishes.length ? Math.round((doneCount / record.wishes.length) * 100) : 0;
  const pending = record.wishes.filter(w => !w.done && (filter === "all" || w.category === filter));
  const completed = record.wishes.filter(w => w.done);

  return (
    <div className="w-full h-full flex flex-col bg-[#faf7f4] text-[#3f3430]">
      <SubHeader title="愿望清单" onBack={onBack} />
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4" style={{ paddingBottom: "calc(80px + env(safe-area-inset-bottom, 0px))" }}>
        <div className="rounded-2xl bg-white border border-dashed border-[#e6dcd4] p-4 space-y-2">
          <div className="flex justify-between items-center">
            <div>
              <div className="text-[18px] font-serif italic text-[#c48b92]">Wishes</div>
              <div className="text-[10.5px] text-[#9b8b84]">{record.wishes.length} SHARED DREAMS · {doneCount} COME TRUE</div>
            </div>
            <div className="text-[14px] font-serif text-[#8d7d77]">{pct}%</div>
          </div>
          <div className="text-[12px] text-[#8d7d77]">已经一起实现了 {doneCount} 个浪漫愿望</div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {(
            [
              { k: "all", l: "全部" },
              { k: "place", l: "想去的地方" },
              { k: "do", l: "想一起做的事" },
              { k: "eat", l: "想一起吃的" },
              { k: "memory", l: "值得纪念" },
            ] as const
          ).map(c => (
            <button
              key={c.k}
              type="button"
              onClick={() => setFilter(c.k)}
              className={`px-3 py-1 rounded-full text-[11.5px] shrink-0 border cursor-pointer ${
                filter === c.k ? "bg-[#c48b92] text-white border-transparent" : "bg-white border-[#e6dcd4] text-[#6d5955]"
              }`}
            >
              {c.l}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          {pending.length === 0 ? (
            <div className="text-center py-8 text-[12.5px] text-[#9b8b84]">还没有未实现的愿望，点下方写下一个吧</div>
          ) : (
            pending.map(w => (
              <div key={w.id} className="rounded-2xl bg-white border border-[#efe7e0] px-3.5 py-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    updateCoupleSpace(char.id, p => ({
                      ...p,
                      wishes: p.wishes.map(x => (x.id === w.id ? { ...x, done: true } : x)),
                    }))
                  }
                  className="w-5 h-5 rounded-full border border-[#c48b92] flex items-center justify-center cursor-pointer"
                />
                <span className="flex-1 text-[13.5px]">{w.title}</span>
                <button
                  type="button"
                  onClick={() => updateCoupleSpace(char.id, p => ({ ...p, wishes: p.wishes.filter(x => x.id !== w.id) }))}
                  className="text-[#c5b8b2] hover:text-rose-500 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        {completed.length > 0 && (
          <div className="rounded-2xl bg-[#f5ecec] px-3.5 py-2.5 space-y-2">
            <button type="button" onClick={() => setShowDone(v => !v)} className="w-full flex items-center justify-between text-[12.5px] text-[#7c5c61] cursor-pointer">
              <span>🎉 已实现的约定 ({completed.length})</span>
              <ChevronDown className={`w-4 h-4 transition ${showDone ? "rotate-180" : ""}`} />
            </button>
            {showDone &&
              completed.map(w => (
                <div key={w.id} className="text-[12.5px] text-[#8d7d77] line-through pl-1 flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[#c48b92]" /> {w.title}
                </div>
              ))}
          </div>
        )}
      </div>

      <div className="p-4 flex justify-center shrink-0">
        <button type="button" onClick={() => setAdding(true)} className="px-6 py-2.5 rounded-full bg-[#d29fa6] text-white text-[13.5px] font-semibold shadow-sm cursor-pointer">
          + 写下浪漫愿望
        </button>
      </div>

      {adding && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[340px] rounded-3xl bg-[#faf7f4] p-4 space-y-3 shadow-xl">
            <div className="text-[15px] font-bold">写下浪漫愿望</div>
            <input type="text" value={title} onChange={e => setTitle(e.target.value)} placeholder="一起去看海 / 吃一顿火锅…" className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]" />
            <select value={cat} onChange={e => setCat(e.target.value as WishCategory)} className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]">
              <option value="place">想去的地方</option>
              <option value="do">想一起做的事</option>
              <option value="eat">想一起吃的</option>
              <option value="memory">值得纪念</option>
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdding(false)} className="px-4 py-1.5 rounded-full bg-[#ece4dd] text-[12.5px]">取消</button>
              <button
                type="button"
                onClick={() => {
                  if (!title.trim()) return;
                  updateCoupleSpace(char.id, p => ({
                    ...p,
                    wishes: [{ id: `w_${Date.now()}`, title: title.trim(), category: cat, done: false, createdAt: Date.now() }, ...p.wishes],
                  }));
                  setTitle("");
                  setAdding(false);
                }}
                className="px-4 py-1.5 rounded-full bg-[#c48b92] text-white text-[12.5px] font-semibold"
              >
                许愿
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 7. 礼物图鉴（专属真爱典藏 · 玻璃展示柜）──
export function GiftsSubpage({ char, record, onBack }: { char: Character; record: CoupleSpaceRecord; onBack: () => void }) {
  const [filter, setFilter] = useState<"all" | GiftCategory>("all");
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [cat, setCat] = useState<GiftCategory>("gift");
  const [from, setFrom] = useState(char.name);
  const [placeNote, setPlaceNote] = useState("");

  const list = record.gifts.filter(g => filter === "all" || g.category === filter);

  return (
    <div className="w-full h-full flex flex-col bg-[#faf7f4] text-[#3f3430]">
      <SubHeader title="专属真爱典藏" subtitle={`${record.gifts.length} KEEPSAKES OF LOVE`} onBack={onBack} />
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4" style={{ paddingBottom: "calc(80px + env(safe-area-inset-bottom, 0px))" }}>
        <div className="flex justify-center gap-2">
          {(
            [
              { k: "all", l: "全部" },
              { k: "gift", l: "礼物" },
              { k: "letter", l: "信件文书" },
              { k: "item", l: "物品" },
            ] as const
          ).map(c => (
            <button
              key={c.k}
              type="button"
              onClick={() => setFilter(c.k)}
              className={`px-3.5 py-1 rounded-full text-[12px] border cursor-pointer ${
                filter === c.k ? "bg-[#3f3430] text-white border-transparent" : "bg-white border-[#e6dcd4] text-[#6d5955]"
              }`}
            >
              {c.l}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          {list.map(g => (
            <div key={g.id} className="rounded-t-[80px] rounded-b-2xl bg-white border border-[#efe7e0] p-4 pt-7 flex flex-col items-center text-center relative shadow-xs">
              <button
                type="button"
                onClick={() => updateCoupleSpace(char.id, p => ({ ...p, gifts: p.gifts.filter(x => x.id !== g.id) }))}
                className="absolute top-3 right-3 text-[#c5b8b2] hover:text-rose-500 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <div className="w-12 h-12 rounded-full bg-[#faf1f2] flex items-center justify-center text-[#c48b92] mb-3">
                {g.category === "letter" ? <Star className="w-5 h-5" /> : <Gift className="w-5 h-5" />}
              </div>
              <div className="text-[13.5px] font-semibold">{g.title}</div>
              <div className="text-[10.5px] text-[#9b8b84] mt-1">from {g.from}</div>
              <div className="text-[10px] text-[#b4a6a0] font-mono">{g.date}</div>
              {g.placeNote && (
                <span className="mt-2 px-2 py-0.5 rounded-full bg-[#f8eff0] text-[#b97a82] text-[10px]">
                  🏠 {g.placeNote}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="p-4 flex justify-center shrink-0">
        <button type="button" onClick={() => setAdding(true)} className="px-6 py-2.5 rounded-full bg-[#d29fa6] text-white text-[13.5px] font-semibold shadow-sm cursor-pointer">
          + 收进玻璃柜
        </button>
      </div>

      {adding && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[340px] rounded-3xl bg-[#faf7f4] p-4 space-y-3 shadow-xl">
            <div className="text-[15px] font-bold">收进玻璃展示柜</div>
            <input type="text" value={title} onChange={e => setTitle(e.target.value)} placeholder="名称（如：婚戒 / 结婚证书）" className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]" />
            <select value={cat} onChange={e => setCat(e.target.value as GiftCategory)} className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]">
              <option value="gift">礼物</option>
              <option value="letter">信件文书</option>
              <option value="item">物品</option>
            </select>
            <input type="text" value={from} onChange={e => setFrom(e.target.value)} placeholder="赠予人" className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]" />
            <input type="text" value={placeNote} onChange={e => setPlaceNote(e.target.value)} placeholder="摆放位置备注（可选，如：摆在家里展示柜）" className="w-full rounded-xl border border-[#e6dcd4] bg-white px-3 py-2 text-[13px]" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdding(false)} className="px-4 py-1.5 rounded-full bg-[#ece4dd] text-[12.5px]">取消</button>
              <button
                type="button"
                onClick={() => {
                  if (!title.trim()) return;
                  updateCoupleSpace(char.id, p => ({
                    ...p,
                    gifts: [{ id: `g_${Date.now()}`, title: title.trim(), category: cat, from: from.trim() || char.name, date: todayIso(), placeNote: placeNote.trim() || undefined }, ...p.gifts],
                  }));
                  setTitle("");
                  setPlaceNote("");
                  setAdding(false);
                }}
                className="px-4 py-1.5 rounded-full bg-[#c48b92] text-white text-[12.5px] font-semibold"
              >
                收进玻璃柜
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 8. 时光信箱（轻量初版）──
export function MailboxSubpage({ char, record, onBack }: { char: Character; record: CoupleSpaceRecord; onBack: () => void }) {
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [aiBusy, setAiBusy] = useState(false);

  const handleReply = async (letterId: string, prompt: string) => {
    if (!replyDraft.trim() || aiBusy) return;
    const myText = replyDraft.trim();
    updateCoupleSpace(char.id, p => ({
      ...p,
      letters: p.letters.map(l => (l.id === letterId ? { ...l, userReply: myText } : l)),
    }));
    setReplyingId(null);
    setReplyDraft("");
    setAiBusy(true);
    const res = await generateCoupleAiText(
      char.id,
      "这是你们情侣空间的时光信箱问答。请以符合你人设的口吻简短回应（50-100字）。",
      `信箱问题：${prompt}\n用户的回信：${myText}`,
    );
    setAiBusy(false);
    if (res.ok && res.text) {
      updateCoupleSpace(char.id, p => ({
        ...p,
        letters: p.letters.map(l => (l.id === letterId ? { ...l, charReply: res.text } : l)),
      }));
    }
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#faf7f4] text-[#3f3430]">
      <SubHeader title="时光信箱" subtitle="TIME MAILBOX" onBack={onBack} />
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3" style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}>
        {record.letters.map(l => (
          <div key={l.id} className="rounded-2xl bg-white border border-[#efe7e0] p-4 space-y-3">
            <div className="flex justify-between text-[11px] text-[#9b8b84]">
              <span>📮 {l.from === "postman" ? "时光邮递员" : l.from === "character" ? `${char.name} 的寄件` : "我发出的"}</span>
              <span className="font-mono">{l.date}</span>
            </div>
            <div className="text-[14px] font-semibold leading-relaxed">{l.prompt}</div>
            {l.userReply ? (
              <div className="border-l-2 border-[#d6b3b8] pl-3 text-[12.5px] text-[#5b4d48]">
                <div className="text-[10.5px] text-[#9b8b84]">我的回信</div>
                {l.userReply}
              </div>
            ) : replyingId === l.id ? (
              <div className="flex gap-2">
                <input type="text" value={replyDraft} onChange={e => setReplyDraft(e.target.value)} placeholder="写下你的回信…" className="flex-1 rounded-xl border border-[#e6dcd4] px-3 py-1.5 text-[12.5px]" />
                <button type="button" onClick={() => void handleReply(l.id, l.prompt)} className="px-3.5 py-1.5 rounded-xl bg-[#d65757] text-white text-[12px] font-semibold cursor-pointer">
                  寄出
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setReplyingId(l.id)}
                className="w-full py-2 rounded-xl border border-[#e3b2b6] text-[#c45b63] text-[12.5px] cursor-pointer"
              >
                🔒 点击提笔回信解锁
              </button>
            )}
            {l.charReply && (
              <div className="rounded-xl bg-[#faf5f3] p-3 text-[12.5px] text-[#6d5955]">
                <div className="text-[10.5px] text-[#b97a82] mb-0.5">{char.name} 的回信</div>
                {l.charReply}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
