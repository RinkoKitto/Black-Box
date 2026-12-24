"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Check, ChevronDown, Palette, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import {
  APP_STYLE_META,
  APP_STYLE_UPDATED_EVENT,
  buildEffectiveAppCss,
  loadAppStyle,
  saveAppStyle,
  type AppStyleId,
  type AppStyleState,
} from "@/lib/app-style-storage";

const ACCENT_SWATCHES = [
  { label: "默认", value: "" },
  { label: "晴空蓝", value: "#007aff" },
  { label: "樱花粉", value: "#f472b6" },
  { label: "薰衣紫", value: "#8b5cf6" },
  { label: "薄荷绿", value: "#10b981" },
  { label: "暖杏橘", value: "#f97316" },
  { label: "炭墨黑", value: "#1d1d1f" },
];

/**
 * Mounts scoped custom CSS for a single independent App.
 * Place inside a container that carries `data-app-style={appId}` (or `.chat-app` for chat).
 */
export function AppStyleInjector({ appId }: { appId: AppStyleId }) {
  const [state, setState] = useState<AppStyleState>(() =>
    typeof window !== "undefined" ? loadAppStyle(appId) : { css: "", accentColor: "", presets: [] },
  );

  useEffect(() => {
    setState(loadAppStyle(appId));
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ appId?: AppStyleId }>).detail;
      if (!detail?.appId || detail.appId === appId) {
        setState(loadAppStyle(appId));
      }
    };
    window.addEventListener(APP_STYLE_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(APP_STYLE_UPDATED_EVENT, onUpdate);
  }, [appId]);

  const effectiveCss = buildEffectiveAppCss(appId, state);
  if (!effectiveCss || appId === "chat") return null;

  return <SessionCustomCSS css={effectiveCss} scope={APP_STYLE_META[appId].scope} />;
}

