"use client";

import { useState, useEffect, useCallback, useRef, useMemo, memo, useId } from "react";
import { findCustomStickerByName, resolveCustomStickerUrl } from "@/lib/custom-sticker-storage";
import { isMediaStoreRef, loadMediaObjectUrl } from "@/lib/media-cache-storage";
import { getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";
import { addChatContact, ChatMessage, createOrGetSession, loadChatAppSettings, resolveMeetingInviteCardConfig, updateMessageMediaStatus, updateMessageMediaData } from "@/lib/chat-storage";
import { createNpcFromContactCard, ensureRichNpcFromContactCard, resolveContactCard } from "@/lib/contact-card";
import { CHAT_OPEN_SESSION_EVENT, dispatchOpenAddContact } from "@/lib/chat-notification-events";
import { MediaPreviewOverlay } from "@/components/chat/media-preview-overlay";
import { FilePreviewModal } from "@/components/chat/file-preview-modal";
import { findStickerByName } from "@/lib/sticker-data";
import { splitBilingualText } from "@/lib/bilingual-text";
import { isInvisibleOrWhitespaceOnly } from "@/lib/rich-message-parser";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import { createPortal } from "react-dom";
import { Blocks, Maximize2, ReceiptText } from "lucide-react";
import { retryChatGeneratedImage } from "@/lib/generated-image-retry";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import { anchorGeneratedCss, isHostDocumentHtml, scopeGeneratedCss } from "@/lib/css-scoper";

interface MessageBubbleProps {
    msg: ChatMessage;
    onUpdate?: (updated: ChatMessage) => void;
    charName?: string;
    userName?: string;
    onShowDetail?: (msg: ChatMessage) => void;
    characterId?: string;
    onMusicPlay?: (title: string, artist?: string) => void;
    onActionSelect?: (text: string) => void;
    onMeetingInviteAction?: (msg: ChatMessage, action: "accept" | "decline") => void;
    onFriendRequestAction?: (msg: ChatMessage, action: "accept" | "decline") => void;
    displayContent?: string;
    defaultTranslationExpanded?: boolean;
}

/**
 * Renders a message bubble based on its mediaType.
 * Falls back to ReactMarkdown for plain text messages.
 */
export const MessageBubble = memo(function MessageBubble({ msg, onUpdate, charName, userName, onShowDetail, characterId, onMusicPlay, onActionSelect, onMeetingInviteAction, onFriendRequestAction, displayContent, defaultTranslationExpanded = false }: MessageBubbleProps) {
    switch (msg.mediaType) {
        case "red_packet":
            return <RedPacketBubble msg={msg} userName={userName} onShowDetail={onShowDetail} />;
        case "transfer":
            return <TransferBubble msg={msg} onShowDetail={onShowDetail} />;
        case "gift":
            return <GiftBubble msg={msg} />;
        case "contact_card":
            return <ContactCardBubble msg={msg} characterId={characterId} />;
        case "payment_request":
            return <PaymentRequestBubble msg={msg} charName={charName} userName={userName} onShowDetail={onShowDetail} />;
        case "app_card":
            return <AppCardBubble msg={msg} characterId={characterId} characterName={msg.senderName || charName} />;
        case "image":
            return <ImageBubble msg={msg} onUpdate={onUpdate} characterId={characterId} />;
        case "location":
            return <LocationBubble msg={msg} />;
        case "poke":
            return <PokeBubble msg={msg} charName={charName} userName={userName} />;
        case "sticker":
            return <StickerBubble msg={msg} characterId={characterId} />;
        case "dice":
            return <DiceBubble msg={msg} />;
        case "quote":
            return <QuoteBubble msg={msg} displayContent={displayContent} defaultTranslationExpanded={defaultTranslationExpanded} />;
        case "music_share":
            return <MusicShareBubble msg={msg} onPlay={onMusicPlay} />;
        case "media_file":
            return <MediaFileBubble msg={msg} onUpdate={onUpdate} characterId={characterId} />;
        case "xiaohongshu_note_share":
            return <XiaohongshuShareBubble msg={msg} />;
        case "audio":
            return <VoiceMessageBubble msg={msg} characterId={characterId} onUpdate={onUpdate} />;
        case "meeting_invite":
            return <MeetingInviteBubble msg={msg} charName={charName} onAction={onMeetingInviteAction} />;
        case "friend_request":
            return <FriendRequestBubble msg={msg} charName={charName} onAction={onFriendRequestAction} />;
        default: {
                // 已卸载的插件只展示旧消息占位，不执行插件代码。
            if (msg.mediaType?.startsWith("plugin:")) {
                    return (
                        <div className="bubble bubble-text opacity-60">
                            <span className="ts-12">[插件消息：{msg.mediaType.slice("plugin:".length)}]（对应插件未启用）</span>
                        </div>
                    );
            }
            return <TextBubble content={displayContent ?? msg.content} onActionSelect={onActionSelect} defaultTranslationExpanded={defaultTranslationExpanded} manualTranslation={msg.mediaData?.manualTranslation} />;
        }
    }
}, (prev, next) => {
    // Skip function props (onUpdate, onShowDetail) — they're inline and always new
    if (prev.msg !== next.msg) {
        if (prev.msg.id !== next.msg.id) return false;
        if (prev.msg.content !== next.msg.content) return false;
        if (prev.msg.mediaType !== next.msg.mediaType) return false;
        if (prev.msg.isRetracted !== next.msg.isRetracted) return false;
        if (prev.msg.isTyping !== next.msg.isTyping) return false;
        if (prev.msg.mediaData?.status !== next.msg.mediaData?.status) return false;
        if (prev.msg.mediaData?.label !== next.msg.mediaData?.label) return false;
        if (prev.msg.mediaData?.claimedBy?.length !== next.msg.mediaData?.claimedBy?.length) return false;
        if (prev.msg.mediaData?.appName !== next.msg.mediaData?.appName) return false;
        if (prev.msg.mediaData?.appCardTitle !== next.msg.mediaData?.appCardTitle) return false;
        if (prev.msg.mediaData?.appCardBody !== next.msg.mediaData?.appCardBody) return false;
        if (prev.msg.mediaData?.appCardLayout !== next.msg.mediaData?.appCardLayout) return false;
        if (prev.msg.mediaData?.imageGenerationPrompt !== next.msg.mediaData?.imageGenerationPrompt) return false;
        if (prev.msg.mediaData?.imageGenerationStatus !== next.msg.mediaData?.imageGenerationStatus) return false;
        if (prev.msg.mediaData?.imageGenerationError !== next.msg.mediaData?.imageGenerationError) return false;
        if (prev.msg.mediaData?.manualTranslation !== next.msg.mediaData?.manualTranslation) return false;
        if (prev.msg.mediaData?.meetingInviteStatus !== next.msg.mediaData?.meetingInviteStatus) return false;
        if (prev.msg.mediaData?.friendRequestStatus !== next.msg.mediaData?.friendRequestStatus) return false;
        if (prev.msg.mediaUrl !== next.msg.mediaUrl) return false;
    }
    if (prev.charName !== next.charName) return false;
    if (prev.userName !== next.userName) return false;
    if (prev.characterId !== next.characterId) return false;
    if (prev.displayContent !== next.displayContent) return false;
    if (prev.defaultTranslationExpanded !== next.defaultTranslationExpanded) return false;
    return true;
});

function MeetingInviteBubble({
    msg,
    charName,
    onAction,
}: {
    msg: ChatMessage;
    charName?: string;
    onAction?: (msg: ChatMessage, action: "accept" | "decline") => void;
}) {
    const status = msg.mediaData?.meetingInviteStatus || "pending";
    const resolvedLabel = status === "accepted" ? "已同意，正在进入见面剧情" : "已选择不见面";
    const config = resolveMeetingInviteCardConfig(loadChatAppSettings());
    const inviter = msg.mediaData?.meetingInviteCharacterName || charName || "他";
    const raw = [
        `邀请人=${inviter}`,
        `标题=${inviter}想邀请你见面，是否同意？`,
        "说明=同意后会自动建立新的剧情分线，并从这次见面开始。",
        `状态=${status}`,
    ].join("\n");
    if (config.mode === "custom" && config.renderHtml.trim()) {
        return (
            <section className="meeting-invite-custom-card" style={{ width: 250, maxWidth: "72vw" }}>
                <CustomStatusFrame
                    html={config.renderHtml}
                    raw={raw}
                    kind="meeting"
                    title="邀请见面卡片"
                    onAction={(action) => onAction?.(msg, action)}
                />
            </section>
        );
    }
    return (
        <section className="meeting-invite-card" data-status={status}>
            <style>{`.meeting-invite-card{width:250px;max-width:72vw;padding:16px;border-radius:16px;background:linear-gradient(145deg,#fffaf2,#fff);border:1px solid rgba(160,120,76,.18);box-shadow:0 8px 24px rgba(82,58,34,.10);color:#47382d}.meeting-invite-eyebrow{font-size:11px;letter-spacing:.16em;opacity:.56;margin-bottom:8px}.meeting-invite-title{display:block;font-size:15px;line-height:1.45}.meeting-invite-desc{margin:7px 0 14px;font-size:12px;opacity:.65}.meeting-invite-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}.meeting-invite-actions button{border-radius:10px;padding:9px 8px}.meeting-invite-decline{border:1px solid rgba(71,56,45,.16);background:rgba(255,255,255,.72);color:inherit}.meeting-invite-accept{border:0;background:#4b4038;color:#fff}.meeting-invite-result{padding-top:3px;font-size:12px;opacity:.72}`}</style>
            <div className="meeting-invite-eyebrow">OFFLINE INVITATION</div>
            <strong className="meeting-invite-title">{charName || "他"}想邀请你见面，是否同意？</strong>
            <p className="meeting-invite-desc">同意后会自动建立新的剧情分线，并从这次见面开始。</p>
            {status === "pending" ? (
                <div className="meeting-invite-actions">
                    <button type="button" className="meeting-invite-decline" onClick={() => onAction?.(msg, "decline")}>不同意（不要见面）</button>
                    <button type="button" className="meeting-invite-accept" onClick={() => onAction?.(msg, "accept")}>同意</button>
                </div>
            ) : (
                <div className="meeting-invite-result">{resolvedLabel}</div>
            )}
        </section>
    );
}

function FriendRequestBubble({
    msg,
    charName,
    onAction,
}: {
    msg: ChatMessage;
    charName?: string;
    onAction?: (msg: ChatMessage, action: "accept" | "decline") => void;
}) {
    const status = msg.mediaData?.friendRequestStatus || "pending";
    const label = (msg.mediaData?.label || "").trim();
    return (
        <section className="friend-request-card" data-status={status}>
            <style>{`.friend-request-card{width:250px;max-width:72vw;padding:16px;border-radius:16px;background:linear-gradient(145deg,#f2f7ff,#fff);border:1px solid rgba(76,110,160,.18);box-shadow:0 8px 24px rgba(34,58,82,.10);color:#2d3a47}.friend-request-eyebrow{font-size:11px;letter-spacing:.16em;opacity:.56;margin-bottom:8px}.friend-request-title{display:block;font-size:15px;line-height:1.45}.friend-request-msg{margin:7px 0 14px;font-size:13px;opacity:.78;line-height:1.5}.friend-request-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}.friend-request-actions button{border-radius:10px;padding:9px 8px}.friend-request-decline{border:1px solid rgba(45,58,71,.16);background:rgba(255,255,255,.72);color:inherit}.friend-request-accept{border:0;background:#2f5f9e;color:#fff}.friend-request-result{padding-top:3px;font-size:12px;opacity:.72}`}</style>
            <div className="friend-request-eyebrow">FRIEND REQUEST</div>
            <strong className="friend-request-title">{charName || "TA"}请求添加你为好友</strong>
            {label && <p className="friend-request-msg">{label}</p>}
            {status === "pending" ? (
                <div className="friend-request-actions">
                    <button type="button" className="friend-request-decline" onClick={() => onAction?.(msg, "decline")}>忽略</button>
                    <button type="button" className="friend-request-accept" onClick={() => onAction?.(msg, "accept")}>接受</button>
                </div>
            ) : (
                <div className="friend-request-result">{status === "accepted" ? "已接受，你们可以正常聊天了" : "已忽略"}</div>
            )}
        </section>
    );
}

// ── Text Bubble (default) ─────────────────────────────

function extractStyles(text: string): { styles: string; body: string } {
    const styleBlocks: string[] = [];
    let body = text.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css: string) => {
        styleBlocks.push(css);
        return "";
    });
    // A leftover opening tag would let rehype inject a stylesheet into the phone page.
    body = body.replace(/<style\b[^>]*>/gi, "").replace(/<\/style>/gi, "");
    return { styles: styleBlocks.join("\n"), body };
}

