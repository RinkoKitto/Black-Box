import { useEffect, useRef, useState } from "react";
import { ArrowLeft, LockKeyhole, MessageSquare, NotebookPen, Wallet, X, Delete } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatContacts, peekChatSessions } from "@/lib/chat-storage";
import type { SafehouseAppHostProps } from "@/lib/core/app-registry";
import { changed, readPhone, sections, type Section } from "./store";
import { generatePhone } from "./generate";
import "./phone.css";

const icons = [NotebookPen, MessageSquare, Wallet];

export default function Phone({ navigationParams, onClose }: SafehouseAppHostProps) {
  const session = peekChatSessions().find((x) => x.id === navigationParams?.sessionId);
  const contact = loadChatContacts().find((x) => x.id === session?.contactId);
  const target =
    session &&
    !session.isGroup &&
    !session.isSpectator &&
    !session.isBlacklisted &&
    !("isIsolatedBranch" in session && session.isIsolatedBranch)
      ? contact?.characterId || session.contactId
      : navigationParams?.actor;
  const [chosen, choose] = useState("");
  const actors = loadCharacters();
  const actor = actors.find((a) => a.id === (target || chosen));
  return (
    <div className="bp-shell">
      <header>
        <button aria-label="返回" onClick={() => (chosen ? choose("") : onClose())}>
          <ArrowLeft />
        </button>
        <strong>{actor ? actor.name + " 的手机" : "查手机"}</strong>
        <button aria-label="关闭" onClick={onClose}>
          <X />
        </button>
      </header>
      {actor ? (
        <Device key={actor.id} actor={actor} />
      ) : (
        <main>
          <h2>选择角色</h2>
          {!actors.length && <p>请先创建角色</p>}
          {actors.map((a) => (
            <button key={a.id} className="bp-row" onClick={() => choose(a.id)}>
              {a.name}
            </button>
          ))}
        </main>
      )}
    </div>
  );
}

function Device({ actor }: { actor: ReturnType<typeof loadCharacters>[number] }) {
  const [phone, setPhone] = useState(() => readPhone(actor.id));
  const [digits, setDigits] = useState("");
  const [unlocked, unlock] = useState(false);
  const [section, show] = useState<Section>();
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  const request = useRef<AbortController | null>(null);
  function lock() {
    unlock(false);
    setDigits("");
    show(undefined);
    report("");
  }
  useEffect(() => {
    const refresh = () => {
      const next = readPhone(actor.id);
      if (next?.pin !== phone?.pin) lock();
      setPhone(next);
    };
    const hide = () => {
      if (document.hidden) lock();
    };
    window.addEventListener(changed, refresh);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener(changed, refresh);
      document.removeEventListener("visibilitychange", hide);
      request.current?.abort();
    };
  }, [actor.id, phone?.pin]);

  async function create() {
    if (request.current) return;
    request.current = new AbortController();
    wait(true);
    report("");
    try {
      await generatePhone(actor, request.current.signal);
    } catch (e) {
      report(e instanceof SyntaxError ? "模型返回的格式有误，请重试" : String(e));
    } finally {
      wait(false);
      request.current = null;
    }
  }
  if (!phone)
    return (
      <main className="bp-center">
        <LockKeyhole size={32} />
        <h2>一部属于 {actor.name} 的手机</h2>
        <p>
          首次创建会将角色名和人设发送给聊天模型，由角色设定四位锁屏码，生成备忘录、短信和虚构的购买记录。以后保存在本机。
        </p>
        <button className="bp-pill" disabled={busy} onClick={create}>
          {busy ? "正在布置手机…" : "让 TA 创建手机"}
        </button>
        <small>仅供剧情互动，不读取真实设备。请勿使用真实密码。</small>
        {error && <p role="alert">{error}</p>}
      </main>
    );

  function enter(n: string) {
    const value = digits + n;
    report("");
    if (value.length < 4) return setDigits(value);
    setDigits("");
    if (value === phone?.pin) unlock(true);
    else report("密码不对，再试一次");
  }
  if (!unlocked)
    return (
      <main className="bp-center">
        <LockKeyhole size={26} />
        <h2>输入锁屏密码</h2>
        <div className="bp-dots">{"●".repeat(digits.length) + "○".repeat(4 - digits.length)}</div>
        <small aria-live="polite">{error || "可以回私聊问问 TA 的密码"}</small>
        <div className="bp-keys">
          {Array.from("1234567890", (n) => (
            <button key={n} onClick={() => enter(n)}>
              {n}
            </button>
          ))}
          <button aria-label="退格" onClick={() => setDigits(digits.slice(0, -1))}>
            <Delete />
          </button>
        </div>
      </main>
    );
  const rows = phone.entries.filter((x) => x.kind === section);
  return (
    <main>
      <div className="bp-nav">
        {section ? <button onClick={() => show(undefined)}>‹ 桌面</button> : <span>我的应用</span>}
        <button onClick={lock}>锁屏</button>
      </div>
      {!section ? (
        <div className="bp-apps">
          {sections.map((kind, i) => {
            const Icon = icons[i];
            return (
              <button key={kind} onClick={() => show(kind)}>
                <Icon />
                {kind}
              </button>
            );
          })}
        </div>
      ) : (
        <>
          <h2>{section === "钱包" ? "钱包 · 购买记录" : section}</h2>
          {section === "钱包" && (
            <p>累计虚构支出　¥{(rows.reduce((sum, x) => sum + (x.cents ?? 0), 0) / 100).toFixed(2)}</p>
          )}
          {rows.map((x, i) => (
            <article className="bp-row" key={i}>
              <strong>{x.title}</strong>
              {x.cents && <b>−¥{(x.cents / 100).toFixed(2)}</b>}
              <p>{x.text}</p>
              <small>记录于 {new Date(x.at).toLocaleString()}</small>
            </article>
          ))}
        </>
      )}
    </main>
  );
}
