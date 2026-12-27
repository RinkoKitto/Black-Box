import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { estimateTokens } from "@/lib/token-counter";
import { copyTextToClipboard } from "@/lib/clipboard";
import { loadPresets } from "@/lib/settings-storage";
import { saveTemplate, catalog, macros, type Entry } from "./catalog";
import { readModule, saveModule } from "./store";
import "./studio.css";

export function CopyButton({ text }: { text: string }) {
    const [status, set] = useState("");
    useEffect(() => set(""), [text]);
    return <button type="button" onClick={() => void copyTextToClipboard(text).then(ok => set(ok ? "已复制" : "复制失败"))}>{status || "复制"}</button>;
}

function Detail({ item, refresh }: { item: Entry; refresh: () => void }) {
    const saved = item.edit && readModule(item.edit);
    const [text, setText] = useState(saved?.text ?? item.template?.content ?? item.current);
    const [enabled, setEnabled] = useState(saved?.enabled ?? true);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const save = async (value: string) => {
        setBusy(true);
        try {
            await saveTemplate(item, value);
            refresh();
        } catch (e) {
            setError(String(e));
            setBusy(false);
        }
    };
    const plain = item.id === "history.reminder" || item.id.startsWith("phone.");
    const keys = new Set([...((item.edit && !plain && !item.id.startsWith("history.")) ? ["char","user","timeContext"] : []),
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
        {item.template && <>
            <small>修改会影响所有使用此预设的会话。请保留需要的宏和格式标记。</small>
            <textarea aria-label="预设正文" rows={9} value={text} onChange={e => setText(e.target.value)}/>
            <button disabled={busy || !text.trim() || text === item.template.content} onClick={() => void save(text)}>保存</button>
            {item.template.builtin && item.raw && <button disabled={busy} onClick={() => void save(item.raw)}>恢复默认</button>}
            {error && <p role="alert">{error}</p>}
        </>}
        {item.edit && <>
            <label><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> 启用</label>
            {item.id !== "history.collapse" && <textarea aria-label="覆盖内容" rows={5} value={text} onChange={e => setText(e.target.value)}/>}
            {plain && <small>纯文本，不展开宏。</small>}
            <div><button disabled={enabled && !text.trim()} onClick={() => update(false)}>保存</button>
            <button onClick={() => update(true)}>恢复默认</button></div>
        </>}
        {!!keys.size && <p>{Array.from(keys, k => "{{" + k + "}} " + (macros[k] || "按场景解析")).join(" · ")}</p>}
        {[["当前模板", item.current], ...(item.template && !item.template.builtin ? [] : [["程序默认", item.raw]])].map(([label, value]) => <details key={label} open={label === "当前模板"}>
            <summary>{label} · {value.length} 字符 · 约 {estimateTokens(value)} tokens</summary>
            {value ? <><CopyButton text={value}/><pre>{value}</pre></> : <p>无静态文本</p>}
        </details>)}
    </section>;
}

export function Studio({ initial = "", presetId, onSaved, close }: { initial?: string; presetId?: string; onSaved?: () => void; close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [revision, setRevision] = useState(0);
    const presets = useMemo(() => loadPresets(), [revision]);
    const [chosen, choose] = useState(presetId);
    const active = presets.find(p => p.id === chosen) ?? presets.find(p => p.builtIn);
    const list = useMemo(() => catalog(active?.id), [revision, active?.id]);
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
        <p>保存后下次组装生效。动态数据与工具协议只读。</p>
        <select aria-label="编辑预设" value={active?.id} onChange={e => { choose(e.target.value); setGroup(""); setQuery(""); setId(""); }}>
            {presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input type="search" placeholder="搜索名称、正文、覆盖状态" value={query} onChange={e => setQuery(e.target.value)}/>
        <select aria-label="分类" value={group} onChange={e => setGroup(e.target.value)}>
            <option value="">全部分类</option>
            {Array.from(new Set(list.map(m => m.category)), name => <option key={name}>{name}</option>)}
        </select>
        <select aria-label="模块" value={item?.id ?? ""} onChange={e => setId(e.target.value)}>
            {matches.map(m => <option key={m.id} value={m.id}>{m.title} · {m.state}</option>)}
        </select>
        {revision > 0 && <small role="status">已更新本地设置</small>}
        {item ? <Detail key={JSON.stringify([active?.id, item.id, revision])} item={item} refresh={() => { setRevision(r => r+1); onSaved?.(); }}/> : <p>没有匹配模块</p>}
    </dialog>, document.body);
}
