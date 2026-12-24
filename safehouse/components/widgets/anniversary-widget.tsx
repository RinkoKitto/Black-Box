"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";

/**
 * Pure calendar-day difference: local today minus startDate (YYYY-MM-DD),
 * NO +1 offset and immune to timezone drift.
 * Example: 2024-12-19 -> 2026-12-25 = exactly 736 days.
 */
function calcAnniversaryDays(startDateStr: string): number {
  const m = startDateStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return 0;
  const startUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((todayUtc - startUtc) / 86400000));
}

function formatDotDate(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return iso;
  return `${m[1]}.${String(Number(m[2])).padStart(2, "0")}.${String(Number(m[3])).padStart(2, "0")}`;
}

export function AnniversaryWidget({
  config,
  widgetId,
  onConfigChange,
  preview,
}: {
  config?: Record<string, unknown>;
  widgetId: string;
  onConfigChange?: (widgetId: string, config: Record<string, unknown>) => void;
  preview?: boolean;
}) {
  const characters = useMemo(
    () => (typeof window !== "undefined" ? loadCharacters() : []),
    [],
  );

  const savedCharId = typeof config?.charId === "string" ? config.charId : "";
  const selectedChar =
    characters.find((c) => c.id === savedCharId) ?? characters[0] ?? null;

  const userIdentity = useMemo(
    () => (typeof window !== "undefined" ? resolveUserIdentity(selectedChar?.id) : null),
    [selectedChar?.id],
  );

  const title =
    typeof config?.title === "string" && config.title.trim()
      ? config.title.trim()
      : "恋爱纪念";
  const startDate =
    typeof config?.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(config.startDate)
      ? config.startDate
      : "2024-12-19";

  const days = calcAnniversaryDays(startDate);

  const [editing, setEditing] = useState(false);
  const [draftCharId, setDraftCharId] = useState(selectedChar?.id ?? "");
  const [draftTitle, setDraftTitle] = useState(title);
  const [draftDate, setDraftDate] = useState(startDate);

  const openEditor = () => {
    if (preview) return;
    setDraftCharId(selectedChar?.id ?? "");
    setDraftTitle(title);
    setDraftDate(startDate);
    setEditing(true);
  };

  const handleSave = () => {
    onConfigChange?.(widgetId, {
      charId: draftCharId,
      title: draftTitle.trim() || "恋爱纪念",
      startDate: draftDate || startDate,
    });
    setEditing(false);
  };

  const host =
    typeof document !== "undefined"
      ? (document.querySelector(".phone-shell") ?? document.body)
      : null;

  const userAvatar = userIdentity?.avatarUrl || "";
  const charAvatar = selectedChar?.avatar || "";

  return (
    <>
      <div
        role={preview ? undefined : "button"}
        tabIndex={preview ? undefined : 0}
        onClick={openEditor}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") openEditor();
        }}
        style={{
          width: "100%",
          height: "100%",
          borderRadius: 22,
          background: "rgba(255, 255, 255, 0.26)",
          backdropFilter: "blur(18px) saturate(135%)",
          WebkitBackdropFilter: "blur(18px) saturate(135%)",
          border: "1px solid rgba(255, 255, 255, 0.54)",
          boxShadow: "0 8px 24px rgba(15, 23, 42, 0.12)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "12px 10px 11px",
          boxSizing: "border-box",
          cursor: preview ? "default" : "pointer",
          userSelect: "none",
          color: "#ffffff",
          overflow: "hidden",
        }}
      >
        {/* Top: Days counter */}
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            gap: 3,
            textShadow: "0 2px 10px rgba(0, 0, 0, 0.22)",
            lineHeight: 1,
          }}
        >
          <span
            style={{
              fontSize: 32,
              fontWeight: 700,
              letterSpacing: "-0.03em",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {days}
          </span>
          <span style={{ fontSize: 13, fontWeight: 600, opacity: 0.92 }}>天</span>
        </div>

        {/* Middle: Overlapping couple avatars with delicate heart outline */}
        <div
          style={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            height: 50,
            width: 92,
          }}
        >
          <svg
            viewBox="0 0 100 58"
            style={{
              position: "absolute",
              inset: -4,
              width: "calc(100% + 8px)",
              height: "calc(100% + 8px)",
              pointerEvents: "none",
              opacity: 0.72,
            }}
            fill="none"
          >
            <path
              d="M50 53 C32 41 12 31 12 18 C12 9 20 3 29 3 C37 3 45 8 50 15 C55 8 63 3 71 3 C80 3 88 9 88 18 C88 31 68 41 50 53 Z"
              stroke="rgba(255,255,255,0.85)"
              strokeWidth="1.4"
            />
          </svg>
          <div
            style={{
              width: 46,
              height: 46,
              borderRadius: "50%",
              border: "2px solid #ffffff",
              overflow: "hidden",
              background: "rgba(255,255,255,0.35)",
              boxShadow: "0 3px 10px rgba(0,0,0,0.18)",
              marginRight: -8,
              zIndex: 2,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 14,
              fontWeight: 600,
            }}
          >
            {userAvatar ? (
              <img
                src={userAvatar}
                alt={userIdentity?.name || "我"}
                style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
              />
            ) : (
              <span>{(userIdentity?.name || "我").slice(0, 1)}</span>
            )}
          </div>
          <div
            style={{
              width: 46,
              height: 46,
              borderRadius: "50%",
              border: "2px solid #ffffff",
              overflow: "hidden",
              background: "rgba(255,255,255,0.35)",
              boxShadow: "0 3px 10px rgba(0,0,0,0.18)",
              marginLeft: -8,
              zIndex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 14,
              fontWeight: 600,
            }}
          >
            {charAvatar ? (
              <img
                src={charAvatar}
                alt={selectedChar?.name || "TA"}
                style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
              />
            ) : (
              <span>{(selectedChar?.name || "TA").slice(0, 1)}</span>
            )}
          </div>
        </div>

        {/* Bottom: Title & start date */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 2,
            textShadow: "0 1px 6px rgba(0, 0, 0, 0.28)",
            width: "100%",
          }}
        >
          <div
            style={{
              fontSize: 12.5,
              fontWeight: 600,
              maxWidth: "100%",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {title}
          </div>
          <div style={{ fontSize: 10.5, opacity: 0.88, letterSpacing: "0.02em" }}>
            {formatDotDate(startDate)}
          </div>
        </div>
      </div>

      {/* Config modal */}
      {editing && host
        ? createPortal(
            <div
              onClick={() => setEditing(false)}
              style={{
                position: "fixed",
                inset: 0,
                zIndex: 920,
                background: "rgba(15, 23, 42, 0.32)",
                backdropFilter: "blur(8px)",
                WebkitBackdropFilter: "blur(8px)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 16,
              }}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: "100%",
                  maxWidth: 340,
                  borderRadius: 22,
                  background: "#f5f5f7",
                  boxShadow: "0 20px 50px rgba(15, 23, 42, 0.24)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "14px 16px",
                    background: "#ffffff",
                    borderBottom: "1px solid rgba(15,23,42,0.06)",
                  }}
                >
                  <span style={{ fontSize: 16, fontWeight: 700, color: "#1d1d1f" }}>
                    设定纪念日组件
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    aria-label="关闭"
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: "50%",
                      border: "none",
                      background: "#f3f4f6",
                      color: "#4b5563",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>

                <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 12.5, color: "#6b7280" }}>选择角色</span>
                    <select
                      value={draftCharId}
                      onChange={(e) => setDraftCharId(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "10px 12px",
                        borderRadius: 12,
                        border: "1px solid #e5e7eb",
                        background: "#ffffff",
                        fontSize: 14,
                        color: "#1d1d1f",
                        outline: "none",
                      }}
                    >
                      {characters.length === 0 ? (
                        <option value="">暂无角色</option>
                      ) : (
                        characters.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 12.5, color: "#6b7280" }}>组件标题</span>
                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      placeholder="例如：恋爱纪念"
                      style={{
                        width: "100%",
                        padding: "10px 12px",
                        borderRadius: 12,
                        border: "1px solid #e5e7eb",
                        background: "#ffffff",
                        fontSize: 14,
                        color: "#1d1d1f",
                        outline: "none",
                        boxSizing: "border-box",
                      }}
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 12.5, color: "#6b7280" }}>纪念日</span>
                    <input
                      type="date"
                      value={draftDate}
                      onChange={(e) => setDraftDate(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "10px 12px",
                        borderRadius: 12,
                        border: "1px solid #e5e7eb",
                        background: "#ffffff",
                        fontSize: 14,
                        color: "#1d1d1f",
                        outline: "none",
                        boxSizing: "border-box",
                      }}
                    />
                  </label>
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: 8,
                    padding: "12px 16px",
                    background: "#ffffff",
                    borderTop: "1px solid rgba(15,23,42,0.06)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    style={{
                      padding: "8px 16px",
                      borderRadius: 12,
                      border: "none",
                      background: "#ededf0",
                      color: "#4b5563",
                      fontSize: 13.5,
                      cursor: "pointer",
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    style={{
                      padding: "8px 18px",
                      borderRadius: 12,
                      border: "none",
                      background: "#007aff",
                      color: "#ffffff",
                      fontSize: 13.5,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    保存
                  </button>
                </div>
              </div>
            </div>,
            host,
          )
        : null}
    </>
  );
}
