"use client";

import type { CSSProperties, ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";

export type PastelTone =
  | "sky"
  | "blue"
  | "indigo"
  | "lavender"
  | "purple"
  | "pink"
  | "rose"
  | "coral"
  | "mint"
  | "teal"
  | "lime"
  | "amber"
  | "slate"
  | "danger";

export const PASTEL_GRADIENTS: Record<PastelTone, string> = {
  sky: "linear-gradient(135deg, #bae6fd 0%, #8ec8fb 100%)",
  blue: "linear-gradient(135deg, #93c5fd 0%, #6ea8fe 100%)",
  indigo: "linear-gradient(135deg, #c7d2fe 0%, #99a8f8 100%)",
  lavender: "linear-gradient(135deg, #ddd6fe 0%, #b8a3fa 100%)",
  purple: "linear-gradient(135deg, #d8b4fe 0%, #a88bfa 100%)",
  pink: "linear-gradient(135deg, #fbcfe8 0%, #f49ac8 100%)",
  rose: "linear-gradient(135deg, #fecdd3 0%, #fb8da0 100%)",
  coral: "linear-gradient(135deg, #fed7aa 0%, #fb926c 100%)",
  mint: "linear-gradient(135deg, #a7f3d0 0%, #6ee7b7 100%)",
  teal: "linear-gradient(135deg, #99f6e4 0%, #5eead4 100%)",
  lime: "linear-gradient(135deg, #d9f99d 0%, #a3e635 100%)",
  amber: "linear-gradient(135deg, #fde68a 0%, #fbbf24 100%)",
  slate: "linear-gradient(135deg, #e2e8f0 0%, #cbd5e1 100%)",
  danger: "linear-gradient(135deg, #fca5a5 0%, #f87171 100%)",
};

export function SoftIosBadge({
  tone = "sky",
  children,
  size = 28,
}: {
  tone?: PastelTone;
  children: ReactNode;
  size?: number;
}) {
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.29),
        background: PASTEL_GRADIENTS[tone],
        color: "#ffffff",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.45), 0 1px 2px rgba(15,23,42,0.06)",
      }}
    >
      {children}
    </span>
  );
}

export function SoftIosSwitch({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      style={{
        width: 44,
        height: 26,
        borderRadius: 999,
        padding: 2,
        border: "none",
        background: checked ? "#34c759" : "#e5e5ea",
        transition: "background-color 0.2s ease",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: checked ? "flex-end" : "flex-start",
        cursor: disabled ? "not-allowed" : "pointer",
        flexShrink: 0,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span
        style={{
          width: 22,
          height: 22,
          borderRadius: "50%",
          background: "#ffffff",
          boxShadow: "0 1px 3px rgba(0,0,0,0.18)",
          transition: "transform 0.2s ease",
        }}
      />
    </button>
  );
}

/** Always-visible floating circular back button at top-left even after scrolling */
export function SoftIosFloatingBack({ onBack }: { onBack: () => void }) {
  return (
    <button
      type="button"
      onClick={onBack}
      aria-label="返回"
      className="soft-ios-floating-back"
    >
      <ChevronLeft size={18} strokeWidth={2} />
    </button>
  );
}

export function SoftIosLargeHeader({
  title,
  rightAction,
}: {
  title: string;
  onBack?: () => void;
  rightAction?: ReactNode;
}) {
  return (
    <div style={{ padding: "4px 2px 10px" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          minHeight: 34,
          marginBottom: 8,
        }}
      >
        {rightAction ? <div>{rightAction}</div> : null}
      </div>
      <h1
        style={{
          margin: 0,
          fontSize: 25,
          fontWeight: 700,
          letterSpacing: "-0.02em",
          color: "#1d1d1f",
          lineHeight: 1.2,
          paddingLeft: 2,
        }}
      >
        {title}
      </h1>
    </div>
  );
}

export function SoftIosSearchBar({
  value,
  onChange,
  placeholder = "搜索设置项",
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}) {
  return (
    <div style={{ position: "relative", marginBottom: 14 }}>
      <Search
        size={14}
        style={{
          position: "absolute",
          left: 12,
          top: "50%",
          transform: "translateY(-50%)",
          color: "#8e8e93",
          pointerEvents: "none",
        }}
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="soft-ios-search"
      />
      {value ? (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={() => onChange("")}
          style={{
            position: "absolute",
            right: 8,
            top: "50%",
            transform: "translateY(-50%)",
            border: "none",
            background: "transparent",
            color: "#8e8e93",
            cursor: "pointer",
            padding: 3,
            display: "inline-flex",
          }}
        >
          <X size={14} />
        </button>
      ) : null}
    </div>
  );
}

export function SoftIosCard({
  title,
  children,
  style,
}: {
  title?: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div className="soft-ios-card" style={style}>
      {title ? (
        <div
          style={{
            fontSize: 11.5,
            fontWeight: 500,
            color: "#8e8e93",
            padding: "11px 15px 4px",
            letterSpacing: "0.01em",
          }}
        >
          {title}
        </div>
      ) : null}
      {children}
    </div>
  );
}

export function SoftIosDivider() {
  return (
    <div
      style={{
        height: 1,
        background: "rgba(15, 23, 42, 0.06)",
        marginLeft: 54,
        marginRight: 14,
      }}
    />
  );
}

export function SoftIosRow({
  tone = "sky",
  icon,
  label,
  value,
  trailing,
  showChevron = false,
  onClick,
  danger = false,
  first = false,
}: {
  tone?: PastelTone;
  icon: ReactNode;
  label: string;
  value?: ReactNode;
  trailing?: ReactNode;
  showChevron?: boolean;
  onClick?: () => void;
  danger?: boolean;
  first?: boolean;
}) {
  const interactive = Boolean(onClick);
  const content = (
    <>
      <SoftIosBadge tone={tone}>{icon}</SoftIosBadge>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 14,
          fontWeight: 400,
          color: danger ? "#ef4444" : "#1d1d1f",
          textAlign: "left",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {label}
      </span>
      {value !== undefined && value !== null && value !== "" ? (
        <span
          style={{
            fontSize: 12.5,
            color: "#8e8e93",
            flexShrink: 0,
            maxWidth: 120,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {value}
        </span>
      ) : null}
      {trailing}
      {showChevron ? (
        <ChevronRight size={15} strokeWidth={1.8} style={{ color: "#c7c7cc", flexShrink: 0 }} />
      ) : null}
    </>
  );

  const rowStyle: CSSProperties = {
    width: "100%",
    minHeight: 48,
    padding: "10px 14px",
    display: "flex",
    alignItems: "center",
    gap: 12,
    border: "none",
    background: "transparent",
    cursor: interactive ? "pointer" : "default",
    boxSizing: "border-box",
  };

  return (
    <>
      {!first ? <SoftIosDivider /> : null}
      {interactive ? (
        <button type="button" onClick={onClick} style={rowStyle}>
          {content}
        </button>
      ) : (
        <div style={rowStyle}>{content}</div>
      )}
    </>
  );
}
