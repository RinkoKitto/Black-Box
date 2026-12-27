import type { ChatMessage } from "@/lib/chat-storage";

export const noticeLabels = {
  favorite: "双方收藏消息",
  thought: "我收藏了心声",
  nickname: "备注变更",
  relation: "关系变更",
  avatar: "头像变更",
  tools: "工具调用提示",
};
type Kind = keyof typeof noticeLabels;
export type NoticePreferences = Partial<Record<Kind, boolean>>;

export function noticeKind(m: ChatMessage): Kind | undefined {
  if (m.mediaType === "tool_notice") return /失败|错误|⚠/.test(m.content) ? undefined : "tools";
  if (m.role !== "system" || m.mediaType || !m.content) return;
  if (m.noticeKind) return m.noticeKind;
  // Older records carry only the rendered line.
  if (m.content.startsWith("你收藏了")) return m.content.endsWith("心声") ? "thought" : "favorite";
  if (m.content.endsWith("收藏了你的一条消息")) return "favorite";
  if (/把对你的称呼改成了|的备注改成了|把你的备注改成了/.test(m.content)) return "nickname";
}
