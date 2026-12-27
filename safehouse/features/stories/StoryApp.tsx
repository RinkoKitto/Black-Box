import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  RotateCw,
  Settings2,
  Plus,
  GitBranch,
  RefreshCw,
  Send,
  Feather,
} from "lucide-react";
import { getRegisteredApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatSessions, pushChatMessage } from "@/lib/chat-storage";
import { flushPendingWrites } from "@/lib/pending-writes";
import {
  archives,
  append,
  choose,
  create,
  fork,
  save,
  setup,
  text,
  transcript,
  type Mode,
  type Story,
  type Setup,
} from "./store";
import { generate, finish, profile, acceptInvite } from "./link";
import "./story.css";

export function Meet(props: SafehouseAppHostProps) {
  return <Studio mode="meet" {...props} />;
}
export function Worlds(props: SafehouseAppHostProps) {
  return <Studio mode="world" {...props} />;
}
const blank: Setup = { actor: "", name: "", me: "我", persona: "", mine: "", title: "", background: "" };
type Draft = Setup & { memory: string; session?: string };
function Studio({ mode, onClose, navigationParams }: SafehouseAppHostProps & { mode: Mode }) {
  const importText = getRegisteredApp("feature:reader")?.importText;
  const world = mode === "world",
    db = archives[mode].stories;
  const [list, setList] = useState<Story[]>([]),
    [story, setStory] = useState<Story>(),
    [form, setForm] = useState<Draft>();
  const [draft, setDraft] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [hint, setHint] = useState(""),
    [edit, setEdit] = useState<number>(),
    [revision, setRevision] = useState("");
  const [count, setCount] = useState(36);
  const request = useRef<AbortController | null>(null),
    bottom = useRef<HTMLDivElement>(null);
  const people = loadCharacters(),
    sessions = world
      ? []
      : loadChatSessions().filter((s) => !s.isGroup && !s.isBlacklisted && !s.isSpectator);
  const locked = useRef(false);
  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败，请重试");
    } finally {
      locked.current = false;
      setBusy(false);
      request.current = null;
    }
  }
  function show(next?: Story) {
    setStory(next);
    setForm(undefined);
    setEdit(undefined);
    setDraft("");
    setHint("");
    setCount(36);
    setError("");
  }
  async function load(id?: string) {
    if (id) {
      const row = await db.get(id);
      if (!row) throw Error("没有找到这段记录");
      show(row);
    } else {
      setList(await db.orderBy("updated").reverse().toArray());
      show();
    }
  }
  function start(id?: string) {
    const room = sessions.find((x) => x.id === id);
    if (!world && id && !room) throw Error("私聊不可用");
    const actor = world ? id : room?.contactId;
    const cfg = actor ? profile(actor) : blank;
    setForm({ ...cfg, title: world ? "" : cfg.title, session: room?.id, memory: "" });
  }
  useEffect(() => {
    void run(async () => {
      if (
        !world &&
        typeof navigationParams?.accept === "string" &&
        typeof navigationParams.session === "string"
      ) {
        await load(await acceptInvite(navigationParams.session, navigationParams.accept));
      } else if (!world && typeof navigationParams?.invite === "string") start(navigationParams.invite);
      else await load(typeof navigationParams?.story === "string" ? navigationParams.story : undefined);
    });
    return () => request.current?.abort();
  }, [
    navigationParams?.story,
    navigationParams?.invite,
    navigationParams?.accept,
    navigationParams?.session,
  ]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [story?.id, story?.turns.length, form]);
  async function commit(inviteOnly = false) {
    if (!form || !form.actor || !form.title.trim() || !form.name.trim() || !form.me.trim())
      throw Error("请先选择角色，填写标题与双方名字");
    if (story) {
      show(await save({ ...story, ...setup(form), memory: form.memory }));
      return;
    }
    if (world) {
      show(await save({ ...create(mode, form), memory: form.memory }));
      return;
    }
    const room = sessions.find((r) => r.id === form.session && r.contactId === form.actor);
    if (!room) throw Error("请先建立单人聊天");
    const invitation = pushChatMessage({
      sessionId: room.id,
      role: "user",
      mediaType: "meeting_invite",
      content: [form.title, form.background].filter(Boolean).join(" · "),
      mediaData: {
        meetingInviteCharacterId: form.actor,
        meetingInviteStatus: "pending",
        meetingInviteCharacterName: form.name,
      },
    });
    await flushPendingWrites();
    if (inviteOnly) {
      window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: room.id } }));
      onClose();
      return;
    }
    const id = "meet-" + invitation.id;
    const record = await save(create(mode, form, room.id, id));
    const { updateMessageMediaData } = await import("@/lib/chat-storage");
    updateMessageMediaData(invitation.id, {
      ...invitation.mediaData,
      meetingInviteStatus: "accepted",
      meetingInviteResolvedAt: new Date().toISOString(),
      meetingInviteStorySessionId: id,
    });
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: room.id } }));
    show(record);
  }
  async function respond(s: Story, kind: "send" | "retry" | "continue") {
    let current = s;
    if (kind === "send" && draft.trim()) {
      current = await save(append(s, "user", draft));
      setStory(current);
      setDraft("");
    }
    const last = current.turns.at(-1);
    const reroll = kind === "retry" && last?.role === "assistant";
    const ctrl = new AbortController();
    request.current = ctrl;
    const value = await generate(
      reroll ? { ...current, turns: current.turns.slice(0, -1) } : current,
      hint,
      ctrl.signal,
    );
    const next = reroll
      ? choose(current, current.turns.length - 1, last.versions.length, value)
      : append(current, "assistant", value);
    setStory(await save(next));
    setHint("");
  }
  function field(key: keyof Setup | "memory", label: string, multi = false) {
    if (!form) return null;
    const attrs = {
      value: form[key],
      placeholder: label,
      onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
    };
    return (
      <label>
        {label}
        {multi ? <textarea {...attrs} rows={3} /> : <input {...attrs} />}
      </label>
    );
  }
  const title = world ? "异世界" : "线下";
  const latest = story?.turns.at(-1);
  return (
    <main className="story-studio" data-kind={mode}>
      <header>
        <button
          aria-label="返回"
          disabled={busy}
          onClick={() => {
            if (form && story) setForm(undefined);
            else if (story || form) void run(() => load());
            else onClose();
          }}
        >
          <ArrowLeft size={19} />
        </button>
        <b>{form ? (story ? "篇章设置" : world ? "新世界" : "见面邀请函") : story?.title || title}</b>
        {!form && (
          <button disabled={busy} aria-label="刷新" onClick={() => void run(() => load(story?.id))}>
            <RefreshCw size={17} />
          </button>
        )}
        {story && !story.ended && !form && (
          <button
            aria-label="篇章设置"
            disabled={busy}
            onClick={() => setForm({ ...setup(story), memory: story.memory })}
          >
            <Settings2 size={19} />
          </button>
        )}
        <button
          onClick={() => {
            request.current?.abort();
            onClose();
          }}
        >
          关闭
        </button>
      </header>
      {error && <div role="alert">{error}</div>}
      {!story && !form && (
        <section>
          <article className="story-lead">
            <Feather size={28} />
            <h2>{world ? "另一个世界" : "见面吧"}</h2>
            <p>{world ? "每条分支独立存档，不写入黑匣子。" : "和线上聊天一起延续的故事。"}</p>
            <button className="primary" disabled={busy} onClick={() => start()}>
              <Plus size={16} />
              {world ? "新建世界" : "发邀请函"}
            </button>
          </article>
          {list.map((item) => (
            <button
              className="story-row"
              key={item.id}
              disabled={busy}
              onClick={() => void run(() => load(item.id))}
            >
              <div>
                <b>{item.title}</b>
                <p>
                  {item.name} · {item.turns.length} 条 · {new Date(item.updated).toLocaleDateString()}
                </p>
              </div>
              {item.ended ? "回看" : item.parent ? "分支" : "继续"}
            </button>
          ))}
        </section>
      )}
      {form && (
        <section>
          <fieldset disabled={busy}>
            {!story && (
              <label>
                {world ? "角色模板（复制后可改）" : "邀请对象"}
                <select
                  value={world ? form.actor : form.session || ""}
                  onChange={(e) => start(e.target.value)}
                >
                  <option value="">请选择</option>
                  {world
                    ? people.map((x) => (
                        <option value={x.id} key={x.id}>
                          {x.name}
                        </option>
                      ))
                    : sessions.map((x) => (
                        <option value={x.id} key={x.id}>
                          {x.alias || people.find((p) => p.id === x.contactId)?.name || "私聊"}
                        </option>
                      ))}
                </select>
              </label>
            )}
            {world && story && (
              <details className="mb-4">
                <summary>本地记忆 · 已固定 {story.turns.filter((x) => x.remembered).length} 条</summary>
                <p>生成时带入最近 16 条固定片段，并按本轮关键词回看早期剧情。可在正文下取消固定。</p>
                {story.turns.map((turn, i) =>
                  turn.remembered ? <blockquote key={i}>{text(turn)}</blockquote> : null,
                )}
              </details>
            )}
            {field("title", world ? "故事标题" : "见面主题")}
            {field("background", world ? "世界背景" : "时间、地点与场景", true)}
            {world && (
              <>
                {field("me", "我的名字")}
                {field("mine", "我的人设", true)}
                {field("name", "对方的名字")}
                {field("persona", "对方的人设", true)}
              </>
            )}
            {(world || story) &&
              field("memory", world ? "本地记忆 · 这条分支的长期设定" : "本次见面的重点", true)}
            <p>
              {world
                ? "完整对话保存在本机。生成时会向所选角色的模型发送本篇设定、记忆和近期剧情。"
                : "见面时读取最近私聊，结束时回传摘录和全文入口。"}
            </p>
            {!world && !story && (
              <button type="button" onClick={() => void run(() => commit(true))}>
                只发邀请，稍后从聊天进入
              </button>
            )}
            <button className="primary" onClick={() => void run(() => commit())}>
              {story ? "保存" : world ? "进入异世界" : "发送邀请并进入线下"}
            </button>
          </fieldset>
        </section>
      )}
      {story && !form && (
        <>
          <section className="story-body">
            <p className="story-caption">
              {story.me}　×　{story.name}　·　{story.turns.length} 条
            </p>
            {story.background && <blockquote>{story.background}</blockquote>}
            {story.turns.length > count && (
              <button onClick={() => setCount(count + 36)}>阅读更早的记录</button>
            )}
            {story.turns.slice(-count).map((turn, j) => {
              const i = Math.max(0, story.turns.length - count) + j;
              return (
                <article key={i}>
                  <b>{turn.role === "user" ? story.me : story.name}</b>
                  {edit === i ? (
                    <>
                      <textarea value={revision} rows={6} onChange={(e) => setRevision(e.target.value)} />
                      <button onClick={() => setEdit(undefined)}>取消</button>
                      <button
                        disabled={busy || !revision.trim()}
                        onClick={() =>
                          void run(async () => {
                            setStory(await save(choose(story, i, turn.versions.length, revision)));
                            setEdit(undefined);
                          })
                        }
                      >
                        保存为新版
                      </button>
                    </>
                  ) : (
                    <p>{text(turn)}</p>
                  )}
                  <div className="story-tools">
                    {turn.versions.length > 1 && (
                      <>
                        <button
                          disabled={busy || story.ended || !turn.pick}
                          onClick={() =>
                            void run(async () => setStory(await save(choose(story, i, turn.pick - 1))))
                          }
                        >
                          ‹
                        </button>
                        {turn.pick + 1} / {turn.versions.length}
                        <button
                          disabled={busy || story.ended || turn.pick + 1 === turn.versions.length}
                          onClick={() =>
                            void run(async () => setStory(await save(choose(story, i, turn.pick + 1))))
                          }
                        >
                          ›
                        </button>
                      </>
                    )}
                    {!story.ended && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          setEdit(i);
                          setRevision(text(turn));
                        }}
                      >
                        编辑
                      </button>
                    )}
                    {world && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void run(async () =>
                            setStory(
                              await save({
                                ...story,
                                turns: story.turns.map((v, k) =>
                                  k === i ? { ...v, remembered: !v.remembered } : v,
                                ),
                              }),
                            ),
                          )
                        }
                      >
                        {turn.remembered ? "取消固定" : "记住"}
                      </button>
                    )}
                    {world && (
                      <button
                        disabled={busy}
                        onClick={() => void run(async () => show(await save(fork(story, i))))}
                      >
                        <GitBranch size={14} />
                        分支
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
            <div ref={bottom} />
          </section>
          <footer>
            <div className="story-tools">
              {world ? (
                importText && (
                  <button
                    disabled={!latest || busy}
                    onClick={() =>
                      void run(async () => {
                        if (!confirm("仅导出当前分支选中的正文版本到一起看，不带私密设定与记忆。继续吗？"))
                          return;
                        await importText(story.title, transcript(story));
                        setError("已导出到一起看，打开书架选择角色即可共读。");
                      })
                    }
                  >
                    <BookOpen size={14} />
                    导出到一起看
                  </button>
                )
              ) : story.ended ? (
                <span>已结束 · 聊天记录已同步</span>
              ) : (
                <button
                  disabled={busy || !latest}
                  onClick={() =>
                    void run(async () => {
                      if (confirm("结束后将锁定本篇，并将摘录与全文入口发送到私聊。"))
                        setStory(await finish(story));
                    })
                  }
                >
                  结束并同步
                </button>
              )}
              {!story.ended && (
                <>
                  <button disabled={busy} onClick={() => void run(() => respond(story, "continue"))}>
                    继续
                  </button>
                  <button disabled={busy || !latest} onClick={() => void run(() => respond(story, "retry"))}>
                    <RotateCw size={14} />
                    {latest?.role === "assistant" ? "重生成" : "重试"}
                  </button>
                </>
              )}
            </div>
            {!story.ended && (
              <>
                <input
                  placeholder="这一轮的写作提示（可选）"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                />
                <div className="story-send">
                  <textarea
                    disabled={busy}
                    placeholder="写下动作或对白…"
                    rows={2}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                  {busy ? (
                    <button onClick={() => request.current?.abort()}>停止</button>
                  ) : (
                    <button
                      className="primary"
                      aria-label="发送"
                      disabled={!draft.trim()}
                      onClick={() => void run(() => respond(story, "send"))}
                    >
                      <Send size={18} />
                    </button>
                  )}
                </div>
              </>
            )}
          </footer>
        </>
      )}
    </main>
  );
}
