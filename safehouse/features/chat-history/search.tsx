import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { dayFirst, ensureHistory, searchPage, type SearchCursor, type SearchHit } from "./index";
import { dayStart, localDay } from "./model";
import { useHistoryDays, type JumpToHistory } from "./use-history";

type Props = { sessionId: string; name: string; onClose: () => void; onJump: JumpToHistory };

export function HistorySearch({sessionId, name, onClose, onJump}: Props) {
    const [month, setMonth] = useState(() => localDay().slice(0, 7));
    const { days, today, loading, error, revision, reload } = useHistoryDays(sessionId, month);
    const [byText, setByText] = useState(false);
    const [query, setQuery] = useState("");
    const [hits, setHits] = useState<SearchHit[]>([]);
    const [pages, setPages] = useState<SearchCursor[]>([]);
    const [next, setNext] = useState<SearchCursor | null>(null);
    const [waiting, setWaiting] = useState(false);
    const [notice, setNotice] = useState("");
    const [repairing, setRepairing] = useState(false);
    const [scroll, setScroll] = useState(0);
    const list = useRef<HTMLDivElement>(null);
    const gesture = useRef<[number, number]>([0, 0]);

    useEffect(() => {
        if (!byText) return;
        const controller = new AbortController();
        const { signal } = controller;
        setWaiting(true);
        const timer = window.setTimeout(async () => {
            try {
                const result = await searchPage(sessionId, query, pages.at(-1), signal);
                if (signal.aborted) return;
                setHits(result.hits);
                setNext(result.next);
            } catch {
                if (!signal.aborted) setNotice("检索失败，可重建索引后重试");
            } finally {
                if (!signal.aborted) setWaiting(false);
            }
        }, 180);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [query, pages, byText, sessionId, revision]);

    function pageTo(value: SearchCursor[]) {
        setPages(value);
        setScroll(0);
        if (list.current) list.current.scrollTop = 0;
        setNotice("");
    }

    async function go(id?: string, day?: string) {
        try {
            const target = id ?? await dayFirst(sessionId, day!);
            if (target && await onJump(target)) return;
            setNotice("消息已删除，请刷新");
        } catch { setNotice("读取失败，可重建索引后重试"); }
    }

    const first = dayStart(month + "-01");
    const cells = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const total = days.reduce((n, d) => n + d.user + d.assistant, 0);
    function move(delta: number) {
        const date = new Date(first.getFullYear(), first.getMonth() + delta, 1);
        setMonth(localDay(date).slice(0, 7));
        setNotice("");
    }
    const rowHeight = 88;
    const start = Math.max(0, Math.floor(scroll / rowHeight) - 2);
    const end = start + Math.ceil(window.innerHeight / rowHeight) + 5;

    return <section role="dialog" aria-label="搜索对话" className="absolute inset-0 z-[100] bg-white text-slate-900 flex flex-col text-sm"
        style={{paddingTop:"max(12px, env(safe-area-inset-top))",paddingBottom:"max(12px, env(safe-area-inset-bottom))"}}>
        <header className="flex gap-2 items-center px-2 py-2">
            <button type="button" aria-label="返回聊天设置" onClick={onClose} className="p-2"><ChevronLeft size={21} /></button>
            <h2 className="font-semibold text-base">搜索对话</h2>
        </header>
        <div className="flex border-b border-slate-200">
            {["按日期","关键字"].map((label, i) => <button type="button" key={label} aria-pressed={byText === !!i}
                className="flex-1 py-3 text-slate-500 aria-pressed:text-slate-900 aria-pressed:font-semibold aria-pressed:border-b-2"
                onClick={() => {setByText(!!i); setNotice("");}}>{label}</button>)}
        </div>
        {error || notice ? <div role="alert" className="text-center py-2 text-red-700">
            {notice || "记录索引不可用"} <button type="button" className="underline p-2" onClick={() => { setNotice(""); reload(); }}>刷新</button>
        </div> : null}
        {byText ? <>
            <label className="m-3 px-3 py-2 rounded-xl bg-slate-100 flex items-center gap-2">
                <Search size={16}/><input type="search" autoFocus placeholder="输入关键字" value={query}
                    onChange={e => { setQuery(e.target.value); pageTo([]); }} className="min-w-0 flex-1 outline-none bg-transparent" />
            </label>
            <div ref={list} onScroll={e => setScroll(e.currentTarget.scrollTop)} className="flex-1 overflow-y-auto px-4">
                {waiting ? <p role="status">正在检索…</p> : query.trim() && !hits.length ? <p>没有匹配的对话</p> : null}
                <div style={{height: hits.length * rowHeight, position: "relative"}} className={waiting ? "invisible" : ""}>
                    {hits.slice(start,end).map((hit,i) => <button type="button" key={hit.id}
                        className="absolute w-full text-left border-b border-slate-100 overflow-hidden" onClick={() => void go(hit.id)}
                        style={{top:(start+i)*rowHeight,height:rowHeight}}>
                        <div className="flex justify-between text-xs gap-2 text-slate-600 mb-1">
                            <span className="truncate">{hit.role === "user" ? "我" : hit.senderName || name}</span>
                            <time className="shrink-0">{new Date(hit.createdAt).toLocaleString()}</time>
                        </div>
                        <div className="line-clamp-2 break-all">{hit.before}<mark>{hit.match}</mark>{hit.after}</div>
                    </button>)}
                </div>
            </div>
            {query.trim() && <div className="flex items-center justify-evenly border-t border-slate-100">
                <button type="button" disabled={!pages.length || waiting} className="p-3 disabled:opacity-40" onClick={() => pageTo(pages.slice(0,-1))}>上一页</button>
                <span>第 {pages.length + 1} 页</span>
                <button type="button" disabled={!next || waiting} className="p-3 disabled:opacity-40" onClick={() => next && pageTo([...pages,next])}>下一页</button>
            </div>}
        </> : <div className="flex-1 overflow-y-auto p-3" onTouchStart={e => {
            const touch = e.touches[0];
            gesture.current = [touch.clientX, touch.clientY];
        }} onTouchEnd={e => {
            const touch = e.changedTouches[0];
            const dx = touch.clientX - gesture.current[0], dy = touch.clientY - gesture.current[1];
            if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.5)) move(dx > 0 ? -1 : 1);
        }}>
            <div className="flex items-center justify-between pb-3">
                <button type="button" aria-label="上个月" className="p-3" onClick={() => move(-1)}><ChevronLeft size={18}/></button>
                <div className="text-center">
                    <h3 className="font-semibold text-base">{first.getFullYear()}年{first.getMonth()+1}月</h3>
                    <p className="text-xs text-slate-600 mt-1" role="status">{loading ? "正在整理本机记录…" : "本月 " + days.length + " 天有记录 · " + total + " 条"}</p>
                </div>
                <button type="button" aria-label="下个月" className="p-3" onClick={() => move(1)}><ChevronRight size={18}/></button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center tabular-nums">
                {Array.from("日一二三四五六", d => <span key={d} className="text-xs text-slate-500 py-2">{d}</span>)}
                {Array.from({ length: cells }, (_, i) => {
                    const date = month + "-" + String(i+1).padStart(2,"0");
                    const d = days.find(row => row.day === date);
                    const count = d ? d.user + d.assistant : 0;
                    return <button key={date} type="button" disabled={!count}
                        aria-label={date + "，" + count + " 条"} aria-current={date === today ? "date" : undefined}
                        className={"min-h-14 rounded-xl flex flex-col items-center justify-center gap-1 " +
                            (count ? "bg-slate-100 font-semibold" : date > today ? "text-slate-300" : "text-slate-500")}
                        style={i ? undefined : { gridColumnStart:first.getDay()+1 }} onClick={() => void go(undefined, date)}>
                        {i+1}
                        {count > 0 && <span className="text-[10px] text-blue-700 flex items-center gap-0.5 max-w-full">
                            <span className="size-1 bg-blue-600 rounded-full shrink-0"/>{count}</span>}
                    </button>;
                })}
            </div>
            <p className="text-xs text-slate-600 text-center mt-4">左右滑动切换月份，点日期查看当天首条消息</p>
            <div className="text-center mt-2">
                <button type="button" className="text-xs text-slate-600 p-3" disabled={repairing} onClick={async () => {
                    setRepairing(true);
                    try { await ensureHistory(true); setNotice(""); reload(); }
                    catch { setNotice("重建失败，请检查本机剩余空间"); }
                    finally { setRepairing(false); }
                }}>{repairing ? "重建中…" : "重建本机索引"}</button>
            </div>
        </div>}
    </section>;
}