/** Split text into markdown segments and ```html blocks */
function splitChatContent(text: string): { type: "md" | "html"; content: string }[] {
    const segments: { type: "md" | "html"; content: string }[] = [];
    const rx = /```html\s*\n([\s\S]*?)```/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rx.exec(text)) !== null) {
        const before = text.slice(lastIndex, match.index).trim();
        if (before) segments.push({ type: "md", content: before });
        const html = match[1].trim();
        if (html) segments.push({ type: "html", content: html });
        lastIndex = match.index + match[0].length;
    }
    const remaining = text.slice(lastIndex).trim();
    if (remaining) segments.push({ type: "md", content: remaining });
    return segments;
}

export function normalizeTextBubbleContent(content: string): string {
    const cleaned = content
        .replace(/\[音乐(?:分享)?(?:[：:][^\]]*)?\]/g, "")
        .replace(/\[[^\]]+拍了拍[^\]]+\]/g, "")
        .replace(/\[[^\]]*?(?:获取指令|获取工具)[:：][^\]]*\]/g, "")
        .replace(/\[[^\]]*?(?:执行动作|工具调用)[:：][^\]]*?[（(][\s\S]*?[)）]\]/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    // 只剩零宽字符/BOM 等不可见内容时按空处理，否则会渲染出一个空气泡
    //（也让历史脏数据在显示层直接被隐藏）
    return isInvisibleOrWhitespaceOnly(cleaned) ? "" : cleaned;
}

export function isStandaloneHtmlPreviewContent(content: string): boolean {
    const cleaned = normalizeTextBubbleContent(content);
    if (!cleaned) return false;

    const strippedCodeBlocks = cleaned.replace(/```[\s\S]*?```/g, "").replace(/`[^`]+`/g, "");
    if (isHostDocumentHtml(strippedCodeBlocks)) return true;

    const segments = splitChatContent(cleaned);
    return segments.length === 1 && segments[0].type === "html";
}

/** Full-screen iframe modal for interactive HTML content */
function HtmlFullscreenModal({ html, onClose, onActionSelect }: { html: string; onClose: () => void; onActionSelect?: (text: string) => void }) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

    useEffect(() => {
        setPortalTarget(document.querySelector<HTMLElement>(".phone-shell"));
    }, []);

    const srcDoc = useMemo(() => {
        // Inject: action communication only — let AI's HTML render as-is
        const inject = `<script>(function(){
            document.addEventListener("click",function(e){
                var t=e.target.closest("[data-action]");
                if(t){e.preventDefault();window.parent.postMessage({type:"_chat_action",text:t.getAttribute("data-action")},"*");return}
                var target=e.target;
                var interactive=target.closest("a,button,input,textarea,select,summary,label,[role='button']");
                var rect=target.getBoundingClientRect&&target.getBoundingClientRect();
                var backdrop=rect&&rect.width>=window.innerWidth*0.9&&rect.height>=window.innerHeight*0.9;
                if(!interactive&&(target===document.body||target===document.documentElement||backdrop)){
                    window.parent.postMessage({type:"_chat_close"},"*");
                }
            },true);
        })();<\/script>`;
        let h = html;
        if (h.includes("</body>")) h = h.replace("</body>", inject + "</body>");
        else h = h + inject;
        return h;
    }, [html]);

    useEffect(() => {
        const handler = (e: MessageEvent) => {
            if (!e.data || typeof e.data !== "object") return;
            if (iframeRef.current && e.source !== iframeRef.current.contentWindow) return;
            if (e.data.type === "_chat_action" && typeof e.data.text === "string") {
                onActionSelect?.(e.data.text);
            }
            if (e.data.type === "_chat_close") {
                onClose();
            }
        };
        window.addEventListener("message", handler);
        return () => window.removeEventListener("message", handler);
    }, [onActionSelect, onClose]);

    if (!portalTarget) return null;

    return createPortal(
        <div className="chat-html-overlay" onClick={onClose}>
            <iframe
                ref={iframeRef}
                srcDoc={srcDoc}
                onClick={(e) => e.stopPropagation()}
            />
        </div>,
        portalTarget
    );
}

function buildChatHtmlDocument(html: string, inline = false): string {
    const action = `document.addEventListener("click",function(e){
                var t=e.target.closest("[data-action]");
                if(t){e.preventDefault();window.parent.postMessage({type:"_chat_action",text:t.getAttribute("data-action")},"*")}
            },true);`;
    // 只量 body，绝不掺 documentElement.scrollHeight：后者至少等于 iframe 视口高，
    // 而视口高就是父层刚设下去的 iframe 高度——量到的是自己，于是高度只涨不缩，
    // 内容收起后卡片底下会留一大片空白。body 的高度是内容撑出来的，可涨可缩。
    const resize = inline ? `
            var n=0;
            var send=function(){
                if(n>=12)return;
                n++;
                var b=document.body;
                if(!b)return;
                var h=Math.max(Math.ceil(b.getBoundingClientRect().height),b.scrollHeight||0,80);
                window.parent.postMessage({type:"_chat_inline_html_resize",h:h},"*");
            };
            window.addEventListener("load",send);
            if(window.ResizeObserver&&document.body){new ResizeObserver(function(){n=0;send();}).observe(document.body);}
            document.addEventListener("toggle",function(){n=0;setTimeout(send,50);},true);
            setTimeout(send,300);
            setTimeout(send,1200);
            setTimeout(send,2500);` : "";
    const inject = `<script>(function(){${action}${resize}})();<\/script>`;
    if (html.includes("</body>")) return html.replace("</body>", inject + "</body>");
    return html + inject;
}

type ChatHtmlFrameVariant = "default" | "offline";

function ChatHtmlInlineFrame({
    html,
    onActionSelect,
    variant = "default",
}: {
    html: string;
    onActionSelect?: (text: string) => void;
    variant?: ChatHtmlFrameVariant;
}) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(240);
    const [expanded, setExpanded] = useState(false);
    const allowFullscreen = variant !== "offline";
    const srcDoc = useMemo(() => buildChatHtmlDocument(html, true), [html]);

    useEffect(() => {
        setHeight(240);
    }, [srcDoc]);

    useEffect(() => {
        const handler = (e: MessageEvent) => {
            if (!e.data || typeof e.data !== "object") return;
            if (iframeRef.current && e.source !== iframeRef.current.contentWindow) return;
            if (e.data.type === "_chat_inline_html_resize" && typeof e.data.h === "number") {
                setHeight(Math.max(80, Math.ceil(e.data.h)));
            }
            if (e.data.type === "_chat_action" && typeof e.data.text === "string") {
                onActionSelect?.(e.data.text);
            }
        };
        window.addEventListener("message", handler);
        return () => window.removeEventListener("message", handler);
    }, [onActionSelect]);

    return (
        <div className="chat-html-inline" data-chat-html-inline="" data-variant={variant}>
            <iframe
                ref={iframeRef}
                className="chat-html-inline-frame"
                srcDoc={srcDoc}
                title="AI 生成互动内容"
                style={{ height }}
            />
            {allowFullscreen ? (
                <button
                    type="button"
                    className="chat-html-inline-expand"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                        e.stopPropagation();
                        setExpanded(true);
                    }}
                    aria-label="全屏查看"
                    title="全屏查看"
                >
                    <Maximize2 size={14} aria-hidden="true" />
                </button>
            ) : null}
            {allowFullscreen && expanded && (
                <HtmlFullscreenModal
                    html={html}
                    onClose={() => setExpanded(false)}
                    onActionSelect={onActionSelect}
                />
            )}
        </div>
    );
}

/** Inline renderer for ```html blocks, with a fullscreen escape hatch. */
function HtmlPreviewCard({
    html,
    onActionSelect,
    htmlFrameVariant,
}: {
    html: string;
    onActionSelect?: (text: string) => void;
    htmlFrameVariant?: ChatHtmlFrameVariant;
}) {
    return <ChatHtmlInlineFrame html={html} onActionSelect={onActionSelect} variant={htmlFrameVariant} />;
}

function mapMarkdownOutsideCode(text: string, mapper: (segment: string) => string): string {
    const parts = text.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
    return parts.map(part => part.startsWith("`") ? part : mapper(part)).join("");
}

/**
 * 浏览器无法直接打开的支付类 scheme（微信 Native 扫码付、支付宝等）。
 * 保持历史气泡的过滤规则，不再构造已移除的钱包卡片。
 */
const PAY_SCHEME_RE = /(?:weixin|wechat|alipays|alipay):\/\/[^\s<>"'`)\]，。！？、；]+/gi;

function stripPaySchemeUrls(text: string): string {
    // 连同包裹的反引号（行内代码）一起剥掉，避免残留 ``
    return text
        .replace(/`*\s*(?:weixin|wechat|alipays|alipay):\/\/[^\s<>"'`)\]，。！？、；]+\s*`*/gi, "")
        .replace(/[ \t]{2,}/g, " ");
}

/**
 * 台词包裹：渲染前把引号内的对话包进 <q> 标签，
 * 让自定义 CSS 可以用 `q { ... }` 单独给台词上样式。
 * - 只处理代码块/行内代码之外的文本
 * - 跳过 HTML 标签内部，避免命中属性里的引号
 * - 支持中文弯引号 “…”、直角引号 「…」、英文直引号 "…"（同一行内成对才包）
 * - 默认无视觉变化（chat.css 已关掉 q 的浏览器默认引号），仅当用户 CSS 写了 q {} 才生效
 */
function wrapQuotedDialogue(text: string): string {
    return mapMarkdownOutsideCode(text, segment =>
        segment.split(/(<[^>]*>)/g).map(part => {
            if (part.startsWith("<")) return part;
            return part
                .replace(/“([^”\n]+)”/g, "<q>“$1”</q>")
                .replace(/「([^」\n]+)」/g, "<q>「$1」</q>")
                .replace(/"([^"\n]+)"/g, "<q>\"$1\"</q>");
        }).join(""),
    );
}

function linkifyBareUrls(text: string): string {
    return mapMarkdownOutsideCode(text, segment => {
        const normalized = segment.replace(
            /https?:\/\/[^\s<>"'`]+(?:\s*[?&]\s*[^\s<>"'`]+)*/g,
            match => match.replace(/\s+/g, ""),
        );
        return normalized.replace(/https?:\/\/[^\s<>"'`()[\]]+/g, (url, offset, source) => {
            const prev = source[offset - 1];
            if (prev === "[" || prev === "(" || prev === "<" || prev === "=" || prev === "\"" || prev === "'") return url;

            const trailing = url.match(/[),.;!?，。！？、]+$/)?.[0] || "";
            const href = trailing ? url.slice(0, -trailing.length) : url;
            return `[${href}](${href})${trailing}`;
        });
    });
}

const MARKDOWN_COMPONENTS = {
    p: ({ node, className, ...props }: any) => (
        <div
            className={["chat-markdown-paragraph", className].filter(Boolean).join(" ")}
            {...props}
        />
    ),
    li: ({ node, ...props }: any) => <li {...props} />,
    blockquote: ({ node, ...props }: any) => <blockquote {...props} />,
    table: ({ node, ...props }: any) => (
        <div className="chat-markdown-table-wrap">
            <table {...props} />
        </div>
    ),
    a: ({ node, ...props }: any) => <a className="chat-markdown-link" target="_blank" rel="noreferrer" {...props} />,
    user: ({ node, ...props }: any) => <span className="rm-user" {...props} />,
    prologue: ({ node, ...props }: any) => <div className="rm-prologue" {...props} />,
    profile: ({ node, ...props }: any) => <div className="rm-profile" {...props} />,
    branches: ({ node, ...props }: any) => <div className="rm-branches" {...props} />,
    content: ({ node, ...props }: any) => <div className="rm-content" {...props} />,
    // Closed <style> blocks are extracted and scoped. Anything rehype still
    // parses as a style element must not land in the host document.
    style: () => null,
    link: ({ node, rel, ...props }: any) => {
        if (typeof rel === "string" && /(^|\s)stylesheet(\s|$)/i.test(rel)) return null;
        return <link rel={rel} {...props} />;
    },
} as any;

