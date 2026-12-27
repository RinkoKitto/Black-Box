import { useEffect, useRef, useState } from "react";
import { liveQuery } from "dexie";
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { SafehouseAppHostProps } from "@/lib/core/app-registry";
import { isAppToolEffectAllowed } from "@/lib/core/app-permissions";
import { loadCharacters } from "@/lib/character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { simpleLLMCall } from "@/lib/api-helpers";
import { db, importStory, current, snapshot, id, describe, addNote, type Book, type Note } from "./store";
import { pagesFromFile } from "./import";

export default function Reader({ onClose }: SafehouseAppHostProps) {
  const [books, setBooks] = useState<Book[]>([]);
  const [book, setBook] = useState<Book>();
  const [passage, setPassage] = useState("");
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const pageView = useRef<HTMLDivElement>(null);
  const actors = loadCharacters();
  function fail(err: unknown) {
    setError(err instanceof Error ? err.message : String(err));
  }
  useEffect(() => {
    const sub = liveQuery(() => db.books.toArray()).subscribe({ next: setBooks, error: fail });
    return () => {
      sub.unsubscribe();
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    setNotes([]);
    if (!book) return;
    const sub = liveQuery(() =>
      db.notes.where("[book+actor]").equals([book.id, book.actor]).toArray(),
    ).subscribe({ next: setNotes, error: fail });
    return () => sub.unsubscribe();
  }, [book?.id, book?.actor]);
  async function open(next: Book) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const page = await db.pages.get([next.id, next.page]);
      if (!page) throw Error("此页不可用");
      await db.books.put(next);
      current.save(next.actor ? { ...next, passage: page.text } : null);
      setBook(next);
      setPassage(page.text);
      setDraft("");
      if (pageView.current) pageView.current.scrollTop = 0;
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }
  async function importFile(file: File) {
    setBusy(true);
    setError("");
    try {
      const pages = await pagesFromFile(file);
      if (!pages.length) throw Error("文档没有可阅读的正文");
      const item = await importStory(file.name.replace(/\.[^.]+$/, ""), pages);
      await open(item);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }
  async function discuss(kind: string) {
    if (!book || busy) return;
    setBusy(true);
    setError("");
    const ctrl = new AbortController();
    request.current = ctrl;
    try {
      const actor = actors.find((a) => a.id === book.actor);
      const snap = snapshot(book.actor);
      if (!actor || snap?.id !== book.id || !isAppToolEffectAllowed(id, "write", book.actor))
        throw Error("请先选角色并允许共读感知与写入");
      const binding = resolveBinding(loadBindingConfig(), actor.id, "chat");
      const configs = loadApiConfigs();
      const config = configs.find((c) => c.id === binding.apiConfigId) || configs[0];
      if (!config) throw Error("请先配置角色的聊天 API");
      const common = { actor: actor.id, book: book.id, page: book.page, kind };
      const question = draft.trim() || "请写一段" + kind + "，只谈已读内容。";
      if (draft.trim()) await addNote({ ...common, text: question, user: true, time: Date.now() });
      setDraft("");
      const res = await simpleLLMCall(
        config,
        [
          {
            role: "system",
            content:
              "你是" +
              actor.name +
              "。" +
              (actor.persona || actor.personality || "") +
              "。请围绕已读内容与用户交流。" +
              describe(snap),
          },
          ...notes
            .filter((n) => n.page === book.page)
            .slice(-8)
            .map((n) => ({ role: n.user ? "user" : "assistant", content: n.text })),
          { role: "user", content: question },
        ],
        { signal: ctrl.signal, max_tokens: 600 },
      );
      if (ctrl.signal.aborted) return;
      if (!res.content) throw Error(res.error || "没有收到回复");
      if (snapshot(actor.id)?.id !== book.id || !isAppToolEffectAllowed(id, "write", actor.id))
        throw Error("共读授权已改变");
      await addNote({ ...common, text: res.content, time: Date.now() });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
      request.current = null;
    }
  }
  return (
    <main className="h-full flex flex-col bg-[#f7f6f1] text-stone-800 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <header className="flex items-center justify-between px-4 py-4 gap-3 border-b border-stone-200">
        <button
          aria-label="返回"
          onClick={() => {
            request.current?.abort();
            if (book) {
              setBook(undefined);
              setError("");
            } else onClose();
          }}
        >
          <ArrowLeft />
        </button>
        <strong className="truncate">{book?.title || "一起看"}</strong>
        {book ? (
          <button className="text-xs shrink-0" disabled={busy} onClick={() => open({ ...book, actor: "" })}>
            结束共读
          </button>
        ) : (
          <label aria-label="导入文档">
            <Plus />
            <input
              className="hidden"
              disabled={busy}
              type="file"
              accept=".txt,.md,.epub"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void importFile(file);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </header>
      {error && (
        <p role="alert" className="p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      {busy && <small className="text-center py-2">处理中…</small>}
      {!book ? (
        <section className="flex-1 overflow-auto p-5 space-y-3">
          <BookOpen className="text-teal-700 mt-6" size={36} />
          <h2 className="font-serif text-2xl">我的书架</h2>
          <p className="text-sm text-stone-500">
            右上角导入 TXT、Markdown 或 EPUB。选择角色后，仅共享当前页与讨论内容。
          </p>
          {books.map((b) => (
            <button
              key={b.id}
              className="block w-full bg-white rounded-2xl text-left p-4"
              onClick={() => open(b)}
            >
              <b className="break-all">{b.title}</b>
              <p className="text-sm text-stone-500 mt-2">
                {b.page + 1} / {b.count} 页 · {actors.find((a) => a.id === b.actor)?.name || "独自阅读"}
              </p>
            </button>
          ))}
        </section>
      ) : (
        <>
          <div className="flex items-center justify-between p-3 text-sm">
            <select
              className="max-w-[45%] bg-transparent"
              aria-label="共读角色"
              disabled={busy}
              value={book.actor}
              onChange={(e) => open({ ...book, actor: e.target.value })}
            >
              <option value="">独自阅读</option>
              {actors.map((a) => (
                <option value={a.id} key={a.id}>
                  和 {a.name} 一起看
                </option>
              ))}
            </select>
            <button
              aria-label="上一页"
              disabled={busy || !book.page}
              onClick={() => open({ ...book, page: book.page - 1 })}
            >
              <ChevronLeft />
            </button>
            <span>
              {book.page + 1} / {book.count}
            </span>
            <button
              aria-label="下一页"
              disabled={busy || book.page + 1 >= book.count}
              onClick={() => open({ ...book, page: book.page + 1 })}
            >
              <ChevronRight />
            </button>
          </div>
          <div ref={pageView} className="flex-1 overflow-auto px-5 pb-6">
            <article className="whitespace-pre-wrap break-words font-serif text-[17px] leading-8">
              {passage}
            </article>
            {notes.map((n) => (
              <div
                className="rounded-xl bg-white p-3 mt-3 text-sm whitespace-pre-wrap break-words"
                key={n.id}
              >
                <button
                  className="block text-teal-700 text-xs mb-2"
                  onClick={() => open({ ...book, page: n.page })}
                >
                  {n.user ? "我" : n.kind} · 第 {n.page + 1} 页
                </button>
                {n.text}
              </div>
            ))}
          </div>
          {book.actor && (
            <footer className="p-3 bg-white/80 space-y-3">
              <input
                className="w-full p-3 rounded-2xl bg-stone-100"
                value={draft}
                disabled={busy}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="聊聊这一页…"
              />
              <div className="flex justify-around text-sm text-teal-800">
                {["感想", "批注", "书评", "讨论"].map((kind) => (
                  <button disabled={busy} key={kind} onClick={() => discuss(kind)}>
                    {kind}
                  </button>
                ))}
              </div>
            </footer>
          )}
        </>
      )}
    </main>
  );
}
