import Dexie, { type Table } from "dexie";

export type Mode = "meet" | "world";
export type Setup = {
  title: string;
  actor: string;
  name: string;
  me: string;
  background: string;
  persona: string;
  mine: string;
};
export type Turn = {
  role: "user" | "assistant";
  versions: string[];
  pick: number;
  remembered?: boolean;
  at: number;
  setup: Setup;
  memory: string;
};
export type Story = Setup & {
  id: string;
  mode: Mode;
  session?: string;
  rev: number;
  updated: number;
  turns: Turn[];
  memory: string;
  ended?: boolean;
  parent?: string;
};
export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join("-");
class Archive extends Dexie {
  stories!: Table<Story, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ stories: "id,updated" });
  }
}
export const archives = { meet: new Archive("SafehouseMeet"), world: new Archive("SafehouseOtherWorld") };
export function setup({ title, actor, name, me, background, persona, mine }: Setup): Setup {
  return { title, actor, name, me, background, persona, mine };
}
export function create(mode: Mode, cfg: Setup, session?: string, id = uid()): Story {
  if (mode === "meet" && !session) throw Error("未关联私聊");
  return {
    ...setup(cfg),
    mode,
    id,
    session: mode === "meet" ? session : undefined,
    rev: 0,
    updated: Date.now(),
    turns: [],
    memory: "",
  };
}
export function text(t: Turn) {
  return t.versions[t.pick];
}
export function append(s: Story, role: Turn["role"], value: string): Story {
  if (!value.trim() || s.ended) throw Error("不能写入空白内容或已结束的见面");
  return {
    ...s,
    turns: [
      ...s.turns,
      { role, at: Date.now(), versions: [value.trim()], pick: 0, setup: setup(s), memory: s.memory },
    ],
  };
}
export function choose(s: Story, index: number, pick: number, extra?: string): Story {
  const old = s.turns[index];
  if (!old || s.ended) throw Error("无法修改");
  const versions = extra?.trim() ? [...old.versions, extra.trim()] : old.versions;
  if (!versions[pick]) throw Error("无此版本");
  return { ...s, turns: s.turns.map((t, i) => (i === index ? { ...old, versions, pick } : t)) };
}
export function fork(s: Story, index: number): Story {
  if (s.mode !== "world" || !s.turns[index]) throw Error("请选择异世界中的分支点");
  const last = s.turns[index],
    atEnd = index === s.turns.length - 1;
  const cfg = atEnd ? setup(s) : last.setup;
  return {
    ...create("world", { ...cfg, title: cfg.title + " · 分支" }),
    parent: s.id,
    turns: structuredClone(s.turns.slice(0, index + 1)),
    memory: atEnd ? s.memory : last.memory,
  };
}
export async function save(s: Story) {
  const db = archives[s.mode];
  return db.transaction("rw", db.stories, async () => {
    const latest = await db.stories.get(s.id);
    if ((latest?.rev ?? 0) !== s.rev || latest?.ended) throw Error("记录已更新，请刷新后重试");
    const next = { ...s, updated: Date.now(), rev: s.rev + 1 };
    await db.stories.put(next);
    return next;
  });
}
export function transcript(s: Story) {
  return s.turns.map((t) => (t.role === "user" ? s.me : s.name) + "：" + text(t));
}
export function context(s: Story) {
  const rows = transcript(s);
  return {
    设定: setup(s),
    重要记忆: s.memory,
    固定片段: s.turns.flatMap((turn, i) => (turn.remembered ? [rows[i].slice(0, 500)] : [])).slice(-16),
    关联回忆: recall(rows),
    前情: rows
      .slice(0, -20)
      .map((x, i) => [i, x.slice(0, 100)])
      .slice(-40),
    最近: rows.slice(-20).map((x) => x.slice(0, 3500)),
  };
}

// Recall older moments by overlapping terms without a second model or a shared vector store.
function recall(rows: string[]) {
  const query = rows.at(-1)?.split("：").slice(1).join("：").slice(-300).toLowerCase() || "";
  const words = new Set(Array.from(query.matchAll(/(?=([\p{L}\p{N}]{2}))/gu), (m) => m[1]));
  if (!words.size) return [];
  return rows
    .slice(0, -60)
    .map((line) => {
      const body = line.toLowerCase();
      let score = 0;
      for (const word of words) if (body.includes(word)) score++;
      return { score, line };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.line.slice(0, 300));
}