// ── 文本预处理结果缓存 ──
// normalizeTextBubbleContent → splitChatContent →
// extractStyles → wrapQuotedDialogue/linkifyBareUrls/stripPaySchemeUrls 整条链
// 都是 content 的纯函数。气泡重渲染/重挂载（滚动窗口、投影重建）时反复跑这条链
// 是长会话里掉帧的一块来源。模块级 LRU（300 条）按 content 原文缓存全部派生结果。
type PreparedMdSegment =
    | { type: "html"; content: string }
    | { type: "md"; styles: string; mdContent: string };

type PreparedMarkdown = {
    cleaned: string;
    /** 整段是未包裹的富 HTML → 直接走 HtmlPreviewCard */
    htmlPreviewOnly: boolean;
    /** null = 纯 markdown 用 simple*；非 null = 逐段已预处理 */
    segments: PreparedMdSegment[] | null;
    simpleStyles: string;
    simpleMd: string;
};

const MD_PREP_CACHE_LIMIT = 300;
const mdPrepCache = new Map<string, PreparedMarkdown | null>();

function prepareMarkdownContent(content: string): PreparedMarkdown | null {
    const hit = mdPrepCache.get(content);
    if (hit !== undefined) {
        mdPrepCache.delete(content);
        mdPrepCache.set(content, hit); // LRU touch
        return hit;
    }
    const prepared = prepareMarkdownContentUncached(content);
    if (mdPrepCache.size >= MD_PREP_CACHE_LIMIT) {
        const oldest = mdPrepCache.keys().next().value;
        if (oldest !== undefined) mdPrepCache.delete(oldest);
    }
    mdPrepCache.set(content, prepared);
    return prepared;
}

function prepareMarkdownContentUncached(content: string): PreparedMarkdown | null {
    const cleaned = normalizeTextBubbleContent(content);
    if (!cleaned) return null;

    const strippedCodeBlocks = cleaned.replace(/```[\s\S]*?```/g, "").replace(/`[^`]+`/g, "");
    if (isHostDocumentHtml(strippedCodeBlocks)) {
        return { cleaned, htmlPreviewOnly: true, segments: null, simpleStyles: "", simpleMd: "" };
    }

    const segments = splitChatContent(cleaned);
    const hasHtmlBlocks = segments.some(s => s.type === "html");

    if (!hasHtmlBlocks) {
        const { styles, body } = extractStyles(cleaned);
        const safeBody = mapMarkdownOutsideCode(body, anchorGeneratedCss);
        const simpleMd = wrapQuotedDialogue(linkifyBareUrls(stripPaySchemeUrls(safeBody.trim())));
        if (!simpleMd && !styles && !cleaned.match(PAY_SCHEME_RE)) return null;
        return { cleaned, htmlPreviewOnly: false, segments: null, simpleStyles: styles, simpleMd };
    }

    const preparedSegs: PreparedMdSegment[] = segments.map(seg => {
        if (seg.type === "html") return { type: "html", content: seg.content };
        const { styles, body } = extractStyles(seg.content);
        const safeBody = mapMarkdownOutsideCode(body, anchorGeneratedCss);
        return { type: "md", styles, mdContent: wrapQuotedDialogue(linkifyBareUrls(stripPaySchemeUrls(safeBody.trim()))) };
    });
    return { cleaned, htmlPreviewOnly: false, segments: preparedSegs, simpleStyles: "", simpleMd: "" };
}

function MarkdownTextContent({
    content,
    onActionSelect,
    htmlFrameVariant,
}: {
    content: string;
    onActionSelect?: (text: string) => void;
    htmlFrameVariant?: ChatHtmlFrameVariant;
}) {
    const containerRef = useRef<HTMLDivElement>(null);
    const reactId = useId();
    const scopeClass = `chat-bubble-css-${reactId.replace(/[^A-Za-z0-9_-]/g, "")}`;
    const scopeSelector = `.${scopeClass}`;

    // Action delegate for data-action clicks in inline HTML
    useEffect(() => {
        if (!onActionSelect) return;
        const el = containerRef.current;
        if (!el) return;
        const handler = (e: MouseEvent) => {
            const target = (e.target as HTMLElement).closest("[data-action]");
            if (target) {
                e.preventDefault();
                e.stopPropagation();
                const action = target.getAttribute("data-action");
                if (action) onActionSelect(action);
            }
        };
        el.addEventListener("click", handler, true);
        return () => el.removeEventListener("click", handler, true);
    }, [onActionSelect]);

    const prepared = prepareMarkdownContent(content);
    if (!prepared) return null;
    const { cleaned } = prepared;

    if (prepared.htmlPreviewOnly) {
        return <HtmlPreviewCard html={cleaned} onActionSelect={onActionSelect} htmlFrameVariant={htmlFrameVariant} />;
    }

    if (!prepared.segments) {
        const scopedStyles = prepared.simpleStyles ? scopeGeneratedCss(prepared.simpleStyles, scopeSelector) : "";
        return (
            <div className={`chat-markdown hide-scrollbar break-words ${scopeClass}`} ref={containerRef}>
                {scopedStyles && <style dangerouslySetInnerHTML={{ __html: scopedStyles }} />}
                {prepared.simpleMd && (
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} rehypePlugins={[rehypeRaw]} components={MARKDOWN_COMPONENTS}>
                        {prepared.simpleMd}
                    </ReactMarkdown>
                )}
            </div>
        );
    }

    // Mixed path: markdown + html blocks
    return (
        <div className={`chat-markdown hide-scrollbar break-words ${scopeClass}`} ref={containerRef}>
            {prepared.segments.map((seg, i) => {
                if (seg.type === "html") {
                    return <HtmlPreviewCard key={`html-${i}`} html={seg.content} onActionSelect={onActionSelect} htmlFrameVariant={htmlFrameVariant} />;
                }
                const scopedStyles = seg.styles ? scopeGeneratedCss(seg.styles, scopeSelector) : "";
                return (
                    <div key={`md-${i}`}>
                        {scopedStyles && <style dangerouslySetInnerHTML={{ __html: scopedStyles }} />}
                        {seg.mdContent && (
                            <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} rehypePlugins={[rehypeRaw]} components={MARKDOWN_COMPONENTS}>
                                {seg.mdContent}
                            </ReactMarkdown>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

function PlainTextContent({ content, className }: { content: string; className?: string }) {
    return (
        <div
            className={className ?? ""}
            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word", maxWidth: "100%" }}
        >
            {content}
        </div>
    );
}

export const BilingualTextBlock = memo(function BilingualTextBlock({
    text,
    onActionSelect,
    mode = "markdown",
    className,
    defaultExpanded = false,
    htmlFrameVariant,
    manualTranslation,
}: {
    text: string;
    onActionSelect?: (text: string) => void;
    mode?: "markdown" | "plain";
    className?: string;
    defaultExpanded?: boolean;
    htmlFrameVariant?: ChatHtmlFrameVariant;
    /** 长按菜单手动翻译出的译文：模型没输出 |双语 格式时的兜底展示 */
    manualTranslation?: string;
}) {
    const bilingual = splitBilingualText(text);
    const [expanded, setExpanded] = useState(defaultExpanded || Boolean(manualTranslation));
    useEffect(() => {
        setExpanded(defaultExpanded || Boolean(manualTranslation));
    }, [text, defaultExpanded, manualTranslation]);
    const renderContent = (content: string, extraClass?: string) => {
        if (mode === "plain") return <PlainTextContent content={content} className={extraClass} />;
        return (
            <div className={extraClass}>
                <MarkdownTextContent content={content} onActionSelect={onActionSelect} htmlFrameVariant={htmlFrameVariant} />
            </div>
        );
    };

    const pair = bilingual ?? (manualTranslation?.trim() ? { original: text, translated: manualTranslation.trim() } : null);
    if (!pair) {
        return renderContent(text, className);
    }

    return (
        <div className={`chat-bilingual-block ${className ?? ""}`.trim()}>
            <div className="chat-bilingual-section">
                {renderContent(pair.original, "chat-bilingual-content")}
            </div>
            <button
                type="button"
                className="chat-bilingual-toggle"
                onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(v => !v);
                }}
                aria-expanded={expanded}
            >
                {expanded ? "收起中文" : "中文"}
            </button>
            {expanded && (
                <>
                    <div className="chat-bilingual-divider" />
                    <div className="chat-bilingual-section chat-bilingual-section-translation">
                        {renderContent(pair.translated, "chat-bilingual-content")}
                    </div>
                </>
            )}
        </div>
    );
});

function TextBubble({ content, onActionSelect, defaultTranslationExpanded = false, manualTranslation }: { content: string; onActionSelect?: (text: string) => void; defaultTranslationExpanded?: boolean; manualTranslation?: string }) {
    return <BilingualTextBlock text={content} onActionSelect={onActionSelect} mode="markdown" defaultExpanded={defaultTranslationExpanded} manualTranslation={manualTranslation} />;
}

// ── Red Packet ─────────────────────────────

function RedPacketBubble({ msg, userName, onShowDetail }: {
    msg: ChatMessage; userName?: string;
    onShowDetail?: (msg: ChatMessage) => void;
}) {
    const d = msg.mediaData;
    const isDeclined = d?.status === "declined";
    const claimedBy = d?.claimedBy || [];
    const claimedAmounts = d?.claimedAmounts || {};
    const totalRecipients = d?.count || 1;
    const allClaimed = d?.status === "opened" || claimedBy.length >= totalRecipients;
    const isDone = allClaimed || isDeclined;
    const userShare = userName ? claimedAmounts[userName] : undefined;
    const statusLabel = isDeclined
        ? "已退回"
        : allClaimed
            ? (totalRecipients > 1 ? `已领完 (${claimedBy.length}/${totalRecipients})` : "已领取")
            : (totalRecipients > 1 && claimedBy.length > 0 ? `领取红包 (${claimedBy.length}/${totalRecipients})` : "领取红包");

    return (
        <div
            className={`chat-red-packet-card w-[220px] rounded-[18px] px-3.5 py-3 cursor-pointer flex flex-col gap-1.5 ${!isDone ? "red-packet-pulse" : ""}`}
            onClick={() => onShowDetail?.(msg)}
        >
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#6e7a8a]">
                <span className="im-card-badge">¥</span>
                <span>{msg.role === "user" ? "发出红包" : "给你发红包"}</span>
            </div>
            <div className="text-[22px] font-black tracking-[-0.5px] text-[#14181f] leading-snug break-words">
                {userShare != null ? `¥${userShare.toFixed(2)}` : (d?.label || "恭喜发财，大吉大利")}
            </div>
            {userShare != null && d?.label && (
                <div className="text-[11.5px] text-[#7c8694] truncate">{d.label}</div>
            )}
            <div className={`im-card-status-btn mt-1 ${isDeclined ? "is-declined" : isDone ? "is-done" : "is-pending"}`}>
                {statusLabel}
            </div>
        </div>
    );
}

// ── Transfer ─────────────────────────────

function TransferBubble({ msg, onShowDetail }: {
    msg: ChatMessage;
    onShowDetail?: (msg: ChatMessage) => void;
}) {
    const d = msg.mediaData;
    const isReceived = d?.status === "received";
    const isDeclined = d?.status === "declined";
    const remark = d?.label && d.label !== "转账" ? d.label : "";
    const statusLabel = isDeclined ? "已退回" : isReceived ? "已收款" : (msg.role === "user" ? "待对方收款" : "待收款");

    return (
        <div
            className="chat-transfer-card w-[220px] rounded-[18px] px-3.5 py-3 cursor-pointer flex flex-col gap-1"
            onClick={() => onShowDetail?.(msg)}
        >
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#6e7a8a]">
                <span className="im-card-badge">¥</span>
                <span>{d?.recipientName ? `转给 ${d.recipientName}` : (msg.role === "user" ? "发起转账" : "给你转账")}</span>
            </div>
            <div className="text-[25px] font-black tracking-[-0.5px] text-[#14181f] leading-tight mt-0.5">
                ¥{(d?.amount ?? 0).toFixed(2)}
            </div>
            {remark && (
                <div className="text-[11.5px] text-[#7c8694] truncate">{remark}</div>
            )}
            <div className={`im-card-status-btn mt-1.5 ${isDeclined ? "is-declined" : isReceived ? "is-done" : "is-pending"}`}>
                {statusLabel}
            </div>
        </div>
    );
}

// ── Payment Request ─────────────────────────────

function PaymentRequestBubble({ msg, charName, userName, onShowDetail }: {
    msg: ChatMessage; charName?: string; userName?: string;
    onShowDetail?: (msg: ChatMessage) => void;
}) {
    const d = msg.mediaData;
    const status = d?.status;
    const isPaid = status === "paid";
    const isDeclined = status === "declined";
    const requester = msg.role === "user" ? (userName || "你") : (msg.senderName || charName || "对方");
    const amount = typeof d?.amount === "number" ? d.amount.toFixed(2) : d?.paymentRequestAmountLabel || "0.00";
    const itemsText = d?.paymentRequestItemsText || (d?.paymentRequestItems || [])
        .map(item => `${item.title}/${item.detail}/${item.priceLabel}/${item.quantityLabel}`)
        .join("; ");
    const statusText = isPaid ? "已代付" : isDeclined ? "已拒绝" : "待代付";

    return (
        <div
            className="chat-payment-request-card w-[226px] rounded-[18px] px-3.5 py-3 cursor-pointer flex flex-col gap-1"
            onClick={() => onShowDetail?.(msg)}
        >
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#6e7a8a]">
                <span className="im-card-badge">¥</span>
                <span className="truncate">{requester}发起代付</span>
            </div>
            <div className="text-[25px] font-black tracking-[-0.5px] text-[#14181f] leading-tight mt-0.5">
                ¥{amount}
            </div>
            {itemsText && (
                <div className="text-[11.5px] text-[#7c8694] line-clamp-2">{itemsText}</div>
            )}
            <div className={`im-card-status-btn mt-1.5 ${isDeclined ? "is-declined" : isPaid ? "is-done" : "is-pending"}`}>
                {statusText}
            </div>
        </div>
    );
}

// ── Custom App Card ─────────────────────────────

function AppCardBubble({ msg, characterId, characterName }: { msg: ChatMessage; characterId?: string; characterName?: string }) {
    const d = msg.mediaData;
    const appName = d?.appName || "APP";
    const layout = normalizeAppCardLayout(d?.appCardLayout);
    const title = layout.title || d?.appCardTitle || d?.label || appName;
    const subtitle = layout.subtitle;
    const body = d?.appDirectiveId
        ? (layout.body || d?.appCardBody || "")
        : (layout.body || d?.appCardBody || d?.appCardSummary || msg.content);
    const toneClass = d?.appCardTone ? ` tone-${String(d.appCardTone).replace(/[^a-z0-9_-]/gi, "")}` : "";
    const cardOpenDisabled = layout.openDisabled || (layout.actions.length > 0 && layout.actions.every(action => action.disabled));
    const style = {
        ...(layout.accentColor ? { "--chat-app-card-accent": layout.accentColor } : {}),
        ...(layout.background ? { "--chat-app-card-bg": layout.background } : {}),
    } as React.CSSProperties;
    // Legacy custom-app runner has been retired; historical app_card messages remain readable
    // in chat history without dispatching dead `custom_app:*` launchContext events.
    const openApp = () => {
        if (cardOpenDisabled) return;
    };

    if (layout.html) {
        return (
            <div className={`chat-app-custom-card${toneClass}`} data-disabled={cardOpenDisabled || undefined} style={style} onClick={openApp}>
                <iframe
                    title={title}
                    className="chat-app-custom-card-frame"
                    sandbox=""
                    style={{ height: layout.height }}
                    srcDoc={buildAppCardSrcDoc(layout.html)}
                />
            </div>
        );
    }

    return (
        <div className={`chat-app-card${toneClass}`} data-disabled={cardOpenDisabled || undefined} style={style} onClick={openApp}>
            <div className="chat-app-card-head">
                <span className="chat-app-card-icon" aria-hidden>
                    <Blocks size={18} strokeWidth={2} />
                </span>
                <span className="chat-app-card-name">{layout.appLabel || appName}</span>
                {layout.status ? <span className="chat-app-card-status">{layout.status}</span> : null}
            </div>
            {layout.image ? <img decoding="async" className="chat-app-card-image" src={layout.image} alt="" /> : null}
            <div className="chat-app-card-title">{title}</div>
            {subtitle ? <div className="chat-app-card-subtitle">{subtitle}</div> : null}
            {body ? <div className="chat-app-card-body">{body}</div> : null}
            {layout.sections.length > 0 ? (
                <div className="chat-app-card-sections">
                    {layout.sections.map((section, index) => (
                        <div className="chat-app-card-section" key={`${section.title || "section"}-${index}`}>
                            {section.title ? <div className="chat-app-card-section-title">{section.title}</div> : null}
                            {section.text ? <div className="chat-app-card-section-text">{section.text}</div> : null}
                            {section.rows.length > 0 ? (
                                <div className="chat-app-card-rows">
                                    {section.rows.map((row, rowIndex) => (
                                        <div className="chat-app-card-row" key={`${row.label}-${rowIndex}`}>
                                            <span>{row.label}</span>
                                            <strong>{row.value}</strong>
                                        </div>
                                    ))}
                                </div>
                            ) : null}
                            {section.chips.length > 0 ? (
                                <div className="chat-app-card-chips">
                                    {section.chips.map((chip, chipIndex) => <span key={`${chip}-${chipIndex}`}>{chip}</span>)}
                                </div>
                            ) : null}
                        </div>
                    ))}
                </div>
            ) : null}
            {layout.actions.length > 0 ? (
                <div className="chat-app-card-actions">
                    {layout.actions.map((action, index) => (
                        <button
                            type="button"
                            key={`${action.label}-${index}`}
                            data-style={action.style || "default"}
                            disabled={action.disabled}
                            onClick={(event) => {
                                event.stopPropagation();
                                if (action.disabled) return;
                                openApp();
                            }}
                        >
                            {action.label}
                        </button>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

type NormalizedAppCardLayout = {
    appLabel: string;
    title: string;
    subtitle: string;
    body: string;
    html: string;
    height: number;
    status: string;
    image: string;
    accentColor: string;
    background: string;
    openDisabled: boolean;
    sections: Array<{
        title: string;
        text: string;
        rows: Array<{ label: string; value: string }>;
        chips: string[];
    }>;
    actions: Array<{ label: string; style: string; disabled: boolean }>;
};

function cardRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function cardText(value: unknown, max = 240): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, max);
}

function cardTextArray(value: unknown, maxItems = 6): string[] {
    if (!Array.isArray(value)) return [];
    return value.map(item => cardText(item, 80)).filter(Boolean).slice(0, maxItems);
}

function cardNumber(value: unknown, fallback: number, min: number, max: number): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.round(parsed)));
}

function stripAppCardExecutableHtml(html: string): string {
    return html
        .replace(/<script\b[\s\S]*?<\/script>/gi, "")
        .replace(/\s+on[a-z]+\s*=\s*"[^"]*"/gi, "")
        .replace(/\s+on[a-z]+\s*=\s*'[^']*'/gi, "")
        .replace(/\s+on[a-z]+\s*=\s*[^\s>]+/gi, "");
}

function buildAppCardSrcDoc(html: string): string {
    const safeHtml = stripAppCardExecutableHtml(html);
    if (/<html[\s>]/i.test(safeHtml)) return safeHtml;
    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <style>
    html,body{margin:0;padding:0;background:transparent;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}
    *{box-sizing:border-box;}
  </style>
</head>
<body>${safeHtml}</body>
</html>`;
}

