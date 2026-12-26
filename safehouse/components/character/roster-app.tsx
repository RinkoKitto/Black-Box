"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
    ArrowRight,
    Download,
    Edit3,
    FileText,
    FolderPlus,
    Image as ImageIcon,
    Loader2,
    Maximize2,
    Network,
    Plus,
    RotateCcw,
    Search,
    Sparkles,
    Trash2,
    Upload,
    X,
} from "lucide-react";
import type { Character, CharacterPastEvent } from "@/lib/character-types";
import {
  createCharacter,
  exportCharacterAsJson,
  exportCharacterAsPng,
  loadCharacters,
  parseCharacterFromJson,
  parseCharacterFromPng,
  saveCharacters,
} from "@/lib/character-storage";
import {
  createCharacterWorldGroup,
  deleteCharacterWorldGroup,
  getCharacterWorldGroupId,
  loadCharacterWorldGroups,
  moveCharacterToWorld,
  DEFAULT_CHARACTER_WORLD_ID,
  type CharacterWorldGroup,
} from "@/lib/character-world-storage";
import { RosterWallView } from "./roster-wall-view";
import { generateRandomCharacterDraft } from "./random-char-gen";
import { isNpcCharacter } from "@/lib/character-tier";
import {
  getCharacterBinding,
  loadBindingConfig,
  loadWorldBooks,
  saveBindingConfig,
  setCharacterBinding,
} from "@/lib/settings-storage";
import type { WorldBookConfig } from "@/lib/settings-types";
import { ConfirmDialog } from "@/components/ui/modal";
import { PageShell } from "@/components/ui/page-shell";

const ACCENT = "#576b95";
const ACCENT_SOFT = "#eef1f7";

const VOICE_PROVIDERS = ["ElevenLabs", "MiniMax", "Fish Audio", "OpenAI TTS", "SoVITS"] as const;
const LANGUAGES = [
  "中文",
  "英语 (English)",
  "日语 (日本語)",
  "韩语 (한국어)",
  "法语 (Français)",
  "德语 (Deutsch)",
  "俄语 (Русский)",
] as const;

type RosterView = "list" | "npc";

function avatarImgStyle(ch: Pick<Character, "avatarScale" | "avatarOffsetX" | "avatarOffsetY">) {
  const scale = ch.avatarScale ?? 1;
  const x = ch.avatarOffsetX ?? 0;
  const y = ch.avatarOffsetY ?? 0;
  return {
    transform: `scale(${scale}) translate(${x}%, ${y}%)`,
    transformOrigin: "center center",
  };
}