export function AppStyleDrawer({
  appId,
  open,
  onClose,
}: {
  appId: AppStyleId;
  open: boolean;
  onClose: () => void;
}) {
  const meta = APP_STYLE_META[appId];
  const [state, setState] = useState<AppStyleState>(() => loadAppStyle(appId));
  const [cssDraft, setCssDraft] = useState("");
  const [presetName, setPresetName] = useState("");
  const [showSelectors, setShowSelectors] = useState(false);
  const [savedTip, setSavedTip] = useState(false);

  useEffect(() => {
    if (!open) return;
    const loaded = loadAppStyle(appId);
    setState(loaded);
    setCssDraft(loaded.css);
    setPresetName("");
    setSavedTip(false);
  }, [appId, open]);

  if (!open) return null;

  const host =
    typeof document !== "undefined"
      ? (document.querySelector(".phone-shell") ?? document.body)
      : null;
  if (!host) return null;

  const commit = (next: AppStyleState, showToast = true) => {
    setState(next);
    setCssDraft(next.css);
    saveAppStyle(appId, next);
    if (showToast) {
      setSavedTip(true);
      setTimeout(() => setSavedTip(false), 1400);
    }
  };

  const handleApplyCss = () => {
    commit({ ...state, css: cssDraft });
  };

  const handleSavePreset = () => {
    const trimmedName = presetName.trim() || `方案 ${state.presets.length + 1}`;
    const newPreset = {
      id: `preset_${Date.now()}`,
      name: trimmedName,
      css: cssDraft,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    const next: AppStyleState = {
      ...state,
      css: cssDraft,
      presets: [newPreset, ...state.presets],
    };
    setPresetName("");
    commit(next);
  };

  const handleDeletePreset = (id: string) => {
    commit({ ...state, presets: state.presets.filter((p) => p.id !== id) }, false);
  };

  const handleReset = () => {
    commit({ ...state, css: "", accentColor: "" });
  };

  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 930,
        background: "rgba(15, 23, 42, 0.34)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxHeight: "84%",
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          background: "#f7f7f9",
          boxShadow: "0 -12px 36px rgba(15, 23, 42, 0.2)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 16px 12px",
            background: "#ffffff",
            borderBottom: "1px solid rgba(15, 23, 42, 0.06)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                width: 28,
                height: 28,
                borderRadius: 9,
                background: "linear-gradient(135deg, #93c5fd 0%, #c4b5fd 100%)",
                color: "#ffffff",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Palette size={15} />
            </span>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "#1d1d1f" }}>{meta.title}</div>
              <div style={{ fontSize: 11, color: "#8e8e93" }}>仅对当前 App 生效，不串台</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            style={{
              width: 30,
              height: 30,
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
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "14px 14px calc(24px + env(safe-area-inset-bottom, 0px))",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          {/* 1. Quick accent color */}
          <div
            style={{
              background: "#ffffff",
              borderRadius: 16,
              padding: "12px 14px",
              border: "1px solid rgba(15,23,42,0.04)",
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 600, color: "#6b7280", marginBottom: 10 }}>
              快捷主题色调
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {ACCENT_SWATCHES.map((sw) => {
                const active = state.accentColor === sw.value;
                return (
                  <button
                    key={sw.label}
                    type="button"
                    onClick={() => commit({ ...state, accentColor: sw.value })}
                    style={{
                      padding: "5px 10px",
                      borderRadius: 999,
                      border: active ? "1.5px solid #007aff" : "1px solid #e5e7eb",
                      background: active ? "#eff6ff" : "#ffffff",
                      color: active ? "#007aff" : "#374151",
                      fontSize: 12,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      cursor: "pointer",
                    }}
                  >
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: "50%",
                        background: sw.value || "conic-gradient(#93c5fd, #fbcfe8, #a7f3d0, #93c5fd)",
                        border: "1px solid rgba(15,23,42,0.12)",
                      }}
                    />
                    {sw.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Built-in starter presets (especially for Chat) */}
          {meta.starters && meta.starters.length > 0 ? (
            <div
              style={{
                background: "#ffffff",
                borderRadius: 16,
                padding: "12px 14px",
                border: "1px solid rgba(15,23,42,0.04)",
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 600, color: "#6b7280", marginBottom: 8 }}>
                内置基础方案（一键套用后再微调）
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {meta.starters.map((st) => (
                  <button
                    key={st.name}
                    type="button"
                    onClick={() => commit({ ...state, css: st.css, accentColor: "" })}
                    style={{
                      padding: "6px 12px",
                      borderRadius: 999,
                      border: "1px solid #dbeafe",
                      background: "#f0f7ff",
                      color: "#1d4ed8",
                      fontSize: 12,
                      fontWeight: 500,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      cursor: "pointer",
                    }}
                  >
                    <Sparkles size={12} /> {st.name}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* 3. Custom CSS editor */}
          <div
            style={{
              background: "#ffffff",
              borderRadius: 16,
              padding: "12px 14px",
              border: "1px solid rgba(15,23,42,0.04)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: "#6b7280" }}>自定义 CSS 代码</span>
              <button
                type="button"
                onClick={handleReset}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "#ef4444",
                  fontSize: 12,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  cursor: "pointer",
                }}
              >
                <RotateCcw size={12} /> 恢复默认
              </button>
            </div>

            <textarea
              value={cssDraft}
              onChange={(e) => setCssDraft(e.target.value)}
              rows={7}
              spellCheck={false}
              placeholder={`直接粘贴 ${meta.title} 的 CSS 代码，支持 @import 字体...`}
              style={{
                width: "100%",
                padding: 10,
                borderRadius: 12,
                border: "1px solid #e5e7eb",
                background: "#f9fafb",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                fontSize: 12,
                lineHeight: 1.5,
                color: "#1f2937",
                outline: "none",
                resize: "vertical",
                boxSizing: "border-box",
              }}
            />

            <div style={{ display: "flex", gap: 8 }}>
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="给这套 CSS 起个名字（可选）"
                style={{
                  flex: 1,
                  padding: "7px 10px",
                  borderRadius: 10,
                  border: "1px solid #e5e7eb",
                  background: "#ffffff",
                  fontSize: 12.5,
                  color: "#1d1d1f",
                  outline: "none",
                }}
              />
              <button
                type="button"
                onClick={handleSavePreset}
                style={{
                  padding: "7px 12px",
                  borderRadius: 10,
                  border: "1px solid #dbeafe",
                  background: "#eff6ff",
                  color: "#2563eb",
                  fontSize: 12.5,
                  fontWeight: 500,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                存为方案
              </button>
              <button
                type="button"
                onClick={handleApplyCss}
                style={{
                  padding: "7px 14px",
                  borderRadius: 10,
                  border: "none",
                  background: "#007aff",
                  color: "#ffffff",
                  fontSize: 12.5,
                  fontWeight: 600,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                {savedTip ? <Check size={13} /> : null}
                {savedTip ? "已应用" : "应用"}
              </button>
            </div>

            {/* Selector cheatsheet */}
            <button
              type="button"
              onClick={() => setShowSelectors((v) => !v)}
              style={{
                border: "none",
                background: "transparent",
                padding: 0,
                display: "flex",
                alignItems: "center",
                gap: 4,
                fontSize: 11.5,
                color: "#8e8e93",
                cursor: "pointer",
              }}
            >
              <span>常用选择器速查</span>
              <ChevronDown
                size={13}
                style={{ transform: showSelectors ? "rotate(180deg)" : "none", transition: "transform 0.2s" }}
              />
            </button>
            {showSelectors ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "6px 8px", borderRadius: 10, background: "#f8fafc" }}>
                {meta.selectors.map((sel) => (
                  <div key={sel.code} style={{ fontSize: 11, color: "#4b5563", display: "flex", gap: 6 }}>
                    <code style={{ color: "#2563eb", fontFamily: "ui-monospace, monospace" }}>{sel.code}</code>
                    <span>— {sel.desc}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {/* 4. Saved presets list */}
          {state.presets.length > 0 ? (
            <div
              style={{
                background: "#ffffff",
                borderRadius: 16,
                padding: "10px 14px",
                border: "1px solid rgba(15,23,42,0.04)",
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 600, color: "#6b7280", marginBottom: 6 }}>
                已保存方案
              </div>
              {state.presets.map((p, idx) => (
                <div
                  key={p.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 0",
                    borderTop: idx > 0 ? "1px solid #f2f2f6" : "none",
                  }}
                >
                  <Bookmark size={14} style={{ color: "#3b82f6", flexShrink: 0 }} />
                  <button
                    type="button"
                    onClick={() => commit({ ...state, css: p.css })}
                    style={{
                      flex: 1,
                      border: "none",
                      background: "transparent",
                      textAlign: "left",
                      fontSize: 13,
                      color: "#1d1d1f",
                      cursor: "pointer",
                    }}
                  >
                    {p.name}
                    <span style={{ marginLeft: 8, fontSize: 11, color: "#9ca3af" }}>{p.updatedAt}</span>
                  </button>
                  <button
                    type="button"
                    aria-label="删除方案"
                    onClick={() => handleDeletePreset(p.id)}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "#f87171",
                      cursor: "pointer",
                      padding: 4,
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    host,
  );
}

/** Compact palette trigger button to place in any App's header or settings */
export function AppStyleButton({
  appId,
  label,
}: {
  appId: AppStyleId;
  label?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={APP_STYLE_META[appId].title}
        aria-label={APP_STYLE_META[appId].title}
        style={{
          height: 30,
          padding: label ? "0 10px" : "0 8px",
          borderRadius: 999,
          border: "1px solid rgba(15, 23, 42, 0.08)",
          background: "rgba(255, 255, 255, 0.82)",
          backdropFilter: "blur(10px)",
          WebkitBackdropFilter: "blur(10px)",
          color: "#3b82f6",
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          fontSize: 12,
          fontWeight: 500,
          cursor: "pointer",
          flexShrink: 0,
        }}
      >
        <Palette size={14} strokeWidth={1.9} />
        {label ? <span>{label}</span> : null}
      </button>
      <AppStyleDrawer appId={appId} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