function normalizeAppCardLayout(value: unknown): NormalizedAppCardLayout {
    const record = cardRecord(value);
    const sections = Array.isArray(record.sections) ? record.sections : [];
    const rows = Array.isArray(record.rows) ? [{ title: record.rowsTitle, rows: record.rows }] : [];
    const normalizedSections = [...sections, ...rows].map(item => {
        const section = cardRecord(item);
        const sectionRows = Array.isArray(section.rows) ? section.rows : [];
        return {
            title: cardText(section.title, 80),
            text: cardText(section.text ?? section.body, 500),
            rows: sectionRows.map(row => {
                const rowRecord = cardRecord(row);
                return {
                    label: cardText(rowRecord.label ?? rowRecord.name, 80),
                    value: cardText(rowRecord.value ?? rowRecord.text, 160),
                };
            }).filter(row => row.label || row.value).slice(0, 8),
            chips: cardTextArray(section.chips ?? section.tags),
        };
    }).filter(section => section.title || section.text || section.rows.length || section.chips.length).slice(0, 6);
    const actions = Array.isArray(record.actions) ? record.actions : [];
    return {
        appLabel: cardText(record.appLabel, 60),
        title: cardText(record.title, 100),
        subtitle: cardText(record.subtitle, 160),
        body: cardText(record.body ?? record.text, 1000),
        html: cardText(record.html, 20000),
        height: cardNumber(record.height ?? record.cardHeight, 220, 96, 520),
        status: cardText(record.status, 60),
        image: cardText(record.image ?? record.imageUrl, 2000),
        accentColor: cardText(record.accentColor, 40),
        background: cardText(record.background, 120),
        openDisabled: record.openDisabled === true || record.clickDisabled === true || record.disabled === true || record.clickable === false,
        sections: normalizedSections,
        actions: actions.map(item => {
            const action = cardRecord(item);
            return {
                label: cardText(action.label ?? action.text, 40),
                style: cardText(action.style, 30),
                disabled: action.disabled === true || action.enabled === false,
            };
        }).filter(action => action.label).slice(0, 3),
    };
}

// ── Contact card（推荐联系人名片） ─────────────────────────────
// 已建档的名片可添加或打开会话，未建档的历史名片仅展示。
// 名字实时按推荐人同世界解析，建档后所有同名旧名片自动可添加。

