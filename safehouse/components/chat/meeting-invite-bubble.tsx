import type { ChatMessage } from "@/lib/chat/types";
import { loadChatAppSettings, resolveMeetingInviteCardConfig } from "@/lib/chat-storage";
import { getRegisteredApp } from "@/lib/core/app-registry";
import { CustomStatusFrame } from "./custom-status-frame";

export function MeetingInviteBubble({
  msg,
  charName,
  onAction,
}: {
  msg: ChatMessage;
  charName?: string;
  onAction?: (msg: ChatMessage, action: "accept" | "decline") => void;
}) {
  if (!getRegisteredApp("feature:meet")) return <span>见面邀请函 · 线下未安装</span>;
  const status = msg.mediaData?.meetingInviteStatus || "pending";
  const outgoing = msg.role === "user";
  const resolvedLabel = outgoing ? "邀请已取消" : "已选择不见面";
  const config = resolveMeetingInviteCardConfig(loadChatAppSettings());
  const inviter = msg.mediaData?.meetingInviteCharacterName || charName || "他";
  const raw = [
    `邀请人=${inviter}`,
    `标题=${inviter}想邀请你见面，是否同意？`,
    "说明=同意后进入线下，结束时将见面记录同步到这里。",
    `状态=${status}`,
  ].join("\n");
  if (!outgoing && status === "pending" && config.mode === "custom" && config.renderHtml.trim()) {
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
      <strong className="meeting-invite-title">
        {outgoing ? "你发出了见面邀请" : (charName || "TA") + " 想邀请你见面"}
      </strong>
      <p className="meeting-invite-desc">
        {outgoing ? msg.content : "同意后进入线下，结束时将见面记录同步到这里。"}
      </p>
      {status === "pending" ? (
        <div className="meeting-invite-actions">
          <button type="button" className="meeting-invite-decline" onClick={() => onAction?.(msg, "decline")}>
            {outgoing ? "取消邀请" : "暂不见面"}
          </button>
          <button type="button" className="meeting-invite-accept" onClick={() => onAction?.(msg, "accept")}>
            {outgoing ? "开始见面" : "同意"}
          </button>
        </div>
      ) : status === "accepted" ? (
        <button type="button" className="meeting-invite-accept" onClick={() => onAction?.(msg, "accept")}>
          打开见面记录
        </button>
      ) : (
        <div className="meeting-invite-result">{resolvedLabel}</div>
      )}
    </section>
  );
}