export function RosterApp({
  onClose,
  onNotice,
}: {
  onClose: () => void;
  onNotice: (text: string) => void;
}) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [worldGroups, setWorldGroups] = useState<CharacterWorldGroup[]>([]);
  const [worldBooks, setWorldBooks] = useState<WorldBookConfig[]>([]);

  const [rosterView, setRosterView] = useState<RosterView>("list");
  const [selectedGroup, setSelectedGroup] = useState<string>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [fabMenuOpen, setFabMenuOpen] = useState(false);

  // Detail card & Editor modal
  const [viewingCharId, setViewingCharId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState<Character | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string>(DEFAULT_CHARACTER_WORLD_ID);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [personaFullscreen, setPersonaFullscreen] = useState(false);
  const [wbSearch, setWbSearch] = useState("");
  const [confirmDeleteChar, setConfirmDeleteChar] = useState<Character | null>(null);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<CharacterWorldGroup | null>(null);
  const [newGroupModal, setNewGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [groupPlaceholder, setGroupPlaceholder] = useState("例如：深夜书店 / 雾港旧街");
  const [showRosterWall, setShowRosterWall] = useState(false);

  // 随机生成角色弹窗
  const [showRandomGenModal, setShowRandomGenModal] = useState(false);
  const [randomGenHint, setRandomGenHint] = useState("");
  const [randomGenBusy, setRandomGenBusy] = useState(false);
  const [randomGenError, setRandomGenError] = useState("");
  const groupLongPressTimerRef = useRef<number | null>(null);

  const pickRandomGroupPlaceholder = () => {
    const samples = [
      "例如：深夜书店 / 街角咖啡馆",
      "例如：星际快递 / 轨道站",
      "例如：旧城茶馆 / 邻居们",
      "例如：雨夜剧团 / 后台",
      "例如：山间民宿 / 旅途偶遇",
      "例如：复古唱片店 / 乐队",
    ];
    return samples[Math.floor(Math.random() * samples.length)];
  };

  const handleConfirmDeleteGroup = () => {
    if (!confirmDeleteGroup) return;
    if (confirmDeleteGroup.id === DEFAULT_CHARACTER_WORLD_ID) {
      onNotice("默认分组不可删除");
      setConfirmDeleteGroup(null);
      return;
    }
    deleteCharacterWorldGroup(confirmDeleteGroup.id);
    if (selectedGroup === confirmDeleteGroup.id) setSelectedGroup("all");
    setWorldGroups(loadCharacterWorldGroups());
    onNotice(`已删除分组「${confirmDeleteGroup.name}」（角色保留在默认组）`);
    setConfirmDeleteGroup(null);
  };

  const handleRunRandomCharGen = async () => {
    setRandomGenBusy(true);
    setRandomGenError("");
    try {
      const gen = await generateRandomCharacterDraft(randomGenHint);
      const base = createCharacter({
        name: gen.name,
        persona: gen.persona,
        avatar: null,
        tags: gen.role ? [gen.role] : undefined,
        onlineOpenings: gen.firstMessage ? [gen.firstMessage] : undefined,
        tier: "main",
        tierPinned: true,
      });
      setShowRandomGenModal(false);
      setRandomGenHint("");
      setEditingDraft(base);
      setEditingGroupId(selectedGroup !== "all" ? selectedGroup : DEFAULT_CHARACTER_WORLD_ID);
      setIsCreatingNew(true);
      onNotice(`已生成角色「${gen.name}」，可微调后保存`);
    } catch (err) {
      setRandomGenError(err instanceof Error ? err.message : "随机生成失败，请重试");
    } finally {
      setRandomGenBusy(false);
    }
  };

  // Past event editor
  const [addingPast, setAddingPast] = useState(false);
  const [pastTitle, setPastTitle] = useState("");
  const [pastContent, setPastContent] = useState("");

  const importCardRef = useRef<HTMLInputElement | null>(null);
  const avatarUploadRef = useRef<HTMLInputElement | null>(null);
  const personaFileRef = useRef<HTMLInputElement | null>(null);

  const reloadAll = () => {
    setCharacters(loadCharacters());
    setWorldGroups(loadCharacterWorldGroups());
    setWorldBooks(loadWorldBooks());
  };

  useEffect(() => {
    reloadAll();
  }, []);

  const charMap = useMemo(() => {
    const m = new Map<string, Character>();
    for (const c of characters) m.set(c.id, c);
    return m;
  }, [characters]);

  const groupMap = useMemo(() => {
    const m = new Map<string, CharacterWorldGroup>();
    for (const g of worldGroups) m.set(g.id, g);
    return m;
  }, [worldGroups]);

  const mainCharacters = useMemo(
    () => characters.filter(c => !isNpcCharacter(c)),
    [characters],
  );
  const npcCharacters = useMemo(
    () => characters.filter(c => isNpcCharacter(c)),
    [characters],
  );

  const displayedCharacters = useMemo(() => {
    const pool = rosterView === "npc" ? npcCharacters : mainCharacters;
    const q = searchQuery.trim().toLowerCase();
    return pool.filter(c => {
      if (rosterView === "list" && selectedGroup !== "all") {
        if (getCharacterWorldGroupId(c.id) !== selectedGroup) return false;
      }
      if (q) {
        const hay = `${c.name} ${c.roleTitle || ""} ${c.aliases || ""} ${c.nickname || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rosterView, mainCharacters, npcCharacters, selectedGroup, searchQuery]);

  const viewingChar = viewingCharId ? charMap.get(viewingCharId) ?? null : null;

  const openNewEditor = (asNpc = false) => {
    const fresh = createCharacter({ name: "", persona: "", avatar: null });
    const draft: Character = {
      ...fresh,
      tier: asNpc ? "npc" : "main",
      tierPinned: true,
      birthdayCalendar: "solar",
      defaultLanguage: "中文",
      secondaryLanguage: "不夹杂",
      momentsChance: 20,
      voiceProvider: "ElevenLabs",
      avatarScale: 1,
      avatarOffsetX: 0,
      avatarOffsetY: 0,
      onlineOpenings: [],
      offlineOpenings: [],
      pastEvents: [],
      worldBookIds: [],
      boundCharacterId: asNpc ? mainCharacters[0]?.id : undefined,
    };
    setEditingDraft(draft);
    setEditingGroupId(selectedGroup !== "all" ? selectedGroup : DEFAULT_CHARACTER_WORLD_ID);
    setIsCreatingNew(true);
    setViewingCharId(null);
    setFabMenuOpen(false);
    setWbSearch("");
  };

  const openEditFor = (ch: Character) => {
    const bindingCfg = loadBindingConfig();
    const binding = getCharacterBinding(bindingCfg, ch.id);
    const syncedWbIds = ch.worldBookIds ?? binding?.defaults?.worldBookIds ?? [];
    setEditingDraft({
      ...ch,
      tier: isNpcCharacter(ch) ? "npc" : "main",
      birthdayCalendar: ch.birthdayCalendar || "solar",
      defaultLanguage: ch.defaultLanguage || "中文",
      secondaryLanguage: ch.secondaryLanguage || "不夹杂",
      momentsChance: ch.momentsChance ?? 20,
      voiceProvider: ch.voiceProvider || "ElevenLabs",
      avatarScale: ch.avatarScale ?? 1,
      avatarOffsetX: ch.avatarOffsetX ?? 0,
      avatarOffsetY: ch.avatarOffsetY ?? 0,
      onlineOpenings: ch.onlineOpenings || [],
      offlineOpenings: ch.offlineOpenings || [],
      pastEvents: ch.pastEvents || [],
      worldBookIds: syncedWbIds,
    });
    setEditingGroupId(getCharacterWorldGroupId(ch.id) || DEFAULT_CHARACTER_WORLD_ID);
    setIsCreatingNew(false);
    setWbSearch("");
  };

  const handleSaveDraft = () => {
    if (!editingDraft) return;
    const name = editingDraft.name.trim();
    if (!name) {
      onNotice("请先填写角色名字");
      return;
    }
    const isNpc = editingDraft.tier === "npc";
    const now = new Date().toISOString();
    const cleaned: Character = {
      ...editingDraft,
      name,
      tier: isNpc ? "npc" : "main",
      tierPinned: true,
      boundCharacterId: isNpc ? editingDraft.boundCharacterId : undefined,
      updatedAt: now,
    };

    const nextChars = isCreatingNew
      ? [...characters, cleaned]
      : characters.map(c => (c.id === cleaned.id ? cleaned : c));
    saveCharacters(nextChars);
    setCharacters(nextChars);

    if (!isNpc) {
      moveCharacterToWorld(cleaned.id, editingGroupId);
      const bindingCfg = loadBindingConfig();
      const existingBinding = getCharacterBinding(bindingCfg, cleaned.id);
      const nextBindingCfg = setCharacterBinding(bindingCfg, {
        characterId: cleaned.id,
        defaults: {
          ...(existingBinding?.defaults || {}),
          worldBookIds: cleaned.worldBookIds && cleaned.worldBookIds.length > 0 ? cleaned.worldBookIds : undefined,
        },
        appOverrides: existingBinding?.appOverrides || {},
      });
      saveBindingConfig(nextBindingCfg);
    }

    setWorldGroups(loadCharacterWorldGroups());
    setEditingDraft(null);
    setIsCreatingNew(false);
    setViewingCharId(cleaned.id);
    onNotice(`已保存「${cleaned.name}」`);
  };

  const handleDeleteChar = (ch: Character) => {
    const next = characters.filter(c => c.id !== ch.id);
    saveCharacters(next);
    setCharacters(next);
    setConfirmDeleteChar(null);
    setViewingCharId(null);
    setEditingDraft(null);
    onNotice(`已删除「${ch.name}」`);
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const lower = file.name.toLowerCase();
      const imported = lower.endsWith(".png")
        ? parseCharacterFromPng(await file.arrayBuffer())
        : parseCharacterFromJson(await file.text());
      if (!imported) {
        onNotice("无法解析角色卡，请检查文件格式");
        return;
      }
      const created = createCharacter({
        name: imported.name || "导入角色",
        persona: imported.persona || "",
        avatar: imported.avatar ?? null,
        personality: imported.personality,
        tags: imported.tags,
        tier: "main",
        tierPinned: true,
      });
      const next = [...characters, created];
      saveCharacters(next);
      setCharacters(next);
      setFabMenuOpen(false);
      setViewingCharId(created.id);
      onNotice(`已导入「${created.name}」`);
    } catch (err) {
      onNotice(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleAvatarUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !editingDraft) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setEditingDraft(prev => (prev ? { ...prev, avatar: reader.result as string } : prev));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleImportPersonaTxt = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !editingDraft) return;
    try {
      const text = await file.text();
      setEditingDraft(prev => (prev ? { ...prev, persona: text } : prev));
      onNotice("已导入人设文本");
    } catch {
      onNotice("读取文件失败，请使用 UTF-8 编码的 .txt / .md 文件");
    }
  };

  const handleCreateGroup = () => {
    const name = newGroupName.trim();
    if (!name) return;
    createCharacterWorldGroup(name);
    setWorldGroups(loadCharacterWorldGroups());
    setNewGroupName("");
    setNewGroupModal(false);
    onNotice(`已创建分组「${name}」`);
  };

  const filteredWorldBooks = useMemo(() => {
    const q = wbSearch.trim().toLowerCase();
    if (!q) return worldBooks;
    return worldBooks.filter(wb => wb.name.toLowerCase().includes(q));
  }, [worldBooks, wbSearch]);

  return (
    <PageShell
      title={rosterView === "npc" ? "NPC / 配角" : "档案"}
      onBack={() => {
        if (rosterView === "npc") setRosterView("list");
        else onClose();
      }}
      rightAction={
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setSearchOpen(v => !v);
              if (searchOpen) setSearchQuery("");
            }}
            className="p-2 rounded-full active:bg-black/5"
            style={{ color: ACCENT }}
            aria-label="搜索档案"
          >
            <Search className="w-[19px] h-[19px]" />
          </button>
          <button
            type="button"
            onClick={() => setShowRosterWall(true)}
            className="p-2 rounded-full active:bg-black/5"
            style={{ color: ACCENT }}
            title="档案墙"
            aria-label="档案墙"
          >
            <Network className="w-[19px] h-[19px]" />
          </button>
          <button
            type="button"
            onClick={() => {
              setGroupPlaceholder(pickRandomGroupPlaceholder());
              setNewGroupModal(true);
            }}
            className="p-2 rounded-full active:bg-black/5"
            style={{ color: ACCENT }}
            title="分组管理"
            aria-label="分组管理"
          >
            <FolderPlus className="w-[19px] h-[19px]" />
          </button>
        </div>
      }
    >
      <div
        className="relative w-full h-full flex flex-col overflow-hidden"
        style={{ background: "#f2f3f5", color: "#1a1a1a" }}
      >

      {/* 可选搜索栏 */}
      {searchOpen && (
        <div className="px-4 py-2 border-b" style={{ background: "#f7f7f7", borderColor: "#e8e8e8" }}>
          <input
            type="text"
            autoFocus
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="搜索角色名、职位、别名..."
            className="w-full rounded-xl px-3.5 py-2 text-[13px] bg-[#e9eaed] text-[#1a1a1a] outline-none"
          />
        </div>
      )}

      {/* ── 分组胶囊栏（全部 / 分组 / | / NPC 配角 →） ── */}
      {rosterView === "list" && (
        <div
          className="shrink-0 flex items-center gap-2 px-4 py-2.5 overflow-x-auto border-b"
          style={{ background: "#f7f7f7", borderColor: "#e8e8e8" }}
        >
          <button
            type="button"
            onClick={() => setSelectedGroup("all")}
            className="px-3.5 py-1 rounded-full text-[12.5px] font-medium shrink-0 transition"
            style={{
              background: selectedGroup === "all" ? ACCENT : "#e7e8eb",
              color: selectedGroup === "all" ? "#ffffff" : "#555555",
            }}
          >
            全部
          </button>
          {worldGroups.map(g => {
            const active = selectedGroup === g.id;
            const canDelete = g.id !== DEFAULT_CHARACTER_WORLD_ID;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setSelectedGroup(g.id)}
                onPointerDown={() => {
                  if (!canDelete) return;
                  groupLongPressTimerRef.current = window.setTimeout(() => {
                    groupLongPressTimerRef.current = null;
                    setConfirmDeleteGroup(g);
                  }, 520);
                }}
                onPointerUp={() => {
                  if (groupLongPressTimerRef.current) {
                    window.clearTimeout(groupLongPressTimerRef.current);
                    groupLongPressTimerRef.current = null;
                  }
                }}
                onPointerLeave={() => {
                  if (groupLongPressTimerRef.current) {
                    window.clearTimeout(groupLongPressTimerRef.current);
                    groupLongPressTimerRef.current = null;
                  }
                }}
                onContextMenu={(e) => {
                  if (!canDelete) return;
                  e.preventDefault();
                  setConfirmDeleteGroup(g);
                }}
                title={canDelete ? "长按删除此分组" : undefined}
                className="px-3.5 py-1 rounded-full text-[12.5px] font-medium shrink-0 transition select-none"
                style={{
                  background: active ? ACCENT : "#e7e8eb",
                  color: active ? "#ffffff" : "#555555",
                }}
              >
                {g.name}
              </button>
            );
          })}
          <span className="h-4 w-[1px] bg-black/15 shrink-0 mx-0.5" />
          <button
            type="button"
            onClick={() => setRosterView("npc")}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[12.5px] font-medium shrink-0 bg-[#e7e8eb] text-[#555555]"
          >
            NPC / 配角
            <span className="text-[11px] opacity-70">{npcCharacters.length > 0 ? npcCharacters.length : ""}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ── 角色列表（清爽白色横卡，对齐图 1） ── */}
      <div
        className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5"
        style={{ paddingBottom: "calc(84px + env(safe-area-inset-bottom, 0px))" }}
      >
        {displayedCharacters.length === 0 ? (
          <div className="rounded-2xl bg-white p-10 text-center space-y-2 border border-black/5">
            <div className="text-[14px] font-medium text-neutral-600">
              {rosterView === "npc" ? "还没有 NPC / 配角" : "这个分组里还没有角色"}
            </div>
            <p className="text-[12px] text-neutral-400">
              {rosterView === "npc"
                ? "NPC 可以绑定到某位主角，只在 TA 的故事里出现，平时不会串到其他角色那里。"
                : "点右下角蓝灰 + 号新建角色，或导入 JSON / PNG 角色卡。"}
            </p>
          </div>
        ) : (
          displayedCharacters.map(ch => {
            const boundMain = ch.boundCharacterId ? charMap.get(ch.boundCharacterId) : null;
            const subtitle =
              ch.roleTitle?.trim() ||
              (boundMain ? `绑定主角：${boundMain.name}` : ch.personality?.slice(0, 32) || "");
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setViewingCharId(ch.id)}
                className="w-full bg-white rounded-xl px-3.5 py-3 flex items-center gap-3.5 text-left border border-black/[0.04] shadow-[0_1px_2px_rgba(0,0,0,0.03)] active:scale-[0.99] transition"
              >
                <div className="w-[50px] h-[50px] rounded-[10px] overflow-hidden bg-[#eef1f7] shrink-0 flex items-center justify-center text-[18px] font-semibold text-[#576b95]">
                  {ch.avatar ? (
                    <img
                      src={ch.avatar}
                      alt={ch.name}
                      className="w-full h-full object-cover"
                      style={avatarImgStyle(ch)}
                    />
                  ) : (
                    ch.name.slice(0, 1).toUpperCase()
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[16px] font-medium text-[#1a1a1a] tracking-[0.02em] truncate font-serif">
                      {ch.name}
                    </span>
                    {boundMain && (
                      <span
                        className="px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
                        style={{ background: ACCENT_SOFT, color: ACCENT }}
                      >
                        {boundMain.name}
                      </span>
                    )}
                  </div>
                  {subtitle && (
                    <div className="text-[12px] text-[#888888] truncate mt-0.5 tracking-wide">
                      {subtitle}
                    </div>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* ── 右下角蓝灰 + 悬浮按钮与菜单 ── */}
      {fabMenuOpen && (
        <div
          className="fixed inset-0 z-30"
          onClick={() => setFabMenuOpen(false)}
        />
      )}
      {fabMenuOpen && (
        <div
          className="absolute right-4 bottom-20 z-40 min-w-[176px] rounded-xl bg-white border border-black/10 shadow-xl overflow-hidden divide-y divide-black/5"
        >
          <button
            type="button"
            onClick={() => openNewEditor(false)}
            className="w-full px-4 py-3 flex items-center gap-2.5 text-[13.5px] text-[#1a1a1a] hover:bg-neutral-50 whitespace-nowrap"
          >
            <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: ACCENT_SOFT, color: ACCENT }}>
              <Plus className="w-4 h-4" />
            </span>
            新建主角
          </button>
          <button
            type="button"
            onClick={() => openNewEditor(true)}
            className="w-full px-4 py-3 flex items-center gap-2.5 text-[13.5px] text-[#1a1a1a] hover:bg-neutral-50 whitespace-nowrap"
          >
            <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: ACCENT_SOFT, color: ACCENT }}>
              <Plus className="w-4 h-4" />
            </span>
            新建 NPC
          </button>
          <button
            type="button"
            onClick={() => {
              setFabMenuOpen(false);
              setRandomGenError("");
              setShowRandomGenModal(true);
            }}
            className="w-full px-4 py-3 flex items-center gap-2.5 text-[13.5px] text-[#1a1a1a] hover:bg-neutral-50 whitespace-nowrap"
          >
            <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: ACCENT_SOFT, color: ACCENT }}>
              <Sparkles className="w-4 h-4" />
            </span>
            随机生成角色
          </button>
          <button
            type="button"
            onClick={() => importCardRef.current?.click()}
            className="w-full px-4 py-3 flex items-center gap-2.5 text-[13.5px] text-[#1a1a1a] hover:bg-neutral-50 whitespace-nowrap"
          >
            <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: ACCENT_SOFT, color: ACCENT }}>
              <Upload className="w-4 h-4" />
            </span>
            导入角色卡
          </button>
        </div>
      )}
      <button
        type="button"
        onClick={() => setFabMenuOpen(v => !v)}
        className="absolute right-4 bottom-5 z-40 w-12 h-12 rounded-full text-white shadow-lg flex items-center justify-center active:scale-95 transition"
        style={{ background: ACCENT }}
        aria-label="新建或导入角色"
      >
        <Plus className={`w-6 h-6 transition-transform ${fabMenuOpen ? "rotate-45" : ""}`} />
      </button>
      <input
        ref={importCardRef}
        type="file"
        accept=".json,.png"
        className="hidden"
        onChange={e => void handleImportFile(e)}
      />

      {/* ── 角色查看详情卡（对齐图 2） ── */}
      {viewingChar && !editingDraft && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center p-4"
          style={{ background: "rgba(237, 237, 237, 0.94)" }}
          onClick={() => setViewingCharId(null)}
        >
          <div
            className="w-full max-w-[390px] max-h-[80vh] rounded-2xl bg-white border border-[#e5e5e5] shadow-[0_8px_28px_rgba(0,0,0,0.14)] flex flex-col overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex-1 overflow-y-auto px-6 py-7 text-center space-y-4">
              {/* 居中圆角大头像 */}
              <div className="w-[104px] h-[104px] rounded-2xl overflow-hidden mx-auto bg-[#eef1f7] flex items-center justify-center text-[36px] font-semibold text-[#576b95]">
                {viewingChar.avatar ? (
                  <img
                    src={viewingChar.avatar}
                    alt={viewingChar.name}
                    className="w-full h-full object-cover"
                    style={avatarImgStyle(viewingChar)}
                  />
                ) : (
                  viewingChar.name.slice(0, 1).toUpperCase()
                )}
              </div>

              <div className="space-y-1">
                <h2 className="text-[22px] font-bold tracking-wider text-[#1a1a1a] font-serif">
                  {viewingChar.name}
                </h2>
                {viewingChar.roleTitle && (
                  <>
                    <div className="text-[11px] tracking-widest pt-1" style={{ color: ACCENT }}>
                      身份 / 职位
                    </div>
                    <div className="text-[17px] font-semibold text-[#1a1a1a] font-serif">
                      {viewingChar.roleTitle}
                    </div>
                  </>
                )}
              </div>

              {/* 基本信息胶囊 */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {viewingChar.gender && (
                  <span className="px-2.5 py-0.5 rounded-md text-[12px]" style={{ background: ACCENT_SOFT, color: ACCENT }}>
                    {viewingChar.gender}
                  </span>
                )}
                {!isNpcCharacter(viewingChar) ? (
                  <span className="px-2.5 py-0.5 rounded-md text-[12px]" style={{ background: ACCENT_SOFT, color: ACCENT }}>
                    {groupMap.get(getCharacterWorldGroupId(viewingChar.id) || DEFAULT_CHARACTER_WORLD_ID)?.name || "默认世界"}
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-md text-[12px]" style={{ background: ACCENT_SOFT, color: ACCENT }}>
                    NPC · 绑定 {charMap.get(viewingChar.boundCharacterId || "")?.name || "未指定"}
                  </span>
                )}
                {viewingChar.birthday && (
                  <span className="px-2.5 py-0.5 rounded-md text-[12px]" style={{ background: ACCENT_SOFT, color: ACCENT }}>
                    {viewingChar.birthday}
                  </span>
                )}
              </div>

              {/* 世界书标签 */}
              {!isNpcCharacter(viewingChar) && (() => {
                const wbIds = viewingChar.worldBookIds ?? getCharacterBinding(loadBindingConfig(), viewingChar.id)?.defaults?.worldBookIds ?? [];
                const boundWbs = wbIds.map(id => worldBooks.find(w => w.id === id)).filter((w): w is WorldBookConfig => Boolean(w));
                if (boundWbs.length === 0) return null;
                return (
                  <div className="pt-2 space-y-2">
                    <div className="text-[11px] tracking-widest" style={{ color: ACCENT }}>
                      世 界 书
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      {boundWbs.map(wb => (
                        <span
                          key={wb.id}
                          className="px-2.5 py-1 rounded-md text-[12px]"
                          style={{ background: ACCENT_SOFT, color: ACCENT }}
                        >
                          {wb.name}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* 人设/描述 */}
              <div className="pt-3 space-y-2">
                <div className="text-[11px] tracking-widest" style={{ color: ACCENT }}>
                  人 设 / 描 述
                </div>
                <div className="text-[13.5px] leading-[1.85] text-[#2a2a2a] whitespace-pre-wrap text-left px-1">
                  {viewingChar.persona || "（暂未填写人设）"}
                </div>
              </div>
            </div>
          </div>

          {/* 底部一排清爽圆形操作按钮（对齐图 2 底部） */}
          <div className="mt-4 flex items-center justify-center gap-3" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => openEditFor(viewingChar)}
              className="w-11 h-11 rounded-full bg-white border border-[#e5e5e5] shadow-sm flex items-center justify-center"
              style={{ color: ACCENT }}
              title="编辑角色"
            >
              <Edit3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                exportCharacterAsJson(viewingChar);
                onNotice("已导出 JSON 角色卡");
              }}
              className="w-11 h-11 rounded-full bg-white border border-[#e5e5e5] shadow-sm flex items-center justify-center"
              style={{ color: ACCENT }}
              title="导出 JSON"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                void exportCharacterAsPng(viewingChar);
                onNotice("已导出 PNG 角色卡");
              }}
              className="w-11 h-11 rounded-full bg-white border border-[#e5e5e5] shadow-sm flex items-center justify-center"
              style={{ color: ACCENT }}
              title="导出 PNG"
            >
              <ImageIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewingCharId(null)}
              className="w-11 h-11 rounded-full shadow-sm flex items-center justify-center text-white"
              style={{ background: ACCENT }}
              title="关闭"
            >
              <X className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteChar(viewingChar)}
              className="w-11 h-11 rounded-full bg-[#fdf0f0] border border-[#f5d5d5] shadow-sm flex items-center justify-center text-[#d14d4d]"
              title="删除角色"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ── 编辑角色弹窗（蓝灰简约，完整保留截图里的每一项，去掉行为库） ── */}
      {editingDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3" style={{ background: "rgba(237,237,237,0.95)" }}>
          <div className="w-full max-w-[420px] max-h-[90vh] rounded-2xl bg-white border border-[#e5e5e5] shadow-xl flex flex-col overflow-hidden">
            {/* 头部 */}
            <div className="px-5 py-3.5 flex items-center justify-between border-b border-[#f0f0f0] shrink-0">
              <h2 className="text-[17px] font-bold text-[#1a1a1a]">
                {isCreatingNew ? "新建角色" : "编辑角色"}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setEditingDraft(null);
                  setIsCreatingNew(false);
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center"
                style={{ background: ACCENT_SOFT, color: ACCENT }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 表单滚动区 */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {/* 1. 人设/描述 */}
              <SectionCard title="人设 / 描述">
                <div className="flex items-center justify-end gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => setPersonaFullscreen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] font-medium"
                    style={{ background: ACCENT_SOFT, color: ACCENT }}
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    展开编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => personaFileRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] font-medium"
                    style={{ background: ACCENT_SOFT, color: ACCENT }}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    导入 .txt
                  </button>
                  <input
                    ref={personaFileRef}
                    type="file"
                    accept=".txt,.md"
                    className="hidden"
                    onChange={e => void handleImportPersonaTxt(e)}
                  />
                </div>
                <textarea
                  rows={7}
                  value={editingDraft.persona}
                  onChange={e => setEditingDraft({ ...editingDraft, persona: e.target.value })}
                  placeholder="在这里写下角色的完整人设、背景、说话风格..."
                  className="w-full rounded-xl bg-white border border-[#e6e7ea] p-3 text-[13.5px] leading-relaxed text-[#1a1a1a] outline-none focus:border-[#576b95]"
                />
              </SectionCard>

              {/* 2. 备注（AI 永远不会读到） */}
              <SectionCard title="备注">
                <p className="text-[11.5px] text-[#888888] mb-2 leading-relaxed">
                  只给自己看的小抄：饭前说明、标签、想怎么开场……写什么都行，AI 永远不会读到这里。
                </p>
                <textarea
                  rows={3}
                  value={editingDraft.privateNote || ""}
                  onChange={e => setEditingDraft({ ...editingDraft, privateNote: e.target.value })}
                  placeholder="例：#慢热 先从偶遇开始聊"
                  className="w-full rounded-xl bg-white border border-[#e6e7ea] p-2.5 text-[13px] text-[#1a1a1a] outline-none focus:border-[#576b95]"
                />
              </SectionCard>

              {/* 3. 线上开场白 & 线下开场白 */}
              <OpeningSection
                title="线上开场白"
                hint="设好后，第一次打开和 TA 的私聊时会先发这段开场白。可写多套，每套内每行一条消息。可用 {{user}} / {{char}}。"
                items={editingDraft.onlineOpenings || []}
                onChange={next => setEditingDraft({ ...editingDraft, onlineOpenings: next })}
              />
              <OpeningSection
                title="线下开场白"
                hint="线下/剧情模式开新分页时使用，可用 {{user}} / {{char}} 代入名字。"
                items={editingDraft.offlineOpenings || []}
                onChange={next => setEditingDraft({ ...editingDraft, offlineOpenings: next })}
              />

              {/* 4. 头像 + 缩放偏移 */}
              <SectionCard title="头像">
                <div className="flex flex-col items-center gap-2">
                  <button
                    type="button"
                    onClick={() => avatarUploadRef.current?.click()}
                    className="w-24 h-24 rounded-full overflow-hidden bg-[#e7eaf0] border-2 border-white shadow flex items-center justify-center text-[28px] font-bold text-[#576b95]"
                  >
                    {editingDraft.avatar ? (
                      <img
                        src={editingDraft.avatar}
                        alt=""
                        className="w-full h-full object-cover"
                        style={avatarImgStyle(editingDraft)}
                      />
                    ) : (
                      (editingDraft.name || "?").slice(0, 1).toUpperCase()
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => avatarUploadRef.current?.click()}
                    className="text-[12px] font-medium"
                    style={{ color: ACCENT }}
                  >
                    点击更换头像
                  </button>
                  <input
                    ref={avatarUploadRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleAvatarUpload}
                  />
                </div>

                <div className="mt-3 space-y-2.5">
                  <div>
                    <div className="flex justify-between text-[12px] text-[#555] mb-1">
                      <span>头像缩放</span>
                      <span>{(editingDraft.avatarScale ?? 1).toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.8}
                      max={2}
                      step={0.05}
                      value={editingDraft.avatarScale ?? 1}
                      onChange={e => setEditingDraft({ ...editingDraft, avatarScale: parseFloat(e.target.value) })}
                      className="w-full accent-[#576b95]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[12px] text-[#555] mb-1">
                      <span>水平偏移</span>
                      <span>{editingDraft.avatarOffsetX ?? 0}%</span>
                    </div>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      step={1}
                      value={editingDraft.avatarOffsetX ?? 0}
                      onChange={e => setEditingDraft({ ...editingDraft, avatarOffsetX: parseInt(e.target.value, 10) })}
                      className="w-full accent-[#576b95]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[12px] text-[#555] mb-1">
                      <span>垂直偏移</span>
                      <span>{editingDraft.avatarOffsetY ?? 0}%</span>
                    </div>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      step={1}
                      value={editingDraft.avatarOffsetY ?? 0}
                      onChange={e => setEditingDraft({ ...editingDraft, avatarOffsetY: parseInt(e.target.value, 10) })}
                      className="w-full accent-[#576b95]"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setEditingDraft({ ...editingDraft, avatarScale: 1, avatarOffsetX: 0, avatarOffsetY: 0 })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px]"
                      style={{ background: ACCENT_SOFT, color: ACCENT }}
                    >
                      <RotateCcw className="w-3 h-3" />
                      重置
                    </button>
                  </div>
                </div>
              </SectionCard>

              {/* 5. 角色类型：主角 vs NPC/配角（含绑定主角，对齐图 11） */}
              <SectionCard title="角色类型">
                <div className="flex items-center gap-5 py-1">
                  <label className="inline-flex items-center gap-2 text-[13.5px] cursor-pointer">
                    <input
                      type="radio"
                      name="char-tier"
                      checked={editingDraft.tier !== "npc"}
                      onChange={() => setEditingDraft({ ...editingDraft, tier: "main", boundCharacterId: undefined })}
                      className="accent-[#576b95]"
                    />
                    <span>主角 / 核心角色</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-[13.5px] cursor-pointer">
                    <input
                      type="radio"
                      name="char-tier"
                      checked={editingDraft.tier === "npc"}
                      onChange={() => setEditingDraft({ ...editingDraft, tier: "npc", boundCharacterId: editingDraft.boundCharacterId || mainCharacters[0]?.id })}
                      className="accent-[#576b95]"
                    />
                    <span>NPC / 配角</span>
                  </label>
                </div>

                {editingDraft.tier === "npc" && (
                  <div className="mt-2.5 pt-2.5 border-t border-black/5 space-y-1.5">
                    <div className="text-[12px] font-medium" style={{ color: ACCENT }}>
                      绑定主角（仅在该主角故事中出现）
                    </div>
                    <select
                      value={editingDraft.boundCharacterId || ""}
                      onChange={e => setEditingDraft({ ...editingDraft, boundCharacterId: e.target.value || undefined })}
                      className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13px]"
                    >
                      <option value="">请选择所属主角...</option>
                      {mainCharacters.filter(c => c.id !== editingDraft.id).map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <p className="text-[11px] text-[#888888]">
                      选了 NPC / 配角后，分组、国籍/地区、世界书会自动跟随所绑定的主角。
                    </p>
                  </div>
                )}
              </SectionCard>

              {/* 6. 基本资料 */}
              <SectionCard title="基本资料">
                <div className="space-y-3">
                  <FieldBox label="名字">
                    <input
                      type="text"
                      value={editingDraft.name}
                      onChange={e => setEditingDraft({ ...editingDraft, name: e.target.value })}
                      placeholder="例如：Ghost"
                      className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13.5px]"
                    />
                  </FieldBox>
                  <FieldBox label="别名 / 替称" hint="用逗号分隔多个别名，用于转发记录时识别角色">
                    <input
                      type="text"
                      value={editingDraft.aliases || ""}
                      onChange={e => setEditingDraft({ ...editingDraft, aliases: e.target.value })}
                      placeholder="例如：Simon, Riley"
                      className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13.5px]"
                    />
                  </FieldBox>
                  <FieldBox label="网名" hint="商店、电台、论坛等公开场合显示网名；聊天和记忆仍认本名">
                    <input
                      type="text"
                      value={editingDraft.nickname || ""}
                      onChange={e => setEditingDraft({ ...editingDraft, nickname: e.target.value })}
                      placeholder="例如：nowt_special"
                      className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13.5px]"
                    />
                  </FieldBox>
                  <FieldBox label="身份 / 职位">
                    <input
                      type="text"
                      value={editingDraft.roleTitle || ""}
                      onChange={e => setEditingDraft({ ...editingDraft, roleTitle: e.target.value })}
                      placeholder="例如：TF 141 Lieutenant"
                      className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13.5px]"
                    />
                  </FieldBox>
                  <div className="grid grid-cols-2 gap-2.5">
                    <FieldBox label="性别">
                      <select
                        value={editingDraft.gender || ""}
                        onChange={e => setEditingDraft({ ...editingDraft, gender: e.target.value })}
                        className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13px]"
                      >
                        <option value="">不设定</option>
                        <option value="男">男</option>
                        <option value="女">女</option>
                        <option value="其他">其他</option>
                      </select>
                    </FieldBox>
                    {editingDraft.tier !== "npc" && (
                      <FieldBox label="分组">
                        <select
                          value={editingGroupId}
                          onChange={e => setEditingGroupId(e.target.value)}
                          className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13px]"
                        >
                          {worldGroups.map(g => (
                            <option key={g.id} value={g.id}>{g.name}</option>
                          ))}
                        </select>
                      </FieldBox>
                    )}
                  </div>

                  <FieldBox label="生日">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editingDraft.birthday || ""}
                        onChange={e => setEditingDraft({ ...editingDraft, birthday: e.target.value })}
                        placeholder="如 1992-5-17"
                        className="flex-1 rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13px]"
                      />
                      {(["solar", "lunar"] as const).map(cal => (
                        <button
                          key={cal}
                          type="button"
                          onClick={() => setEditingDraft({ ...editingDraft, birthdayCalendar: cal })}
                          className="px-2.5 py-2 rounded-xl text-[12px] font-medium shrink-0"
                          style={{
                            background: editingDraft.birthdayCalendar === cal ? ACCENT : ACCENT_SOFT,
                            color: editingDraft.birthdayCalendar === cal ? "#ffffff" : ACCENT,
                          }}
                        >
                          {cal === "solar" ? "公历" : "农历"}
                        </button>
                      ))}
                    </div>
                  </FieldBox>

                  {editingDraft.tier !== "npc" && (
                    <FieldBox label="国籍 / 地区" hint="填写后 AI 会在当地节日感受到家乡氛围；留空默认中国节日">
                      <input
                        type="text"
                        value={editingDraft.region || ""}
                        onChange={e => setEditingDraft({ ...editingDraft, region: e.target.value })}
                        placeholder="例如：英国"
                        className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13px]"
                      />
                    </FieldBox>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    <FieldBox label="预设语言">
                      <select
                        value={editingDraft.defaultLanguage || "中文"}
                        onChange={e => setEditingDraft({ ...editingDraft, defaultLanguage: e.target.value })}
                        className="w-full rounded-xl bg-white border border-[#e6e7ea] px-2.5 py-2 text-[12.5px]"
                      >
                        {LANGUAGES.map(lang => <option key={lang} value={lang}>{lang}</option>)}
                      </select>
                    </FieldBox>
                    <FieldBox label="夹杂第二语言">
                      <select
                        value={editingDraft.secondaryLanguage || "不夹杂"}
                        onChange={e => setEditingDraft({ ...editingDraft, secondaryLanguage: e.target.value })}
                        className="w-full rounded-xl bg-white border border-[#e6e7ea] px-2.5 py-2 text-[12.5px]"
                      >
                        <option value="不夹杂">不夹杂</option>
                        {LANGUAGES.map(lang => <option key={lang} value={lang}>{lang}</option>)}
                      </select>
                    </FieldBox>
                  </div>

                  <div>
                    <div className="flex justify-between text-[12.5px] font-medium text-[#555] mb-1">
                      <span>朋友圈发文几率</span>
                      <span>{editingDraft.momentsChance ?? 20}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={editingDraft.momentsChance ?? 20}
                      onChange={e => setEditingDraft({ ...editingDraft, momentsChance: parseInt(e.target.value, 10) })}
                      className="w-full accent-[#576b95]"
                    />
                    <p className="text-[11px] text-[#999]">0=完全不发，40=正常社交，80=活跃社交咖</p>
                  </div>

                  <FieldBox label="朋友圈专属写法" hint="只管这个角色发朋友圈和评论的语气文风，私聊不受影响">
                    <textarea
                      rows={2}
                      value={editingDraft.momentsStyle || ""}
                      onChange={e => setEditingDraft({ ...editingDraft, momentsStyle: e.target.value })}
                      placeholder="可选，留空按人设自然发"
                      className="w-full rounded-xl bg-white border border-[#e6e7ea] p-2.5 text-[12.5px]"
                    />
                  </FieldBox>
                </div>
              </SectionCard>

              {/* 7. 过往 */}
              <SectionCard title="过往">
                <p className="text-[11.5px] text-[#888888] mb-2 leading-relaxed">
                  写下 TA 以前真实经历过的事：童年、上学、工作、身边人的故事。聊起过去时 TA 会照这些讲，不再随口乱编。
                </p>
                <div className="space-y-2 mb-2.5">
                  {(editingDraft.pastEvents || []).map(ev => (
                    <div key={ev.id} className="rounded-xl bg-white border border-[#e6e7ea] p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#1a1a1a]">{ev.title}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingDraft({
                              ...editingDraft,
                              pastEvents: (editingDraft.pastEvents || []).filter(item => item.id !== ev.id),
                            })
                          }
                          className="text-neutral-400 hover:text-red-500 p-0.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-[12px] text-[#555] mt-1 whitespace-pre-wrap">{ev.content}</p>
                    </div>
                  ))}
                </div>
                {addingPast ? (
                  <div className="rounded-xl bg-white border border-[#576b95]/40 p-2.5 space-y-2">
                    <input
                      type="text"
                      value={pastTitle}
                      onChange={e => setPastTitle(e.target.value)}
                      placeholder="事件标题（如：曼彻斯特的冬天）"
                      className="w-full rounded-lg bg-[#f7f7f7] px-2.5 py-1.5 text-[12.5px]"
                    />
                    <textarea
                      rows={3}
                      value={pastContent}
                      onChange={e => setPastContent(e.target.value)}
                      placeholder="写下这段过往的经过..."
                      className="w-full rounded-lg bg-[#f7f7f7] p-2.5 text-[12.5px]"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => { setAddingPast(false); setPastTitle(""); setPastContent(""); }}
                        className="px-3 py-1 rounded-lg text-[12px] bg-neutral-100 text-neutral-600"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!pastTitle.trim() && !pastContent.trim()) return;
                          const item: CharacterPastEvent = {
                            id: `past_${Date.now()}`,
                            title: pastTitle.trim() || "未命名过往",
                            content: pastContent.trim(),
                            createdAt: new Date().toISOString(),
                          };
                          setEditingDraft({
                            ...editingDraft,
                            pastEvents: [...(editingDraft.pastEvents || []), item],
                          });
                          setAddingPast(false);
                          setPastTitle("");
                          setPastContent("");
                        }}
                        className="px-3 py-1 rounded-lg text-[12px] text-white"
                        style={{ background: ACCENT }}
                      >
                        添加
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingPast(true)}
                    className="px-3 py-1.5 rounded-xl text-[12.5px] font-medium"
                    style={{ background: ACCENT_SOFT, color: ACCENT }}
                  >
                    + 自己写一段过往
                  </button>
                )}
              </SectionCard>

              {/* 8. 语音（供应商 + 专属 TTS 音色 ID） */}
              <SectionCard title="语音">
                <div className="text-[12px] text-[#666] mb-1.5">语音供应商</div>
                <div className="grid grid-cols-2 gap-2 mb-3">
                  {VOICE_PROVIDERS.map(provider => {
                    const active = (editingDraft.voiceProvider || "ElevenLabs") === provider;
                    return (
                      <button
                        key={provider}
                        type="button"
                        onClick={() => setEditingDraft({ ...editingDraft, voiceProvider: provider })}
                        className="py-1.5 rounded-xl text-[12.5px] font-medium transition"
                        style={{
                          background: active ? ACCENT : ACCENT_SOFT,
                          color: active ? "#ffffff" : ACCENT,
                        }}
                      >
                        {provider}
                      </button>
                    );
                  })}
                </div>
                <FieldBox label="TTS 音色 ID（角色专属）" hint="填入 ElevenLabs / MiniMax 的 voice_id；留空则用全局语音设置里的默认音色">
                  <input
                    type="text"
                    value={editingDraft.voiceId || ""}
                    onChange={e => setEditingDraft({ ...editingDraft, voiceId: e.target.value })}
                    placeholder="输入 voice_id..."
                    className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[13px] font-mono"
                  />
                </FieldBox>
              </SectionCard>

              {/* 9. 世界书（仅主角显示） */}
              {editingDraft.tier !== "npc" && (
                <SectionCard title="世界书">
                  <input
                    type="text"
                    value={wbSearch}
                    onChange={e => setWbSearch(e.target.value)}
                    placeholder="搜索世界书..."
                    className="w-full rounded-xl bg-white border border-[#e6e7ea] px-3 py-2 text-[12.5px] mb-2.5"
                  />
                  {filteredWorldBooks.length === 0 ? (
                    <div className="text-[12px] text-[#999] text-center py-3">
                      暂无世界书，可在桌面「世界书」App 中创建
                    </div>
                  ) : (
                    <div className="max-h-44 overflow-y-auto space-y-1.5">
                      {filteredWorldBooks.map(wb => {
                        const checked = (editingDraft.worldBookIds || []).includes(wb.id);
                        return (
                          <label
                            key={wb.id}
                            className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white border border-[#e6e7ea] cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const cur = editingDraft.worldBookIds || [];
                                const next = checked ? cur.filter(id => id !== wb.id) : [...cur, wb.id];
                                setEditingDraft({ ...editingDraft, worldBookIds: next });
                              }}
                              className="accent-[#576b95]"
                            />
                            <span className="text-[13px] text-[#1a1a1a] flex-1 truncate">{wb.name}</span>
                            <span className="text-[11px] text-[#999]">{wb.entries?.length || 0} 条</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </SectionCard>
              )}
            </div>

            {/* 底部固定保存栏 */}
            <div className="px-4 py-3 bg-white border-t border-[#f0f0f0] shrink-0">
              <button
                type="button"
                onClick={handleSaveDraft}
                className="w-full py-2.5 rounded-xl text-[15px] font-semibold text-white active:opacity-90"
                style={{ background: ACCENT }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 全屏人设编辑器 */}
      {personaFullscreen && editingDraft && (
        <div className="fixed inset-0 z-[60] bg-white flex flex-col">
          <div className="px-4 py-3 border-b border-[#eee] flex items-center justify-between">
            <span className="text-[15px] font-semibold" style={{ color: ACCENT }}>全屏编辑人设</span>
            <button
              type="button"
              onClick={() => setPersonaFullscreen(false)}
              className="px-3.5 py-1.5 rounded-lg text-[13px] font-semibold text-white"
              style={{ background: ACCENT }}
            >
              完成
            </button>
          </div>
          <textarea
            value={editingDraft.persona}
            onChange={e => setEditingDraft({ ...editingDraft, persona: e.target.value })}
            className="flex-1 p-4 text-[14px] leading-relaxed text-[#1a1a1a] outline-none resize-none"
          />
        </div>
      )}

      {/* 分组管理与新增弹窗 */}
      {newGroupModal && (
        <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4" onClick={() => setNewGroupModal(false)}>
          <div className="w-full max-w-xs rounded-2xl bg-white p-4 space-y-3 shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="text-[15px] font-semibold text-[#1a1a1a]">分组管理</div>
            <input
              type="text"
              autoFocus
              value={newGroupName}
              onChange={e => setNewGroupName(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") handleCreateGroup(); }}
              placeholder={groupPlaceholder}
              className="w-full rounded-xl bg-[#f5f6f8] px-3 py-2 text-[13.5px] outline-none"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setNewGroupModal(false)}
                className="flex-1 py-2 rounded-xl text-[13px] bg-[#eef1f7] text-[#576b95]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleCreateGroup}
                className="flex-1 py-2 rounded-xl text-[13px] text-white font-semibold"
                style={{ background: ACCENT }}
              >
                创建
              </button>
            </div>
            {worldGroups.filter(g => g.id !== DEFAULT_CHARACTER_WORLD_ID).length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-1.5">
                <div className="text-[11.5px] text-slate-400">已有自定义分组（也可在顶栏长按删除）</div>
                <div className="max-h-32 overflow-y-auto space-y-1">
                  {worldGroups
                    .filter(g => g.id !== DEFAULT_CHARACTER_WORLD_ID)
                    .map(g => (
                      <div key={g.id} className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 text-[12.5px]">
                        <span className="truncate text-slate-700">{g.name}</span>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteGroup(g)}
                          className="text-slate-400 hover:text-rose-500 p-0.5"
                          title="删除分组"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 随机生成角色弹窗 */}
      {showRandomGenModal && (
        <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4" onClick={() => !randomGenBusy && setShowRandomGenModal(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-4 space-y-3 shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div className="text-[15px] font-semibold text-[#1a1a1a] flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" style={{ color: ACCENT }} /> 随机生成角色
              </div>
              <button type="button" disabled={randomGenBusy} onClick={() => setShowRandomGenModal(false)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-slate-400">可填一句想要的性格/职业方向，留空则由 AI 纯随机生成：</p>
            <textarea
              rows={3}
              value={randomGenHint}
              onChange={e => setRandomGenHint(e.target.value)}
              disabled={randomGenBusy}
              placeholder="例如：嘴硬心软的深夜电台主播，养了一只挑食的黑猫..."
              className="w-full rounded-xl bg-[#f5f6f8] px-3 py-2 text-[13px] outline-none resize-none"
            />
            {randomGenError && <div className="text-[12px] text-rose-500">{randomGenError}</div>}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={randomGenBusy}
                onClick={() => setShowRandomGenModal(false)}
                className="flex-1 py-2 rounded-xl text-[13px] bg-[#eef1f7] text-[#576b95]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={randomGenBusy}
                onClick={() => void handleRunRandomCharGen()}
                className="flex-1 py-2 rounded-xl text-[13px] text-white font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                style={{ background: ACCENT }}
              >
                {randomGenBusy ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> 生成中...</> : "开始生成"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 档案墙双向关系图 */}
      {showRosterWall && (
        <RosterWallView
          characters={characters}
          worldGroups={worldGroups}
          onClose={() => setShowRosterWall(false)}
        />
      )}

      {/* 删除分组确认 */}
      {confirmDeleteGroup && (
        <ConfirmDialog
          title="删除分组"
          message={`确定删除分组「${confirmDeleteGroup.name}」吗？该分组内的角色不会被删除，会自动移回默认分组。`}
          confirmLabel="确认删除"
          variant="danger"
          onConfirm={handleConfirmDeleteGroup}
          onCancel={() => setConfirmDeleteGroup(null)}
        />
      )}

      {confirmDeleteChar && (
        <ConfirmDialog
          title="删除角色档案"
          message={`确定删除「${confirmDeleteChar.name}」吗？删除后无法恢复。`}
          confirmLabel="删除"
          variant="danger"
          onCancel={() => setConfirmDeleteChar(null)}
          onConfirm={() => handleDeleteChar(confirmDeleteChar)}
        />
      )}
      </div>
    </PageShell>
  );
}

function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-[13.5px] font-semibold px-0.5" style={{ color: ACCENT }}>
        {title}
      </div>
      <div className="rounded-2xl bg-[#f6f7f9] p-3.5">{children}</div>
    </div>
  );
}

function FieldBox({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-[12.5px] font-medium text-[#555]">{label}</div>
      {children}
      {hint && <p className="text-[11px] text-[#999] leading-relaxed">{hint}</p>}
    </div>
  );
}

function OpeningSection({
  title,
  hint,
  items,
  onChange,
}: {
  title: string;
  hint: string;
  items: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <SectionCard title={title}>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[12.5px] font-medium text-[#555]">开场白列表（{items.length} 套）</span>
        <button
          type="button"
          onClick={() => onChange([...items, ""])}
          className="px-2.5 py-1 rounded-lg text-[12px] font-medium"
          style={{ background: ACCENT_SOFT, color: ACCENT }}
        >
          + 新增
        </button>
      </div>
      <p className="text-[11.5px] text-[#888] mb-2 leading-relaxed">{hint}</p>
      <div className="space-y-2">
        {items.map((text, idx) => (
          <div key={idx} className="relative">
            <textarea
              rows={2}
              value={text}
              onChange={e => onChange(items.map((v, i) => (i === idx ? e.target.value : v)))}
              placeholder={`第 ${idx + 1} 套开场白...`}
              className="w-full rounded-xl bg-white border border-[#e6e7ea] p-2.5 pr-8 text-[12.5px]"
            />
            <button
              type="button"
              onClick={() => onChange(items.filter((_, i) => i !== idx))}
              className="absolute right-2 top-2 text-neutral-400 hover:text-red-500 p-0.5"
              aria-label="删除开场白"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}