function ContactCardBubble({ msg, characterId }: { msg: ChatMessage; characterId?: string }) {
    const contactName = msg.mediaData?.contactCardName || msg.mediaData?.label || "";
    const contactIntro = msg.mediaData?.contactCardIntro || "";
    const [revision, setRevision] = useState(0);
    const [generating, setGenerating] = useState(false);

    const resolved = useMemo(
        () => (characterId && contactName ? resolveContactCard(characterId, contactName) : { character: null, isContact: false }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [characterId, contactName, revision],
    );

    // 收到未建档的新人物名片时，后台自动调用 AI 按设定生成完整 NPC 角色卡
    useEffect(() => {
        if (!characterId || !contactName || resolved.character) return;
        let cancelled = false;
        setGenerating(true);
        void ensureRichNpcFromContactCard({
            recommenderCharacterId: characterId,
            contactName,
            intro: contactIntro,
        }).finally(() => {
            if (!cancelled) {
                setGenerating(false);
                setRevision((v) => v + 1);
            }
        });
        const onReady = () => setRevision((v) => v + 1);
        window.addEventListener("contact-card-npc-ready", onReady);
        return () => {
            cancelled = true;
            window.removeEventListener("contact-card-npc-ready", onReady);
        };
    }, [characterId, contactName, contactIntro, resolved.character]);

    function handleClick(e: React.MouseEvent) {
        e.stopPropagation();
        if (!contactName) return;
        if (resolved.character && resolved.isContact) {
            const session = createOrGetSession(resolved.character.id);
            window.dispatchEvent(new CustomEvent(CHAT_OPEN_SESSION_EVENT, { detail: { sessionId: session.id } }));
            return;
        }
        if (resolved.character) {
            addChatContact(resolved.character.id);
            setRevision((v) => v + 1);
            window.dispatchEvent(new CustomEvent("global-notice", { detail: `已添加「${resolved.character.name}」为好友` }));
            return;
        }
        if (characterId && !generating) {
            const created = createNpcFromContactCard({
                recommenderCharacterId: characterId,
                contactName,
                intro: contactIntro,
            });
            if (created) {
                setRevision((v) => v + 1);
                window.dispatchEvent(new CustomEvent("global-notice", { detail: `已将「${created.name}」添加为专属 NPC` }));
            }
        }
    }

    return (
        <>
            <div className="chat-contact-card" onClick={handleClick} role="button">
                <div className="chat-contact-card-main">
                    <div className="chat-contact-card-avatar">
                        {resolved.character?.avatar
                            ? <img decoding="async" src={resolved.character.avatar} alt="" />
                            : <CharAvatarFallbackInline name={contactName} />}
                    </div>
                    <div className="chat-contact-card-info">
                        <div className="chat-contact-card-name">{contactName || "联系人"}</div>
                        <div className="chat-contact-card-sub">
                            {resolved.character
                                ? (resolved.character.briefPersona || `微信号: ${resolved.character.wechatID || resolved.character.id.slice(0, 10)}`)
                                : (generating ? "后台生成 NPC 档案中..." : (contactIntro ? contactIntro.slice(0, 26) : "点击建档为专属 NPC"))}
                        </div>
                    </div>
                    {resolved.isContact ? (
                        <span className="chat-contact-card-badge">已添加</span>
                    ) : generating ? (
                        <span className="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-500 text-[11px] font-medium shrink-0">
                            建档中
                        </span>
                    ) : (
                        <span className="px-2 py-0.5 rounded-full bg-[#3b93f7] text-white text-[11px] font-semibold shrink-0">
                            添加
                        </span>
                    )}
                </div>
                <div className="chat-contact-card-footer">个人名片</div>
            </div>
        </>
    );
}

/** 无头像时的首字占位（名片专用，避免依赖其它气泡的 fallback 组件） */
function CharAvatarFallbackInline({ name }: { name: string }) {
    return (
        <div className="chat-contact-card-avatar-fallback">
            {(name || "?").slice(0, 1)}
        </div>
    );
}

// ── Gift ─────────────────────────────

function GiftBubble({ msg }: { msg: ChatMessage }) {
    const d = msg.mediaData;
    const title = d?.giftName || d?.label || "礼物";
    const recipient = d?.recipientName;
    const merchant = d?.giftMerchantLabel || "购物订单";
    const serial = (d?.shoppingGiftId || d?.giftOrderId || msg.id || "gift")
        .replace(/[^a-z0-9]/gi, "")
        .slice(-6)
        .toUpperCase() || "GIFT01";
    const sentLabel = d?.giftSentAt
        ? new Date(d.giftSentAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "";

    return (
        <div className="chat-gift-card w-[236px] rounded-[18px] px-4 py-3.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 text-[12px] font-medium text-[#6e7a8a]">
                    <span className="im-card-badge">礼</span>
                    <span className="truncate">{merchant}</span>
                </div>
                <span className="chat-gift-card-status text-[11px] font-semibold px-2 py-0.5 shrink-0">
                    已送出
                </span>
            </div>

            <div className="text-[17px] font-bold text-[#14181f] leading-snug break-words">
                {title}
            </div>

            <div className="chat-gift-card-divider h-px my-0.5" />

            <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11.5px]">
                {recipient && <GiftInfoCell label="收礼人" value={recipient} strong />}
                <GiftInfoCell label="编号" value={`G-${serial}`} />
                <GiftInfoCell label="礼物值" value={d?.giftPriceLabel || "心意礼物"} />
                {sentLabel && <GiftInfoCell label="送出" value={sentLabel} />}
            </div>
        </div>
    );
}

function GiftInfoCell({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
    return (
        <div className="chat-gift-card-cell min-w-0">
            <div className="chat-gift-card-cell-label ts-10 text-[var(--c-icon)]">{label}</div>
            <div className={`chat-gift-card-cell-value ts-12 mt-1 leading-snug truncate ${strong ? "font-semibold text-[var(--c-text-title)]" : "text-[var(--c-text)]"}`}>
                {value}
            </div>
        </div>
    );
}

// ── Image (placeholder) ─────────────────────────────

function GeneratedImagePromptDialog({
    value,
    onChange,
    onCancel,
    onConfirm,
    busy,
    error,
}: {
    value: string;
    onChange: (value: string) => void;
    onCancel: () => void;
    onConfirm: () => void;
    busy: boolean;
    error?: string;
}) {
    return (
        <div
            className="modal-overlay"
            data-ui="modal"
            onPointerDown={e => e.stopPropagation()}
            onPointerUp={e => e.stopPropagation()}
            onPointerCancel={e => e.stopPropagation()}
            onPointerMove={e => e.stopPropagation()}
            onContextMenu={e => e.stopPropagation()}
            onClick={e => {
                e.stopPropagation();
                onCancel();
            }}
        >
            <div className="modal-dialog chat-generated-image-prompt-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                <div className="modal-header" data-ui="modal-header">
                    <h3 className="modal-title">重新生成图片</h3>
                </div>
                <div className="modal-body chat-generated-image-prompt-body" data-ui="modal-body">
                    <textarea
                        className="ui-textarea chat-generated-image-prompt-textarea"
                        value={value}
                        onChange={e => onChange(e.target.value)}
                        placeholder="输入图片提示词"
                        disabled={busy}
                    />
                    {error && <div className="chat-generated-image-retry-error">{error}</div>}
                </div>
                <div className="modal-footer" data-ui="modal-footer">
                    <button className="ui-btn ui-btn-ghost" onClick={onCancel}>取消</button>
                    <button
                        className="ui-btn ui-btn-action"
                        disabled={busy || !value.trim()}
                        onClick={onConfirm}
                    >
                        生成
                    </button>
                </div>
            </div>
        </div>
    );
}

function ImageBubble({
    msg,
    onUpdate,
    characterId,
}: {
    msg: ChatMessage;
    onUpdate?: (updated: ChatMessage) => void;
    characterId?: string;
}) {
    const d = msg.mediaData;
    const label = d?.label || "照片";
    const rawUrl = msg.mediaUrl || "";
    // 媒体维护压缩后 mediaUrl 是 media-store:// 引用，直接当 <img decoding="async" src> 会裂图，
    // 与 MediaFileBubble 相同：先解析为 object URL 再渲染。
    const [resolvedUrl, setResolvedUrl] = useState<string>(isMediaStoreRef(rawUrl) ? "" : rawUrl);
    const [refExpired, setRefExpired] = useState(false);
    const [showPromptEditor, setShowPromptEditor] = useState(false);
    const [promptDraft, setPromptDraft] = useState("");
    const [regenerating, setRegenerating] = useState(false);
    // retryError 只用于提示词弹窗内的即时校验；生成失败改用一次性弹窗，不再挂红字
    const [retryError, setRetryError] = useState("");
    const [failureNotice, setFailureNotice] = useState("");
    const isPending = d?.imageGenerationStatus === "pending";
    const canRegenerate = !isPending && Boolean(d?.label?.trim());
    const [showPreview, setShowPreview] = useState(false);

    useEffect(() => {
        if (!isMediaStoreRef(rawUrl)) {
            setResolvedUrl(rawUrl);
            setRefExpired(false);
            return;
        }
        let revokeUrl = "";
        loadMediaObjectUrl(rawUrl).then(objUrl => {
            if (objUrl) { setResolvedUrl(objUrl); revokeUrl = objUrl; }
            else setRefExpired(true);
        });
        return () => { if (revokeUrl) URL.revokeObjectURL(revokeUrl); };
    }, [rawUrl]);

    const openPromptEditor = useCallback(() => {
        setPromptDraft(d?.label?.trim() || "");
        setRetryError("");
        setShowPromptEditor(true);
    }, [d?.label]);

    const handleRetry = useCallback(() => {
        const nextDescription = promptDraft.trim();
        if (!nextDescription) {
            setRetryError("提示词不能为空");
            return;
        }
        setShowPromptEditor(false);
        setRegenerating(true);
        setRetryError("");
        retryChatGeneratedImage(msg, characterId, nextDescription)
            .then(updated => {
                onUpdate?.(updated);
            })
            .catch(error => {
                setFailureNotice(error instanceof Error ? error.message : String(error));
            })
            .finally(() => {
                setRegenerating(false);
            });
    }, [characterId, msg, onUpdate, promptDraft]);

    // 预览层与提示词对话框：图片正常/失败占位两种形态共用（操作按钮统一收在点开后的预览层里）
    const previewAndDialog = (
        <>
            {showPreview && (
                <MediaPreviewOverlay
                    imageUrl={resolvedUrl || undefined}
                    description={!resolvedUrl ? label : undefined}
                    saveFilename={resolvedUrl ? ensureExtension(label, "image") : undefined}
                    onRegenerate={canRegenerate ? () => { setShowPreview(false); openPromptEditor(); } : undefined}
                    regenerating={regenerating}
                    onClose={() => setShowPreview(false)}
                />
            )}
            {showPromptEditor && typeof document !== "undefined" && createPortal(
                <GeneratedImagePromptDialog
                    value={promptDraft}
                    onChange={setPromptDraft}
                    onConfirm={handleRetry}
                    onCancel={() => setShowPromptEditor(false)}
                    busy={regenerating}
                    error={retryError}
                />,
                document.body,
            )}
            {failureNotice && (
                <GeneratedImageErrorDialog message={failureNotice} onClose={() => setFailureNotice("")} />
            )}
        </>
    );

    if (resolvedUrl) {
        return (
            <>
                <div
                    className="chat-photo-card chat-photo-card--image rounded-none"
                    style={{ cursor: "pointer" }}
                    onClick={e => { e.stopPropagation(); setShowPreview(true); }}
                >
                    <img decoding="async"
                        src={resolvedUrl}
                        alt={label}
                        className="chat-photo-card-image block max-w-[240px] max-h-[320px] w-auto h-auto"
                    />
                </div>
                {previewAndDialog}
            </>
        );
    }
    // media-store 引用解析中：占个位，避免闪一下重试卡
    if (isMediaStoreRef(rawUrl) && !refExpired) {
        return <div className="chat-photo-card w-[180px] aspect-square rounded-none" />;
    }
    if (isPending) {
        return (
            <div className="chat-photo-card chat-photo-card--pending w-[180px] aspect-square rounded-none">
                <div className="chat-photo-card-pending-inner">
                    <div className="chat-photo-card-loader" aria-hidden="true">
                        <span className="chat-photo-card-loader-orbit" />
                        <span className="chat-photo-card-loader-core" />
                    </div>
                    <div className="chat-photo-card-pending-text">图片接收中...</div>
                </div>
            </div>
        );
    }
    return (
        <div className="chat-generated-image-retry-stack">
            <div
                className="chat-photo-card w-[180px] aspect-square rounded-none"
                style={{ cursor: "pointer" }}
                onClick={e => { e.stopPropagation(); setShowPreview(true); }}
            >
                <div className="chat-photo-card-placeholder w-full h-full flex items-center justify-center px-5">
                    <div className="chat-photo-card-text">{label}</div>
                </div>
            </div>
            {previewAndDialog}
        </div>
    );
}

// ── Location ─────────────────────────────

function LocationBubble({ msg }: { msg: ChatMessage }) {
    const d = msg.mediaData;
    return (
        <div
            className="chat-location-card w-[220px] rounded-xl overflow-hidden"
        >
            <div
                className="chat-location-map w-full h-[100px] flex items-center justify-center relative ui-map-gradient"
            >
                {/* Grid pattern for map feel */}
                <div
                    className="absolute inset-0 opacity-15 ui-map-grid"
                />
                <div className="ts-36 relative z-[1]">📍</div>
            </div>
            <div className="chat-location-label px-3 py-2.5 bg-[var(--c-input)] flex items-center gap-2">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--c-success)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                    <circle cx="12" cy="10" r="3" />
                </svg>
                <span className="ts-13 text-[var(--c-text)] font-medium">
                    {d?.label || "位置"}
                </span>
            </div>
        </div>
    );
}

// ── Poke ─────────────────────────────

// 骰子点位：3x3 宫格（0-8）中每个点数要点亮的格子
const DICE_BUBBLE_PIPS: Record<number, number[]> = {
    1: [4],
    2: [0, 8],
    3: [0, 4, 8],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8],
};

// 让指定点数朝向屏幕所需的立方体末态旋转（配合各面的摆放变换）
const DICE_BUBBLE_ORIENTATIONS: Record<number, [number, number]> = {
    1: [0, 0],
    2: [-90, 0],
    3: [0, -90],
    4: [0, 90],
    5: [90, 0],
    6: [0, 180],
};

/** 骰子消息：3D 实骰。新消息立方体翻滚约 1.4 秒后定格在掷出的点数；历史消息直接定格 */
function DiceBubble({ msg }: { msg: ChatMessage }) {
    const face = Math.min(6, Math.max(1, Number(msg.mediaData?.diceFace) || 1));
    // 挂载瞬间判定一次：只有刚发出的消息播翻滚动画
    const rollingRef = useRef(Date.now() - new Date(msg.createdAt).getTime() < 6000);
    const [rx, ry] = DICE_BUBBLE_ORIENTATIONS[face];

    return (
        <div className="dice-bubble3d" aria-label={`骰子 ${face} 点`}>
            <div className="dice-bubble3d-tilt">
                <div
                    className="dice-bubble3d-cube"
                    {...(rollingRef.current ? { "data-rolling": "" } : {})}
                    style={{ "--dice-rx": `${rx}deg`, "--dice-ry": `${ry}deg` } as React.CSSProperties}
                >
                    {[1, 2, 3, 4, 5, 6].map(f => (
                        <span key={f} className="dice-bubble3d-face" data-face={f}>
                            {Array.from({ length: 9 }, (_, cell) => (
                                <span
                                    key={cell}
                                    className="dice-bubble3d-pip"
                                    {...(DICE_BUBBLE_PIPS[f].includes(cell) ? { "data-on": "" } : {})}
                                />
                            ))}
                        </span>
                    ))}
                </div>
            </div>
        </div>
    );
}

