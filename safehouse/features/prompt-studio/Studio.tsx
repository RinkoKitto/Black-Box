import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { estimateTokens } from "@/lib/token-counter";
import { copyTextToClipboard } from "@/lib/clipboard";
import { catalog, macros, type Entry } from "./catalog";
import { readModule, saveModule } from "./store";
import "./studio.css";

export function CopyButton({ text }: { text: string }) {
    const [status, set] = useState("");
    useEffect(() => set(""), [text]);
    return <button type="button" onClick={() => void copyTextToClipboard(text).then(ok => set(ok ? "已复制" : "复制失败"))}>{status || "复制"}</button>;
}

function Detail({ item, refresh }: { item: Entry; refresh: () => void }) {
    const saved = item.edit && readModule(item.edit);
    const [text, setText] = useState(saved?.text ?? item.current);
    const [enabled, setEnabled] = useState(saved?.enabled ?? true);
    const plain = item.id === "history.reminder";
    const keys = new Set([...((item.edit && !item.id.startsWith("history.")) ? ["char","user","timeContext"] : []),
        ...Array.from((plain ? "" : text + item.raw).matchAll(/{{([^{}]+)}}/g), m => m[1])]);
    const update = (reset: boolean) => {
        if (!item.edit) return;
        saveModule(item.edit, reset ? undefined : { text, enabled });
        refresh();
    };
    return <section>
        <h3>{item.title}</h3>
        <small>{item.id} · {item.scene}<br/>{item.source}</small>
        <p>{item.state}</p>
        {item.previous !== undefined && item.previous !== item.raw && <details open>
            <summary>默认已更新 · 保存时的默认值与当前版本</summary>
            <del>{item.previous}</del><br/><ins>{item.raw}</ins>
        </details>}
        {item.edit && <>
            <label><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> 启用</label>
            {item.id !== "history.collapse" && <textarea aria-label="覆盖内容" rows={5} value={text} onChange={e => setText(e.target.value)}/>}
            {plain && <small>纯文本追加，不展开宏。</small>}
            <div><button disabled={enabled && !text.trim()} onClick={() => update(false)}>保存</button>
            <button onClick={() => update(true)}>恢复默认</button></div>
        </>}
        {!!keys.size && <p>{Array.from(keys, k => "{{" + k + "}} " + (macros[k] || "按场景解析")).join(" · ")}</p>}
        {[["当前模板", item.current], ["程序默认", item.raw]].map(([label, value]) => <details key={label} open={label === "当前模板"}>
            <summary>{label} · {value.length} 字符 · 约 {estimateTokens(value)} tokens</summary>
            {value ? <><CopyButton text={value}/><pre>{value}</pre></> : <p>无静态文本</p>}
        </details>)}
    </section>;
}

export function Studio({ initial = "", close }: { initial?: string; close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [revision, setRevision] = useState(0);
    const list = useMemo(catalog, [revision]);
    const [query, setQuery] = useState("");
    const [group, setGroup] = useState("");
    const [id, setId] = useState(initial);
    const matches = list.filter(m => (!group || m.category === group) &&
        [m.id,m.title,m.current,m.raw,m.state].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
    const item = matches.find(m => m.id === id) ?? matches[0];
    useEffect(() => {
        const el = dialog.current!;
        el.showModal();
        return () => el.close();
    }, []);
    return createPortal(<dialog ref={dialog} className="sh-studio" onCancel={close} onPointerDown={e => e.stopPropagation()}>
        <header><strong>Prompt Studio</strong><button onClick={close}>关闭</button></header>
        <p>内置指令与只读协议 · 自定义预设在原页面管理。保存后下次组装生效。</p>
        <input type="search" placeholder="搜索名称、正文、覆盖状态" value={query} onChange={e => setQuery(e.target.value)}/>
        <select aria-label="分类" value={group} onChange={e => setGroup(e.target.value)}>
            <option value="">全部分类</option>
            {Array.from(new Set(list.map(m => m.category)), name => <option key={name}>{name}</option>)}
        </select>
        <select aria-label="模块" value={item?.id ?? ""} onChange={e => setId(e.target.value)}>
            {matches.map(m => <option key={m.id} value={m.id}>{m.title} · {m.state}</option>)}
        </select>
        {revision > 0 && <small role="status">已更新本地设置</small>}
        {item ? <Detail key={item.id + revision} item={item} refresh={() => setRevision(r => r+1)}/> : <p>没有匹配模块</p>}
    </dialog>, document.body);
}
