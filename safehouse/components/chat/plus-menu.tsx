import {
  ImagePlus,
  Video,
  Paperclip,
  Play,
  RefreshCw,
  Gift,
  CreditCard,
  Mail,
  CalendarPlus,
  Smartphone,
  ScanEye,
} from "lucide-react";
import type { RichModalKind } from "./chat-text-input-bar";

type FutureAction = "invite" | "sharePhone" | "viewPhone";
type Props = {
  close: () => void;
  open: (kind: RichModalKind) => void;
  generating: boolean;
  more: () => void;
  reroll?: () => void;
  extensions?: Partial<Record<FutureAction, () => void>>;
};
export function PlusMenu({ close, open, generating, more, reroll, extensions }: Props) {
  const row = (Icon: typeof Gift, label: string, run?: () => void, busy = false) => (
    <button
      type="button"
      disabled={!run || busy}
      onClick={() => {
        close();
        run?.();
      }}
    >
      <Icon size={19} strokeWidth={1.75} />
      {label}
      {!run && <small>待开放</small>}
    </button>
  );
  return (
    <>
      <button
        type="button"
        aria-label="关闭更多功能"
        className="absolute inset-x-0 bottom-full h-screen"
        onClick={close}
      />
      <div className="chat-plus-menu" role="group" aria-label="发送与回应">
        {row(ImagePlus, "发图片", () => open("photo"))}
        {row(Video, "发视频", () => open("video"))}
        {row(Paperclip, "发文件", () => open("file"))}
        {row(Play, "继续回应", more, generating)}
        {row(RefreshCw, "重新生成", reroll, generating)}
        {row(Gift, "礼物", () => open("gift"))}
        {row(CreditCard, "转账", () => open("transfer"))}
        {row(Mail, "发红包", () => open("red_packet"))}
        {row(CalendarPlus, "发邀请函", extensions?.invite)}
        {row(Smartphone, "让 TA 看我的手机", extensions?.sharePhone)}
        {row(ScanEye, "看看 TA 的手机", extensions?.viewPhone)}
      </div>
    </>
  );
}