function PokeBubble({ msg, charName, userName }: { msg: ChatMessage; charName?: string; userName?: string }) {
    // Prefer mediaData fields (group chat aware), fallback to old role-based logic
    const sender = msg.mediaData?.pokeSender || (msg.role === "user" ? (userName || "你") : (charName || "对方"));
    const target = msg.mediaData?.pokeTarget || (msg.role === "user" ? (charName || "对方") : (userName || "你"));
    // Replace user's own name with "你" for display
    const displaySender = sender === userName ? "你" : sender;
    const displayTarget = target === userName ? "你" : target;
    return (
        <div
            className="chat-sys-msg ts-12 mx-auto text-center"
        >
            {displaySender} 拍了拍 {displayTarget}
        </div>
    );
}

// ── Sticker ─────────────────────────────

// In-memory cache: assetId/name → resolved URL (survives re-renders, cleared on page reload)
const _stickerUrlCache = new Map<string, string>();

/** Pre-populate sticker cache for a character. Call before rendering messages. */
export async function prewarmStickerCache(characterId: string): Promise<void> {
    const { resolveCustomStickerMap } = await import("@/lib/custom-sticker-storage");
    const map = await resolveCustomStickerMap(characterId);
    for (const [name, url] of Object.entries(map)) {
        _stickerUrlCache.set(`${characterId}:${name}`, url);
    }
}

function StickerBubble({ msg, characterId }: { msg: ChatMessage; characterId?: string }) {
    const d = msg.mediaData;
    const label = d?.label || "";

    // Check pre-resolved URL or memory cache first
    const cacheKey = `${characterId || ""}:${label}`;
    const stickerRef = d?.stickerUrl;
    const stickerIsMediaRef = stickerRef ? isMediaStoreRef(stickerRef) : false;
    // media-store 引用不直接喂 <img>：缓存里按 ref 解析过的显示 URL
    const cachedUrl = stickerIsMediaRef
        ? _stickerUrlCache.get(`ref:${stickerRef}`)
        : stickerRef || _stickerUrlCache.get(cacheKey);
    const [resolvedUrl, setResolvedUrl] = useState<string | null>(cachedUrl || null);

    useEffect(() => {
        if (stickerIsMediaRef && stickerRef) {
            if (resolvedUrl) return;
            let cancelled = false;
            loadMediaObjectUrl(stickerRef).then(url => {
                if (!cancelled && url) {
                    _stickerUrlCache.set(`ref:${stickerRef}`, url);
                    setResolvedUrl(url);
                }
            });
            return () => { cancelled = true; };
        }
        if (resolvedUrl || d?.stickerUrl || !label || !characterId) return;
        const custom = findCustomStickerByName(characterId, label);
        if (!custom) return;
        if (custom.externalUrl) {
            _stickerUrlCache.set(cacheKey, custom.externalUrl);
            setResolvedUrl(custom.externalUrl);
            return;
        }
        if (!custom.assetId) return;
        // Check cache
        const cached = _stickerUrlCache.get(cacheKey);
        if (cached) { setResolvedUrl(cached); return; }
        // Only hit IndexedDB once, then cache
        let cancelled = false;
        resolveCustomStickerUrl(custom.assetId).then(url => {
            if (!cancelled && url) {
                _stickerUrlCache.set(cacheKey, url);
                setResolvedUrl(url);
            }
        });
        return () => { cancelled = true; };
    }, [label, characterId, d?.stickerUrl]);

    const imgUrl = stickerIsMediaRef ? resolvedUrl : (d?.stickerUrl || resolvedUrl);
    if (imgUrl) {
        return (
            <div className="chat-sticker chat-sticker-image sticker-bounce p-1">
                <img decoding="async"
                    src={imgUrl}
                    alt={label || "表情包"}
                    className="w-[120px] h-[120px] object-contain"
                    style={{ WebkitTouchCallout: 'none', userSelect: 'none', pointerEvents: 'none' }}
                />
            </div>
        );
    }
    // 2. Fallback: look up emoji from built-in sticker data
    const matched = label ? findStickerByName(label) : undefined;
    if (matched?.emoji) {
        return (
            <div className="chat-sticker chat-sticker-emoji sticker-bounce px-4 py-3 ts-48 text-center leading-none">
                {matched.emoji}
            </div>
        );
    }
    // 3. No match — show label as styled tag
    return (
        <div className="chat-sticker chat-sticker-fallback px-4 py-2 ts-14 text-[var(--c-text)] bg-black/5 rounded-lg text-center">
            [{label || "表情包"}]
        </div>
    );
}

// ── Quote ─────────────────────────────

function QuoteBubble({ msg, displayContent, defaultTranslationExpanded = false }: { msg: ChatMessage; displayContent?: string; defaultTranslationExpanded?: boolean }) {
    const d = msg.mediaData;
    return (
        <div className="chat-quote-message max-w-full">
            {d?.quotePreview && (
                <div className="chat-quote-preview" title={d.quotePreview}>
                    <span className="chat-quote-preview-text">{d.quotePreview}</span>
                </div>
            )}
            {msg.content && <TextBubble content={displayContent ?? msg.content} defaultTranslationExpanded={defaultTranslationExpanded} manualTranslation={msg.mediaData?.manualTranslation} />}
        </div>
    );
}

// ── Media Detail Modal (red packet / transfer) ─────────────────────────────

interface MediaDetailModalProps {
    msg: ChatMessage;
    userName: string;
    onAccept: (updatedMsg: ChatMessage, sysText: string, actionType: string) => void;
    onClose: () => void;
}

