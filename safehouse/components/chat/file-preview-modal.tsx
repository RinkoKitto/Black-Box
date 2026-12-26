"use client";

// components/chat/file-preview-modal.tsx — 手机边框全屏模糊背景文件/HTML预览器

import { useEffect, useState } from "react";
import { Download, FileCode2, FileText, Loader2, X } from "lucide-react";

type FilePreviewModalProps = {
    url: string;
    filename: string;
    onClose: () => void;
};

const HTML_EXT_RE = /\.html?$/i;
const TEXT_EXT_RE = /\.(txt|md|markdown|json|csv|xml|yaml|yml|css|js|ts|tsx|jsx|py|sh|log|ini|conf)$/i;
const CODE_EXT_RE = /\.(json|xml|yaml|yml|css|js|ts|tsx|jsx|py|sh|ini|conf)$/i;

export function FilePreviewModal({ url, filename, onClose }: FilePreviewModalProps) {
    const [loading, setLoading] = useState(true);
    const [textContent, setTextContent] = useState<string | null>(null);
    const [isHtml, setIsHtml] = useState(HTML_EXT_RE.test(filename));
    const [error, setError] = useState("");

    useEffect(() => {
        let cancelled = false;
        const looksHtml = HTML_EXT_RE.test(filename);
        const looksText = looksHtml || TEXT_EXT_RE.test(filename);

        if (!looksText) {
            setLoading(false);
            setTextContent(null);
            return;
        }

        setLoading(true);
        setError("");
        fetch(url)
            .then(async (res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const ct = (res.headers.get("content-type") || "").toLowerCase();
                const text = await res.text();
                if (cancelled) return;
                const detectedHtml =
                    looksHtml ||
                    ct.includes("text/html") ||
                    /^\s*(<!doctype\s+html|<html[\s>])/i.test(text);
                setIsHtml(detectedHtml);
                setTextContent(text);
            })
            .catch(() => {
                if (!cancelled) setError("暂不支持直接预览此文件，可点击右上角下载查看。");
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [url, filename]);

    const handleDownload = async () => {
        const { downloadUrl } = await import("@/lib/download-utils");
        await downloadUrl(url, filename);
    };

    const isCode = CODE_EXT_RE.test(filename);

    return (
        <div
            className="fixed inset-0 z-[140] bg-black/35 backdrop-blur-md flex items-center justify-center p-3 sm:p-5"
            onClick={onClose}
        >
            {/* 手机外框 */}
            <div
                onClick={(e) => e.stopPropagation()}
                className="relative w-full max-w-[392px] h-[88vh] max-h-[820px] rounded-[42px] bg-[#14161a] p-[10px] shadow-[0_24px_64px_rgba(0,0,0,0.45),inset_0_0_0_1px_rgba(255,255,255,0.18)] flex flex-col"
            >
                {/* 内屏 */}
                <div className="flex-1 min-h-0 rounded-[33px] bg-white overflow-hidden flex flex-col">
                    {/* 顶部灵动岛示意 + 简洁工具栏 */}
                    <div className="shrink-0 bg-white/95 backdrop-blur-md border-b border-slate-100 px-4 pt-2.5 pb-2.5">
                        <div className="w-20 h-1.5 rounded-full bg-slate-900/15 mx-auto mb-2" />
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-7 h-7 rounded-full bg-[#3b93f7]/12 text-[#3b93f7] flex items-center justify-center shrink-0">
                                    {isHtml ? <FileCode2 className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                                </span>
                                <span className="text-[13.5px] font-semibold text-slate-900 truncate">
                                    {filename}
                                </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => void handleDownload()}
                                    aria-label="下载文件"
                                    title="下载文件"
                                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-700 flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                                >
                                    <Download className="w-4 h-4" />
                                </button>
                                <button
                                    type="button"
                                    onClick={onClose}
                                    aria-label="关闭预览"
                                    title="关闭"
                                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-700 flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* 预览内容区 */}
                    <div className="flex-1 min-h-0 bg-white overflow-hidden flex flex-col">
                        {loading ? (
                            <div className="flex-1 flex items-center justify-center gap-2 text-slate-400 text-[13px]">
                                <Loader2 className="w-4 h-4 animate-spin" />
                                <span>加载预览中...</span>
                            </div>
                        ) : error ? (
                            <div className="flex-1 flex flex-col items-center justify-center px-6 text-center gap-3">
                                <p className="text-[13px] text-slate-500">{error}</p>
                                <button
                                    type="button"
                                    onClick={() => void handleDownload()}
                                    className="px-4 py-2 rounded-full bg-[#3b93f7] text-white text-[13px] font-medium cursor-pointer"
                                >
                                    下载文件
                                </button>
                            </div>
                        ) : isHtml && textContent !== null ? (
                            <iframe
                                title={filename}
                                sandbox="allow-scripts allow-forms"
                                srcDoc={textContent}
                                className="w-full flex-1 border-0 bg-white"
                            />
                        ) : textContent !== null ? (
                            <div className="flex-1 overflow-y-auto px-4 py-4">
                                <pre
                                    className={`m-0 whitespace-pre-wrap break-words text-[13.5px] leading-[1.7] text-slate-800 ${
                                        isCode ? "font-mono text-[12.5px] bg-slate-50 rounded-xl p-3" : "font-sans"
                                    }`}
                                >
                                    {textContent}
                                </pre>
                            </div>
                        ) : (
                            <div className="flex-1 flex flex-col items-center justify-center px-6 text-center gap-3">
                                <FileText className="w-10 h-10 text-slate-300" />
                                <p className="text-[13.5px] font-medium text-slate-700 break-all">{filename}</p>
                                <p className="text-[12px] text-slate-400">此文件类型不支持在线预览</p>
                                <button
                                    type="button"
                                    onClick={() => void handleDownload()}
                                    className="px-4 py-2 rounded-full bg-[#3b93f7] text-white text-[13px] font-medium cursor-pointer"
                                >
                                    下载文件
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
