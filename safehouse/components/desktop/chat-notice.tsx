import { useEffect, useCallback, useRef, useState, type RefObject } from "react";
import { loadChatSessions, type ChatSession } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { CHAT_MESSAGE_NOTICE_EVENT, type ChatMessageNoticeDetail } from "@/lib/chat-notification-events";

type Props = {
  currentSessionId?: string;
  miniSession: RefObject<ChatSession | null> | null;
  onOpen: (sessionId: string) => void;
};

export function ChatNotice({ currentSessionId, miniSession, onOpen }: Props) {
  const [notice, setNotice] = useState<{
    sessionId: string;
    title: string;
    body: string;
    avatar: string | null;
    sequence: number;
  } | null>(null);
  const sequence = useRef(0);
  const timer = useRef<number | null>(null);
  // Swipe-up-to-dismiss state for the chat message notice banner.
  const [noticeDragY, setNoticeDragY] = useState(0);
  const noticeDragRef = useRef({ startY: 0, dy: 0, dragging: false, far: false });

  const cancelTimer = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => cancelTimer, [cancelTimer]);

  const dismissAfter = useCallback((delay = 6000) => {
    cancelTimer();
    timer.current = window.setTimeout(() => {
      setNotice(null);
      timer.current = null;
    }, delay);
  }, [cancelTimer]);

  const handleNoticePointerDown = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    noticeDragRef.current = { startY: e.clientY, dy: 0, dragging: true, far: false };
    cancelTimer();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }, [cancelTimer]);

  const handleNoticePointerMove = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = noticeDragRef.current;
    if (!drag.dragging) return;
    let dy = e.clientY - drag.startY;
    if (dy > 0) dy = Math.min(12, dy * 0.3); // rubber-band a little when pulled down
    drag.dy = dy;
    if (Math.abs(dy) > 6) drag.far = true;
    setNoticeDragY(dy);
  }, []);

  const handleNoticePointerUp = useCallback(() => {
    const drag = noticeDragRef.current;
    if (!drag.dragging) return;
    drag.dragging = false;
    if (drag.dy < -44) {
      setNoticeDragY(-220); // slide away, then unmount
      dismissAfter(170);
    } else {
      setNoticeDragY(0); // bounce back + resume auto-dismiss
      dismissAfter();
    }
  }, [dismissAfter]);

  const handleNoticeClick = useCallback(() => {
    if (noticeDragRef.current.far) { noticeDragRef.current.far = false; return; }
    if (!notice || notice.sequence !== sequence.current) return;
    cancelTimer();
    setNotice(null);
    onOpen(notice.sessionId);
  }, [notice, cancelTimer, onOpen]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<ChatMessageNoticeDetail>).detail;
      if (!detail?.sessionId || !detail.body?.trim()) return;

      const isCurrentMainChat = currentSessionId === detail.sessionId;
      const isCurrentMiniChat = miniSession?.current?.id === detail.sessionId;
      // 测试弹窗（提示音设置里触发）不受“正在实时聊天则不弹横幅”限制
      if (!detail.isTest && (isCurrentMainChat || isCurrentMiniChat)) return;

      const sessions = loadChatSessions();
      const session = sessions.find(s => s.id === detail.sessionId);
      if (!session) return;

      const chars = loadCharacters();
      const isGroup = detail.isGroup ?? !!session.isGroup;
      const char = !isGroup ? chars.find(c => c.id === session.contactId) : null;
      const detailSenderName = detail.senderName?.trim();
      const title = detailSenderName && detailSenderName !== "对方"
        ? detailSenderName
        : (isGroup ? session.groupName || "群聊" : session.alias || char?.name || "新消息");

      noticeDragRef.current = { startY: 0, dy: 0, dragging: false, far: false };
      setNoticeDragY(0);
      setNotice({
        sessionId: detail.sessionId,
        title,
        body: detail.body.trim(),
        avatar: detail.avatar ?? char?.avatar ?? null,
        sequence: ++sequence.current,
      });
      dismissAfter();
    };

    window.addEventListener(CHAT_MESSAGE_NOTICE_EVENT, handler);
    return () => window.removeEventListener(CHAT_MESSAGE_NOTICE_EVENT, handler);
  }, [currentSessionId, miniSession, dismissAfter]);

  if (!notice) return null;
  return (
    <button
      key={notice.sequence}
      type="button"
      className="chat-message-notice-bar"
      style={{
        transform: noticeDragY ? `translateY(${noticeDragY}px)` : undefined,
        opacity: noticeDragY < 0 ? Math.max(0, 1 + noticeDragY / 160) : 1,
        transition: noticeDragRef.current.dragging ? "none" : "transform 180ms ease, opacity 180ms ease",
        touchAction: "none",
      }}
      onPointerDown={handleNoticePointerDown}
      onPointerMove={handleNoticePointerMove}
      onPointerUp={handleNoticePointerUp}
      onPointerCancel={handleNoticePointerUp}
      onClick={handleNoticeClick}
      aria-label={`查看 ${notice.title} 的新消息`}
    >
      <div className="chat-message-notice-info">
        {notice.avatar ? (
          <img src={notice.avatar} alt="" className="chat-message-notice-avatar" />
        ) : (
          <span className="chat-message-notice-avatar chat-message-notice-avatar-fallback">
            {notice.title[0] || "消"}
          </span>
        )}
        <div className="chat-message-notice-text">
          <span className="chat-message-notice-name">{notice.title}</span>
          <span className="chat-message-notice-body">{notice.body}</span>
        </div>
      </div>
      <span className="chat-message-notice-action">查看</span>
    </button>
  );
}