export function MediaDetailModal({ msg, userName, onAccept, onClose }: MediaDetailModalProps) {
    const d = msg.mediaData;
    const isRedPacket = msg.mediaType === "red_packet";
    const isTransfer = msg.mediaType === "transfer";
    const isPaymentRequest = msg.mediaType === "payment_request";
    const [paymentError, setPaymentError] = useState("");
    if (!isRedPacket && !isTransfer && !isPaymentRequest) return null;

    const isFromUser = msg.role === "user";
    const senderDisplay = isFromUser ? userName : (d?.senderName || msg.senderName || "对方");

    // ── Red packet state ──
    const claimedBy = d?.claimedBy || [];
    const claimedAmounts = d?.claimedAmounts || {};
    const totalRecipients = d?.count || 1;
    const allClaimed = d?.status === "opened" || claimedBy.length >= totalRecipients;
    const alreadyClaimed = claimedBy.includes(userName);
    const userShare = claimedAmounts[userName];
    const isDeclined = d?.status === "declined";
    const isReceived = d?.status === "received";
    const isPaid = d?.status === "paid";

    // ── Transfer state ──
    const isRecipient = !d?.recipientName || d.recipientName === userName;
    const transferDone = isReceived || isDeclined;
    const paymentDone = isPaid || isDeclined || d?.status === "canceled";

    // Can user act?
    const canClaimRedPacket = isRedPacket && !isFromUser && !allClaimed && !isDeclined && !alreadyClaimed;
    const canActTransfer = isTransfer && !isFromUser && !transferDone && isRecipient;
    const canActPaymentRequest = isPaymentRequest && !isFromUser && !paymentDone;

    // 拼手气：随机分配（二倍均值法）
    const calcShare = (): number => {
        const total = d?.amount || 0;
        const claimedTotal = Object.values(claimedAmounts).reduce((s, v) => s + v, 0);
        const remaining = total - claimedTotal;
        const leftCount = totalRecipients - claimedBy.length;
        if (leftCount <= 1) return Math.round(remaining * 100) / 100;
        const max = (remaining / leftCount) * 2;
        const share = Math.max(0.01, Math.random() * max);
        return Math.round(Math.min(share, remaining - 0.01 * (leftCount - 1)) * 100) / 100;
    };

    const handleRedPacketAccept = () => {
        const share = totalRecipients > 1 ? calcShare() : (d?.amount || 0);
        const newClaimedBy = [...claimedBy, userName];
        const newClaimedAmounts = { ...claimedAmounts, [userName]: share };
        const newAllClaimed = newClaimedBy.length >= totalRecipients;
        const newStatus = newAllClaimed ? "opened" as const : "pending" as const;
        const updatedData = { ...d, status: newStatus, claimedBy: newClaimedBy, claimedAmounts: newClaimedAmounts };
        updateMessageMediaData(msg.id, updatedData);
        onAccept({ ...msg, mediaData: updatedData }, `${userName}领取了${senderDisplay}的红包，金额:${share}元`, "accept_red_packet");
    };

    const handleRedPacketDecline = () => {
        const updatedData = { ...d, status: "declined" as const };
        updateMessageMediaStatus(msg.id, "declined");
        onAccept({ ...msg, mediaData: updatedData }, `${userName}退回了${senderDisplay}的红包`, "decline_red_packet");
    };

    const handleTransferAccept = () => {
        updateMessageMediaStatus(msg.id, "received");
        const updatedData = { ...d, status: "received" as const };
        onAccept({ ...msg, mediaData: updatedData }, `${userName}领取了${senderDisplay}的转账`, "accept_transfer");
    };

    const handleTransferDecline = () => {
        updateMessageMediaStatus(msg.id, "declined");
        const updatedData = { ...d, status: "declined" as const };
        onAccept({ ...msg, mediaData: updatedData }, `${userName}拒收了${senderDisplay}的转账`, "decline_transfer");
    };

    const handlePaymentRequestAccept = () => {
        const amount = Number(d?.amount ?? d?.paymentRequestAmountLabel ?? 0);
        const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100) / 100) : 0;
        if (safeAmount <= 0) {
            setPaymentError("金额无效，无法代付。");
            return;
        }
        setPaymentError("钱包已移除，无法代付。");
    };

    const handlePaymentRequestDecline = () => {
        const updatedData = {
            ...d,
            status: "declined" as const,
            paymentResolvedAt: new Date().toISOString(),
            paymentPayerName: userName,
        };
        updateMessageMediaData(msg.id, updatedData);
        onAccept({ ...msg, mediaData: updatedData }, `${userName}拒绝了${senderDisplay}的代付请求`, "decline_payment_request");
    };

    // Status label
    let statusText = "";
    if (isRedPacket) {
        if (isDeclined) statusText = "已退回";
        else if (alreadyClaimed && userShare != null) statusText = `你领取了 ¥${userShare.toFixed(2)}`;
        else if (allClaimed) statusText = "红包已领完";
        else if (isFromUser) statusText = "你发出的红包";
    } else {
        if (isTransfer) {
            if (isReceived) statusText = "已收款";
            else if (isDeclined) statusText = "已退回";
            else if (isFromUser) statusText = "你发出的转账";
            else if (!isRecipient) statusText = `转给 ${d?.recipientName}`;
        } else if (isPaymentRequest) {
            if (isPaid) statusText = "已代付";
            else if (isDeclined) statusText = "已拒绝";
            else if (isFromUser) statusText = "你发出的代付请求";
        }
    }

    const paymentItemsText = d?.paymentRequestItemsText || (d?.paymentRequestItems || [])
        .map(item => `${item.title}/${item.detail}/${item.priceLabel}/${item.quantityLabel}`)
        .join("; ");
    const modalAmountText = typeof d?.amount === "number" && Number.isFinite(d.amount)
        ? d.amount.toFixed(2)
        : String(d?.paymentRequestAmountLabel || "0.00");

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    background:
                        "radial-gradient(circle at 86% 14%, rgba(59, 147, 247, 0.16) 0%, transparent 56%), rgba(255, 255, 255, 0.92)",
                }}
                className="w-[300px] max-w-[86vw] rounded-[22px] backdrop-blur-xl border border-white/95 shadow-[0_18px_46px_rgba(15,23,42,0.18),inset_0_1px_1px_rgba(255,255,255,1)] overflow-hidden"
            >
                {/* 顶部信息区（统一 iOS 27 浅蓝毛玻璃风格） */}
                <div className="px-6 pt-6 pb-4 text-center">
                    <div className="inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-[#6e7a8a]">
                        <span className="im-card-badge">¥</span>
                        <span>{isRedPacket ? "红包" : isTransfer ? "转账" : "代付请求"}</span>
                    </div>
                    <div className="mt-2 text-[32px] font-black tracking-[-0.6px] text-[#14181f] leading-tight">
                        ¥{modalAmountText}
                    </div>
                    <div className="mt-1.5 text-[13.5px] font-medium text-[#374151] break-words">
                        {isRedPacket ? (d?.label || "恭喜发财，大吉大利") : isTransfer ? (d?.label || "转账") : "代付请求"}
                    </div>
                    <div className="mt-1 text-[12px] text-[#8e99a8]">来自 {senderDisplay}</div>
                    {isTransfer && d?.recipientName && (
                        <div className="mt-0.5 text-[12px] text-[#8e99a8]">转给 {d.recipientName}</div>
                    )}
                    {isRedPacket && totalRecipients > 1 && (
                        <div className="mt-1 text-[11.5px] text-[#8e99a8]">
                            共{totalRecipients}个 · 拼手气红包 · {claimedBy.length}/{totalRecipients}已领取
                        </div>
                    )}
                </div>

                {/* 底部操作与状态区 */}
                <div className="px-5 pb-5 pt-2 border-t border-slate-200/60 space-y-3">
                    {isPaymentRequest && paymentItemsText ? (
                        <div className="rounded-xl bg-white/75 px-3 py-2 text-[12.5px] text-slate-600 leading-relaxed">
                            {paymentItemsText}
                        </div>
                    ) : null}
                    {paymentError ? (
                        <div className="text-center text-[12.5px] text-rose-500 font-medium">{paymentError}</div>
                    ) : null}

                    {isRedPacket && claimedBy.length > 0 && (
                        <div className="rounded-xl bg-white/75 divide-y divide-slate-100">
                            {claimedBy.map((name) => (
                                <div key={name} className="flex items-center justify-between px-3 py-2 text-[12.5px] text-slate-700">
                                    <span>{name}</span>
                                    <span className="font-bold text-slate-900">¥{(claimedAmounts[name] ?? 0).toFixed(2)}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {canClaimRedPacket ? (
                        <div className="flex gap-2.5">
                            <button
                                type="button"
                                onClick={handleRedPacketAccept}
                                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-[#4da1ff] to-[#2b86f6] text-white text-[13.5px] font-semibold shadow-[0_3px_10px_rgba(43,134,246,0.28)] cursor-pointer active:scale-[0.98]"
                            >
                                领取
                            </button>
                            <button
                                type="button"
                                onClick={handleRedPacketDecline}
                                className="flex-1 py-2.5 rounded-xl bg-slate-100/90 text-slate-600 text-[13.5px] font-medium cursor-pointer active:scale-[0.98]"
                            >
                                退回
                            </button>
                        </div>
                    ) : canActTransfer ? (
                        <div className="flex gap-2.5">
                            <button
                                type="button"
                                onClick={handleTransferAccept}
                                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-[#4da1ff] to-[#2b86f6] text-white text-[13.5px] font-semibold shadow-[0_3px_10px_rgba(43,134,246,0.28)] cursor-pointer active:scale-[0.98]"
                            >
                                收款
                            </button>
                            <button
                                type="button"
                                onClick={handleTransferDecline}
                                className="flex-1 py-2.5 rounded-xl bg-slate-100/90 text-slate-600 text-[13.5px] font-medium cursor-pointer active:scale-[0.98]"
                            >
                                退回
                            </button>
                        </div>
                    ) : canActPaymentRequest ? (
                        <div className="flex gap-2.5">
                            <button
                                type="button"
                                onClick={handlePaymentRequestAccept}
                                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-[#4da1ff] to-[#2b86f6] text-white text-[13.5px] font-semibold shadow-[0_3px_10px_rgba(43,134,246,0.28)] cursor-pointer active:scale-[0.98]"
                            >
                                帮TA代付
                            </button>
                            <button
                                type="button"
                                onClick={handlePaymentRequestDecline}
                                className="flex-1 py-2.5 rounded-xl bg-slate-100/90 text-slate-600 text-[13.5px] font-medium cursor-pointer active:scale-[0.98]"
                            >
                                拒绝
                            </button>
                        </div>
                    ) : statusText ? (
                        <div className="py-2 rounded-xl bg-[#3b93f7]/12 text-center text-[13px] font-semibold text-[#3b82f6]">
                            {statusText}
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}

// ── Music Share Bubble ──────────────────────────

// ── Media File Bubble ────────────────────────────────

export function MediaImageWithPreview({
    url,
    title,
    filename,
    onError,
    onRegenerate,
    regenerating,
}: {
    url: string;
    title: string;
    filename?: string;
    onError?: () => void;
    onRegenerate?: () => void;
    regenerating?: boolean;
}) {
    const [preview, setPreview] = useState(false);
    const saveName = filename || title;
    return (
        <>
            <div className="chat-media-file-wrap">
                <div className="chat-media-file-card chat-media-file-image" onClick={(e) => { e.stopPropagation(); setPreview(true); }}>
                    {title && <div className="chat-media-file-title">{title}</div>}
                    <img decoding="async" src={url} alt={title} style={{ cursor: "pointer" }} onError={onError} />
                </div>
            </div>
            {preview && (
                <MediaPreviewOverlay
                    imageUrl={url}
                    saveFilename={ensureExtension(saveName, "image")}
                    onRegenerate={onRegenerate ? () => { setPreview(false); onRegenerate(); } : undefined}
                    regenerating={regenerating}
                    onClose={() => setPreview(false)}
                />
            )}
        </>
    );
}

function MediaSaveButton({ url, filename }: { url: string; filename: string }) {
    return (
        <button
            className="chat-media-file-save"
            aria-label="保存文件"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={async (e) => {
                e.stopPropagation();
                e.preventDefault();
                const { downloadUrl } = await import("@/lib/download-utils");
                await downloadUrl(url, filename);
            }}
        >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
        </button>
    );
}

const DEFAULT_EXT: Record<string, string> = { audio: ".mp3", image: ".png", video: ".mp4", file: ".bin" };

function ensureExtension(name: string, fileType: string): string {
    if (!name) return `file${DEFAULT_EXT[fileType] || ""}`;
    if (/\.\w{2,5}$/.test(name)) return name;
    return `${name}${DEFAULT_EXT[fileType] || ""}`;
}

function MediaFileBubble({
    msg,
    onUpdate,
    characterId,
}: {
    msg: ChatMessage;
    onUpdate?: (updated: ChatMessage) => void;
    characterId?: string;
}) {
    const rawUrl = msg.mediaUrl || "";
    const fileType = msg.mediaData?.fileType || "file";
    const title = msg.mediaData?.fileName || msg.content || "";
    const [resolvedUrl, setResolvedUrl] = useState<string>(isMediaStoreRef(rawUrl) ? "" : rawUrl);
    const [expired, setExpired] = useState(false);
    const audioRef = useRef<HTMLAudioElement>(null);
    const [playing, setPlaying] = useState(false);
    const [progress, setProgress] = useState(0);
    const [duration, setDuration] = useState(0);
    const [showImagePromptEditor, setShowImagePromptEditor] = useState(false);
    const [imagePromptDraft, setImagePromptDraft] = useState("");
    const [imageRegenerating, setImageRegenerating] = useState(false);
    // 同 ImageBubble：弹窗内校验用 imageRetryError，生成失败走一次性弹窗
    const [imageRetryError, setImageRetryError] = useState("");
    const [imageFailureNotice, setImageFailureNotice] = useState("");
    const [showFilePreview, setShowFilePreview] = useState(false);

    useEffect(() => {
        if (!isMediaStoreRef(rawUrl)) {
            // Plain URLs (e.g. the fresh data URL written by image regeneration)
            // must re-sync when the message's mediaUrl changes — resolvedUrl is
            // only initialized at mount, which left the old image on screen
            // until the chat app was reopened.
            setResolvedUrl(rawUrl);
            setExpired(false);
            return;
        }
        let revokeUrl = "";
        loadMediaObjectUrl(rawUrl).then(objUrl => {
            if (objUrl) { setResolvedUrl(objUrl); revokeUrl = objUrl; }
            else setExpired(true);
        });
        return () => { if (revokeUrl) URL.revokeObjectURL(revokeUrl); };
    }, [rawUrl]);

    const togglePlay = useCallback((e: React.MouseEvent) => {
        e.stopPropagation();
        const audio = audioRef.current;
        if (!audio) return;
        if (playing) { audio.pause(); } else { audio.play(); }
    }, [playing]);

    const handleTimeUpdate = useCallback(() => {
        const audio = audioRef.current;
        if (!audio || !audio.duration) return;
        setProgress(audio.currentTime / audio.duration);
    }, []);

    const openImagePromptEditor = useCallback(() => {
        setImagePromptDraft(msg.mediaData?.label?.trim() || "");
        setImageRetryError("");
        setShowImagePromptEditor(true);
    }, [msg.mediaData?.label]);

    const handleRegenerateImage = useCallback(() => {
        const nextDescription = imagePromptDraft.trim();
        if (!nextDescription) {
            setImageRetryError("提示词不能为空");
            return;
        }
        setShowImagePromptEditor(false);
        setImageRegenerating(true);
        setImageRetryError("");
        retryChatGeneratedImage(msg, characterId, nextDescription)
            .then(updated => {
                onUpdate?.(updated);
            })
            .catch(error => {
                setImageFailureNotice(error instanceof Error ? error.message : String(error));
            })
            .finally(() => {
                setImageRegenerating(false);
            });
    }, [characterId, imagePromptDraft, msg, onUpdate]);

    const handleSeek = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
        e.stopPropagation();
        const audio = audioRef.current;
        if (!audio || !audio.duration) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        audio.currentTime = ratio * audio.duration;
    }, []);

    const url = resolvedUrl;

    if (expired) {
        return (
            <div className="chat-media-file-card chat-media-file-generic">
                <span className="chat-media-file-title" style={{ opacity: 0.5 }}>文件已过期</span>
            </div>
        );
    }

    // 存储空间清理会置空 mediaUrl 并打上 mediaCleanedAt：占位说明而不是一张点不动的文件卡。
    if (!rawUrl && msg.mediaData?.mediaCleanedAt) {
        return (
            <div className="chat-media-file-card chat-media-file-generic">
                <span className="chat-media-file-title" style={{ opacity: 0.5 }}>{title ? `${title} · 已清理` : "文件已清理"}</span>
            </div>
        );
    }

    if (!url && isMediaStoreRef(rawUrl)) {
        return (
            <div className="chat-media-file-card chat-media-file-generic">
                <span className="chat-media-file-title" style={{ opacity: 0.5 }}>加载中...</span>
            </div>
        );
    }

    if (fileType === "image" && !url) {
        const fallbackTitle = msg.mediaData?.label?.trim() || title || "图片";
        return (
            <div className="chat-media-file-card chat-media-file-generic">
                <span className="chat-media-file-title">{fallbackTitle}</span>
            </div>
        );
    }

    const formatTime = (s: number) => {
        const m = Math.floor(s / 60);
        const sec = Math.floor(s % 60);
        return `${m}:${sec.toString().padStart(2, "0")}`;
    };

    if (fileType === "audio" && url) {
        return (
            <div className="chat-media-file-wrap">
                <div className="chat-media-file-card chat-media-file-audio">
                    <audio
                        ref={audioRef}
                        src={url}
                        preload="metadata"
                        onPlay={() => setPlaying(true)}
                        onPause={() => setPlaying(false)}
                        onEnded={() => { setPlaying(false); setProgress(0); }}
                        onTimeUpdate={handleTimeUpdate}
                        onLoadedMetadata={() => { if (audioRef.current) setDuration(audioRef.current.duration); }}
                    />
                    <div className="chat-media-file-header">
                        <button className="chat-media-file-play" onClick={togglePlay}>
                            {playing ? (
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
                            ) : (
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                            )}
                        </button>
                        <div className="chat-media-file-info">
                            <div className="chat-media-file-title">{title}</div>
                            <div className="chat-media-file-time">
                                {duration > 0 ? `${formatTime(progress * duration)} / ${formatTime(duration)}` : "加载中..."}
                            </div>
                        </div>
                    </div>
                    <div className="chat-media-file-progress" onClick={handleSeek}>
                        <div className="chat-media-file-progress-fill" style={{ width: `${progress * 100}%` }} />
                    </div>
                </div>
                <MediaSaveButton url={url} filename={ensureExtension(title, "audio")} />
            </div>
        );
    }

    if (fileType === "image" && url) {
        const displayTitle = msg.mediaData?.imageGenerationPrompt ? "" : title;
        // 重试把状态落库为 pending（见 generated-image-retry.ts），角标据此显示——
        // 比组件内的 imageRegenerating 可靠：滚远了卸载再回来，角标还在。
        const imageRegenPending = msg.mediaData?.imageGenerationStatus === "pending";
        const canRegenerateImage = !imageRegenPending
            && Boolean(msg.mediaData?.label?.trim())
            && (msg.mediaData?.imageGenerationStatus === "generated" || Boolean(msg.mediaData?.imageGenerationPrompt));
        return (
            <div className="chat-generated-image-retry-stack">
                <div className="chat-generated-image-regen-wrap">
                    <MediaImageWithPreview
                        url={url}
                        title={displayTitle}
                        filename={title}
                        onRegenerate={canRegenerateImage ? openImagePromptEditor : undefined}
                        regenerating={imageRegenerating}
                    />
                    {imageRegenPending && (
                        <div className="chat-generated-image-regen-badge" aria-hidden="true">
                            <span className="chat-generated-image-regen-spinner" />
                            生成中
                        </div>
                    )}
                </div>
                {showImagePromptEditor && typeof document !== "undefined" && createPortal(
                    <GeneratedImagePromptDialog
                        value={imagePromptDraft}
                        onChange={setImagePromptDraft}
                        onConfirm={handleRegenerateImage}
                        onCancel={() => setShowImagePromptEditor(false)}
                        busy={imageRegenerating}
                        error={imageRetryError}
                    />,
                    document.body,
                )}
                {imageFailureNotice && (
                    <GeneratedImageErrorDialog
                        message={imageFailureNotice}
                        onClose={() => setImageFailureNotice("")}
                    />
                )}
            </div>
        );
    }

    if (fileType === "video" && url) {
        return (
            <div className="chat-media-file-wrap">
                <div className="chat-media-file-card chat-media-file-video">
                    {title && <div className="chat-media-file-title">{title}</div>}
                    <video src={url} controls preload="metadata" onClick={(e) => e.stopPropagation()} />
                </div>
                <MediaSaveButton url={url} filename={ensureExtension(title, "video")} />
            </div>
        );
    }

    const resolvedFileName = ensureExtension(title, "file");
    return (
        <div className="chat-media-file-wrap">
            <div className="chat-media-file-card chat-media-file-generic" onClick={(e) => {
                e.stopPropagation();
                if (!url) return;
                setShowFilePreview(true);
            }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><path d="M14 2v6h6" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" />
                </svg>
                <span className="chat-media-file-title">{title}</span>
            </div>
            {url && <MediaSaveButton url={url} filename={resolvedFileName} />}
            {showFilePreview && url && typeof document !== "undefined" && createPortal(
                <FilePreviewModal
                    url={url}
                    filename={resolvedFileName}
                    onClose={() => setShowFilePreview(false)}
                />,
                document.body,
            )}
        </div>
    );
}

function MusicShareBubble({ msg, onPlay }: { msg: ChatMessage; onPlay?: (title: string, artist?: string) => void }) {
    const title = msg.mediaData?.musicTitle || "未知歌曲";
    const artist = msg.mediaData?.musicArtist || "";
    return (
        <div
            className="chat-music-share-card"
            style={{ cursor: "pointer" }}
            onClick={(e) => { e.stopPropagation(); onPlay?.(title, artist || undefined); }}
        >
            <div className="chat-music-share-body">
                <div className="chat-music-share-cover">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-music-accent, #7c9a92)" strokeWidth="1.2">
                        <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
                    </svg>
                </div>
                <div className="chat-music-share-info">
                    <div className="chat-music-share-title">{title}</div>
                    {artist && <div className="chat-music-share-artist">{artist}</div>}
                </div>
            </div>
            <div className="chat-music-share-footer">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                <span>音乐</span>
            </div>
        </div>
    );
}

// ── Xiaohongshu Share Bubble ──────────────────────────

function XiaohongshuShareBubble({ msg }: { msg: ChatMessage }) {
    const data = msg.mediaData;
    const title = data?.xiaohongshuTitle || "小红书帖子";
    const author = data?.xiaohongshuAuthor || "小红书用户";
    const body = data?.xiaohongshuBody || "";
    const description = data?.xiaohongshuDescription || "";
    const tags = data?.xiaohongshuTags || [];
    const coverIcon = data?.xiaohongshuCoverIcon || (data?.xiaohongshuNoteType === "video" ? "▶" : "小");
    const [imageUrl, setImageUrl] = useState<string>("");

    useEffect(() => {
        let cancelled = false;
        const assetId = data?.xiaohongshuImageAssetId;
        if (!assetId) {
            setImageUrl("");
            return;
        }
        getChatImageFromIndexedDB(assetId)
            .then((url) => {
                if (!cancelled) setImageUrl(url || "");
            })
            .catch(() => {
                if (!cancelled) setImageUrl("");
            });
        return () => {
            cancelled = true;
        };
    }, [data?.xiaohongshuImageAssetId]);

    return (
        <div className="chat-xhs-share-card">
            <div className="chat-xhs-share-head">
                <span className="chat-xhs-share-mark">RED</span>
                <span>{data?.xiaohongshuNoteType === "video" ? "视频帖子" : "小红书帖子"}</span>
            </div>
            <div className="chat-xhs-share-body">
                <div className={`chat-xhs-share-cover chat-xhs-share-cover--${data?.xiaohongshuTone || "blush"}`}>
                    {imageUrl ? <img decoding="async" src={imageUrl} alt="" /> : <span>{coverIcon}</span>}
                </div>
                <div className="chat-xhs-share-info">
                    <div className="chat-xhs-share-title">{title}</div>
                    <div className="chat-xhs-share-author">{author}</div>
                    <div className="chat-xhs-share-desc">{description || body}</div>
                </div>
            </div>
            {tags.length > 0 ? (
                <div className="chat-xhs-share-tags">
                    {tags.slice(0, 3).map(tag => <span key={tag}>#{tag}</span>)}
                </div>
            ) : null}
        </div>
    );
}

// ── Voice Message ───────────────────────────────

// 模块级在途表：同一条消息全局只允许一个合成请求。组件重渲染/卸载重挂都
// 复用同一个 Promise——之前"挂载即合成 + 取消竞态"会把同一条语音反复送去
// 计费还留下点不动的死气泡（用户实报），点击触发 + 全局去重从根上断掉。
const _voiceSynthInFlight = new Map<string, Promise<string>>();

function synthesizeVoiceForMessage(msgId: string, characterId: string, speechText: string): Promise<string> {
    const existing = _voiceSynthInFlight.get(msgId);
    if (existing) return existing;
    const task = (async () => {
        const { resolveVoiceConfig, synthesizeSpeech } = await import("@/lib/tts-service");
        const vc = resolveVoiceConfig(characterId);
        if (!vc) throw new Error("未绑定语音配置");
        const blob = await synthesizeSpeech(speechText, vc);
        if (!blob) throw new Error("合成失败");
        // 字节外置媒体仓，消息只留 media-store:// 引用（同内容天然去重）——
        // 不再把整段音频的 base64 塞进消息记录。
        const { storeMediaBlob } = await import("@/lib/media-cache-storage");
        const mediaRef = await storeMediaBlob(blob, blob.type || "audio/mpeg", "audio");
        // 直接落库（不依赖会话缓存）——合成一次的音频永久保存，绝不重复计费
        const { persistMessageVoiceAudio } = await import("@/lib/chat-storage");
        await persistMessageVoiceAudio(msgId, mediaRef, speechText);
        return mediaRef;
    })();
    _voiceSynthInFlight.set(msgId, task);
    task.catch(() => {}).then(() => { _voiceSynthInFlight.delete(msgId); });
    return task;
}

function VoiceMessageBubble({ msg, characterId, onUpdate }: { msg: ChatMessage; characterId?: string; onUpdate?: (m: ChatMessage) => void }) {
    const [playing, setPlaying] = useState(false);
    const [synthesizing, setSynthesizing] = useState(false);
    const [synthFailed, setSynthFailed] = useState(false);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const mountedRef = useRef(true);
    useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
    const text = msg.mediaData?.label || "语音消息";
    const bilingual = splitBilingualText(text);
    const speechText = bilingual?.original || text;
    const synthesizedFromText = msg.mediaData?.synthesizedFromText;
    const needsResynthesis = msg.role !== "user" && synthesizedFromText !== speechText;
    const duration = msg.mediaData?.voiceDuration || Math.max(2, Math.ceil(speechText.length / 4));

    const playSrc = (src: string) => {
        // 必须用 <audio> 元素:iOS 静音拨键会掐掉 Web Audio 的输出(表现为全线
        // 无声),媒体元素不受影响。元素属于宿主页面,锁屏媒体卡片指向站点本身,
        // 点了只会回到 App;播完清 src 让卡片立即撤下。
        if (isMediaStoreRef(src)) {
            // media-store:// 引用先解成可播 URL（原生文件/对象 URL）
            void loadMediaObjectUrl(src).then(url => { if (url) playSrc(url); });
            return;
        }
        const audio = new Audio(src);
        audioRef.current = audio;
        setPlaying(true);
        const finalize = () => {
            if (audioRef.current === audio) audioRef.current = null;
            try { audio.pause(); audio.removeAttribute("src"); audio.load(); } catch { /* ignore */ }
            setPlaying(false);
        };
        audio.onended = finalize;
        audio.onerror = finalize;
        audio.play().catch(finalize);
    };

    // 点击才合成（不再挂载即合成）：已有音频直接播；没有就现场合成一次，
    // 合成结果已在任务内落库，之后任何时候点都是直接播放，不再消耗额度。
    const handlePlay = () => {
        if (synthesizing) return;
        if (playing && audioRef.current) {
            const active = audioRef.current;
            audioRef.current = null;
            try { active.pause(); active.removeAttribute("src"); active.load(); } catch { /* ignore */ }
            setPlaying(false);
            return;
        }
        if (msg.mediaUrl && !needsResynthesis) {
            playSrc(msg.mediaUrl);
            return;
        }
        if (msg.role === "user" || !characterId) {
            if (msg.mediaUrl) playSrc(msg.mediaUrl);
            return;
        }
        setSynthesizing(true);
        setSynthFailed(false);
        synthesizeVoiceForMessage(msg.id, characterId, speechText)
            .then((dataUrl) => {
                if (onUpdate) onUpdate({ ...msg, mediaUrl: dataUrl, mediaData: { ...msg.mediaData, synthesizedFromText: speechText } });
                if (!mountedRef.current) return;
                setSynthesizing(false);
                playSrc(dataUrl);
            })
            .catch(() => {
                if (!mountedRef.current) return;
                setSynthesizing(false);
                setSynthFailed(true);
            });
    };

    useEffect(() => () => { audioRef.current?.pause(); }, []);

    // Wave bars — slightly irregular heights so the idle state already looks intentional.
    const barCount = Math.min(Math.max(4, Math.round(duration / 2)), 9);
    const barHeights = Array.from({ length: barCount }, (_, i) => {
        const center = (barCount - 1) / 2;
        const dist = Math.abs(i - center);
        return Math.max(6, Math.round(15 - dist * 2.2));
    });

    return (
        <div className="voice-msg-bubble" onClick={handlePlay}
            style={{ minWidth: `${Math.min(60 + duration * 8, 220)}px` }}
        >
            <div className="voice-msg-icon-shell">
                <div className="voice-msg-icon">
                {synthesizing ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" className="animate-spin" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" /></svg>
                ) : playing ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
                ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                )}
                </div>
            </div>
            <div className="voice-msg-bars" {...(playing ? { "data-playing": "" } : {})}>
                {barHeights.map((height, i) => (
                    <div
                        key={i}
                        className="voice-msg-bar"
                        style={{ height: `${height}px`, animationDelay: `${i * 0.08}s` }}
                    />
                ))}
            </div>
            <span className="voice-msg-dur">{synthFailed ? "合成失败·点击重试" : `${duration}"`}</span>
        </div>
    );
}
