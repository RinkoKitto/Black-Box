"use client";

// components/ui/css-code-editor.tsx — 通用带行号、搜索、目录、撤销、全屏的 CSS 代码编辑器

import { useMemo, useRef, useState } from "react";
import { List, Maximize2, Minimize2, RotateCcw, Search, X, ChevronUp, ChevronDown } from "lucide-react";

export type CssCodeEditorProps = {
    value: string;
    onChange: (next: string) => void;
    placeholder?: string;
    minHeight?: number;
};

type TocItem = {
    line: number;
    title: string;
};

export function CssCodeEditor({
    value,
    onChange,
    placeholder = "输入或粘贴 CSS 代码...",
    minHeight = 160,
}: CssCodeEditorProps) {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const gutterRef = useRef<HTMLDivElement>(null);

    const [history, setHistory] = useState<string[]>([]);
    const [currentLine, setCurrentLine] = useState(1);
    const [showSearch, setShowSearch] = useState(false);
    const [searchTerm, setSearchTerm] = useState("");
    const [matchIdx, setMatchIdx] = useState(0);
    const [showToc, setShowToc] = useState(false);
    const [expanded, setExpanded] = useState(false);

    const lines = useMemo(() => value.split("\n"), [value]);
    const totalLines = lines.length;

    const tocItems = useMemo<TocItem[]>(() => {
        const items: TocItem[] = [];
        lines.forEach((line, idx) => {
            const m = line.match(/\/\*\s*=*\s*([^*=][^*]*?)\s*=*\s*\*\//);
            if (m && m[1]?.trim()) {
                items.push({ line: idx + 1, title: m[1].trim().slice(0, 36) });
            }
        });
        return items;
    }, [lines]);

    const searchMatches = useMemo<number[]>(() => {
        const q = searchTerm.trim().toLowerCase();
        if (!q) return [];
        const hits: number[] = [];
        lines.forEach((line, idx) => {
            if (line.toLowerCase().includes(q)) hits.push(idx + 1);
        });
        return hits;
    }, [lines, searchTerm]);

    const jumpToLine = (lineNum: number) => {
        const ta = textareaRef.current;
        if (!ta) return;
        const clamped = Math.max(1, Math.min(totalLines, lineNum));
        let charOffset = 0;
        for (let i = 0; i < clamped - 1; i++) {
            charOffset += (lines[i]?.length ?? 0) + 1;
        }
        const lineLen = lines[clamped - 1]?.length ?? 0;
        ta.focus();
        ta.setSelectionRange(charOffset, charOffset + lineLen);
        ta.scrollTop = Math.max(0, (clamped - 3) * 20);
        if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
        setCurrentLine(clamped);
    };

    const handleTextChange = (next: string) => {
        setHistory((prev) => [...prev.slice(-24), value]);
        onChange(next);
    };

    const handleUndo = () => {
        if (history.length === 0) return;
        const prev = history[history.length - 1];
        setHistory((h) => h.slice(0, -1));
        onChange(prev);
    };

    const updateCursorLine = () => {
        const ta = textareaRef.current;
        if (!ta) return;
        setCurrentLine(value.slice(0, ta.selectionStart).split("\n").length);
    };

    const handleScroll = () => {
        if (textareaRef.current && gutterRef.current) {
            gutterRef.current.scrollTop = textareaRef.current.scrollTop;
        }
    };

    const stepMatch = (dir: 1 | -1) => {
        if (searchMatches.length === 0) return;
        const nextIdx = (matchIdx + dir + searchMatches.length) % searchMatches.length;
        setMatchIdx(nextIdx);
        jumpToLine(searchMatches[nextIdx]);
    };

    const body = (
        <div className={`border border-slate-200 rounded-2xl bg-white overflow-hidden flex flex-col ${expanded ? "fixed inset-3 z-[140] shadow-2xl" : ""}`}>
            <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50/90 border-b border-slate-200/80 text-[12px] text-slate-600 shrink-0">
                <div className="flex items-center gap-2.5">
                    <button type="button" onClick={() => { setShowSearch((s) => !s); setShowToc(false); }} className={`inline-flex items-center gap-1 hover:text-[#576b95] ${showSearch ? "text-[#576b95] font-medium" : ""}`}>
                        <Search className="w-3.5 h-3.5" /> 搜索
                    </button>
                    <button type="button" onClick={() => { setShowToc((s) => !s); setShowSearch(false); }} className={`inline-flex items-center gap-1 hover:text-[#576b95] ${showToc ? "text-[#576b95] font-medium" : ""}`}>
                        <List className="w-3.5 h-3.5" /> 目录
                    </button>
                    <button type="button" disabled={history.length === 0} onClick={handleUndo} title="撤销" className="inline-flex items-center hover:text-[#576b95] disabled:opacity-30">
                        <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                </div>
                <div className="flex items-center gap-2 text-[11.5px] text-slate-400 font-mono">
                    <span>第 {currentLine} 行 / 共 {totalLines} 行</span>
                    <button type="button" onClick={() => setExpanded((e) => !e)} title={expanded ? "退出全屏" : "放大编辑"} className="text-slate-500 hover:text-[#576b95]">
                        {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                    </button>
                </div>
            </div>

            {showSearch && (
                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 border-b border-slate-200/70 shrink-0">
                    <input
                        type="text"
                        autoFocus
                        value={searchTerm}
                        onChange={(e) => { setSearchTerm(e.target.value); setMatchIdx(0); }}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); stepMatch(1); } }}
                        placeholder="搜索 CSS 选择器或属性..."
                        className="flex-1 text-[12px] bg-white border border-slate-200 rounded-lg px-2 py-1 text-slate-700"
                    />
                    <span className="text-[11px] text-slate-400 font-mono shrink-0">
                        {searchMatches.length > 0 ? `${matchIdx + 1}/${searchMatches.length}` : "0/0"}
                    </span>
                    <button type="button" onClick={() => stepMatch(-1)} className="p-1 rounded hover:bg-slate-200/70 text-slate-500"><ChevronUp className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => stepMatch(1)} className="p-1 rounded hover:bg-slate-200/70 text-slate-500"><ChevronDown className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => setShowSearch(false)} className="p-1 text-slate-400"><X className="w-3.5 h-3.5" /></button>
                </div>
            )}

            {showToc && (
                <div className="max-h-40 overflow-y-auto bg-slate-50/95 border-b border-slate-200/80 divide-y divide-slate-100 shrink-0">
                    {tocItems.length === 0 ? (
                        <div className="px-3 py-2.5 text-[11.5px] text-slate-400">未检测到 /* 注释标题 */</div>
                    ) : (
                        tocItems.map((item, idx) => (
                            <button key={`${item.line}_${idx}`} type="button" onClick={() => { jumpToLine(item.line); setShowToc(false); }} className="w-full flex items-center justify-between px-3 py-1.5 text-left text-[12px] text-slate-700 hover:bg-white">
                                <span className="truncate">{item.title}</span>
                                <span className="text-[11px] font-mono text-slate-400 shrink-0">L{item.line}</span>
                            </button>
                        ))
                    )}
                </div>
            )}

            <div className="flex flex-1 min-h-0 overflow-hidden bg-white" style={{ height: expanded ? undefined : `${minHeight}px` }}>
                <div ref={gutterRef} aria-hidden="true" className="w-10 shrink-0 bg-slate-50/80 border-r border-slate-100 py-2.5 pr-2 text-right font-mono text-[11.5px] leading-[20px] text-slate-400 select-none overflow-hidden">
                    {lines.map((_, i) => (
                        <div key={i} className={i + 1 === currentLine ? "text-[#576b95] font-semibold" : ""}>{i + 1}</div>
                    ))}
                </div>
                <textarea
                    ref={textareaRef}
                    value={value}
                    onChange={(e) => handleTextChange(e.target.value)}
                    onScroll={handleScroll}
                    onClick={updateCursorLine}
                    onKeyUp={updateCursorLine}
                    spellCheck={false}
                    placeholder={placeholder}
                    className="flex-1 w-full h-full py-2.5 px-3 font-mono text-[12.5px] leading-[20px] text-slate-800 bg-white outline-none resize-none overflow-auto whitespace-pre"
                />
            </div>
        </div>
    );

    if (expanded) {
        return (
            <>
                <div className="fixed inset-0 z-[139] bg-black/45 backdrop-blur-[1px]" onClick={() => setExpanded(false)} />
                {body}
            </>
        );
    }
    return body;
}
