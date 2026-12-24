"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Box, Download, LayoutGrid, Maximize2, Pencil, X } from "lucide-react";
import { loadDIYTemplates, saveDIYTemplates } from "@/lib/widget-storage";
import type { DIYWidgetTemplate, WidgetInstance } from "@/lib/widget-types";

function splitHtmlCss(raw: string): { html: string; css: string } {
  const match = raw.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  if (!match) return { html: raw.trim(), css: "" };
  const css = match[1].trim();
  const html = raw.replace(match[0], "").trim();
  return { html, css };
}

export function WidgetQuickMenu({
  widget,
  anchor,
  onClose,
  onEditContent,
  onChangeStyle,
  onEditHomeScreen,
}: {
  widget: WidgetInstance;
  anchor: { x: number; y: number };
  onClose: () => void;
  onEditContent: (widget: WidgetInstance) => void;
  onChangeStyle: () => void;
  onEditHomeScreen: () => void;
}) {
  const host = typeof document !== "undefined" ? (document.querySelector(".phone-shell") ?? document.body) : null;
  if (!host) return null;

  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 900,
        background: "rgba(15, 23, 42, 0.16)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 210,
          borderRadius: 18,
          background: "rgba(255, 255, 255, 0.92)",
          backdropFilter: "blur(20px)",
          WebkitBackdropFilter: "blur(20px)",
          boxShadow: "0 14px 36px rgba(15, 23, 42, 0.18)",
          border: "1px solid rgba(255, 255, 255, 0.85)",
          overflow: "hidden",
          transform: anchor.y > 0 ? "translateY(0)" : undefined,
        }}
      >
        <button
          type="button"
          onClick={() => {
            onClose();
            onEditContent(widget);
          }}
          style={{
            width: "100%",
            padding: "13px 16px",
            border: "none",
            background: "transparent",
            display: "flex",
            alignItems: "center",
            gap: 12,
            fontSize: 14,
            color: "#1d1d1f",
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <Pencil size={16} strokeWidth={1.8} style={{ color: "#374151" }} />
          <span>编辑内容</span>
        </button>

        <div style={{ height: 1, background: "rgba(15,23,42,0.07)" }} />

        <button
          type="button"
          onClick={() => {
            onClose();
            onChangeStyle();
          }}
          style={{
            width: "100%",
            padding: "13px 16px",
            border: "none",
            background: "transparent",
            display: "flex",
            alignItems: "center",
            gap: 12,
            fontSize: 14,
            color: "#1d1d1f",
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <LayoutGrid size={16} strokeWidth={1.8} style={{ color: "#374151" }} />
          <span>更换样式</span>
        </button>

        <div style={{ height: 1, background: "rgba(15,23,42,0.07)" }} />

        <button
          type="button"
          onClick={() => {
            onClose();
            onEditHomeScreen();
          }}
          style={{
            width: "100%",
            padding: "13px 16px",
            border: "none",
            background: "transparent",
            display: "flex",
            alignItems: "center",
            gap: 12,
            fontSize: 14,
            color: "#1d1d1f",
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <Box size={16} strokeWidth={1.8} style={{ color: "#374151" }} />
          <span>编辑主画面</span>
        </button>
      </div>
    </div>,
    host,
  );
}

export function AdvancedWidgetCodeModal({
  widget,
  onClose,
  onSaved,
}: {
  widget: WidgetInstance;
  onClose: () => void;
  onSaved: (notice: string) => void;
}) {
  const [template, setTemplate] = useState<DIYWidgetTemplate | null>(null);
  const [name, setName] = useState("");
  const [htmlCode, setHtmlCode] = useState("");
  const [cssCode, setCssCode] = useState("");
  const [expandHtml, setExpandHtml] = useState(false);
  const [expandCss, setExpandCss] = useState(false);

  useEffect(() => {
    const list = loadDIYTemplates();
    const found = list.find((t) => t.id === widget.type) ?? null;
    setTemplate(found);
    if (found) {
      setName(found.name);
      const split = splitHtmlCss(found.htmlString || "");
      setHtmlCode(split.html);
      setCssCode(split.css);
    } else {
      setName("自定义组件");
      setHtmlCode(`<div class="card">在这里编写组件 HTML</div>`);
      setCssCode(`.card { width: 100%; height: 100%; border-radius: 20px; background: rgba(255,255,255,0.85); display: flex; align-items: center; justify-content: center; font-size: 13px; color: #1d1d1f; }`);
    }
  }, [widget.type]);

  const handleSave = () => {
    const combined = `${cssCode.trim() ? `<style>\n${cssCode.trim()}\n</style>\n` : ""}${htmlCode.trim()}`;
    const list = loadDIYTemplates();
    if (template) {
      const next = list.map((t) =>
        t.id === template.id ? { ...t, name: name.trim() || t.name, mode: "code" as const, htmlString: combined } : t,
      );
      saveDIYTemplates(next);
      onSaved(`已保存组件「${name.trim() || template.name}」`);
    } else {
      const nextTpl: DIYWidgetTemplate = {
        id: `diy-custom-${Date.now()}`,
        name: name.trim() || "自定义组件",
        size: widget.size,
        mode: "code",
        htmlString: combined,
      };
      saveDIYTemplates([nextTpl, ...list]);
      onSaved(`已新建自定义组件「${nextTpl.name}」，可在小组件库添加`);
    }
    onClose();
  };

  const handleExport = () => {
    const payload = JSON.stringify({ name: name.trim() || "自定义组件", size: widget.size, html: htmlCode, css: cssCode }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(name.trim() || "widget").replace(/[\\/:*?"<>|]/g, "_")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const host = typeof document !== "undefined" ? (document.querySelector(".phone-shell") ?? document.body) : null;
  if (!host) return null;

  const htmlLines = htmlCode ? htmlCode.split("\n").length : 0;
  const cssLines = cssCode ? cssCode.split("\n").length : 0;

  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 920,
        background: "rgba(15, 23, 42, 0.35)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 12,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 380,
          maxHeight: "88%",
          borderRadius: 22,
          background: "#f7f7f9",
          boxShadow: "0 20px 50px rgba(15, 23, 42, 0.25)",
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
            padding: "14px 16px 10px",
            borderBottom: "1px solid rgba(15,23,42,0.06)",
            background: "#ffffff",
          }}
        >
          <span style={{ fontSize: 16, fontWeight: 700, color: "#1d1d1f" }}>高级自定义组件</span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              onClick={handleExport}
              style={{
                padding: "4px 10px",
                borderRadius: 10,
                border: "1px solid #e5e7eb",
                background: "#ffffff",
                color: "#4b5563",
                fontSize: 12,
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                cursor: "pointer",
              }}
            >
              <Download size={13} /> 导出
            </button>
            <button
              type="button"
              onClick={onClose}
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
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: "auto", padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 5 }}>组件名称</div>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="输入组件名称"
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 12,
                border: "1px solid #e5e7eb",
                background: "#ffffff",
                fontSize: 13.5,
                color: "#1d1d1f",
                outline: "none",
                boxSizing: "border-box",
              }}
            />
          </div>

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
              <span style={{ fontSize: 12, color: "#6b7280" }}>HTML（支持直接粘贴代码）</span>
              <span style={{ fontSize: 11, color: "#9ca3af", display: "inline-flex", alignItems: "center", gap: 6 }}>
                共 {htmlLines} 行
                <button
                  type="button"
                  onClick={() => setExpandHtml((v) => !v)}
                  style={{ border: "none", background: "transparent", color: "#6b7280", cursor: "pointer", padding: 0 }}
                >
                  <Maximize2 size={12} />
                </button>
              </span>
            </div>
            <textarea
              value={htmlCode}
              onChange={(e) => setHtmlCode(e.target.value)}
              rows={expandHtml ? 12 : 6}
              spellCheck={false}
              style={{
                width: "100%",
                padding: 10,
                borderRadius: 14,
                border: "1px solid #e5e7eb",
                background: "#ffffff",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                fontSize: 12,
                lineHeight: 1.5,
                color: "#1f2937",
                outline: "none",
                resize: "vertical",
                boxSizing: "border-box",
              }}
            />
          </div>

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
              <span style={{ fontSize: 12, color: "#6b7280" }}>CSS（支持编写样式）</span>
              <span style={{ fontSize: 11, color: "#9ca3af", display: "inline-flex", alignItems: "center", gap: 6 }}>
                共 {cssLines} 行
                <button
                  type="button"
                  onClick={() => setExpandCss((v) => !v)}
                  style={{ border: "none", background: "transparent", color: "#6b7280", cursor: "pointer", padding: 0 }}
                >
                  <Maximize2 size={12} />
                </button>
              </span>
            </div>
            <textarea
              value={cssCode}
              onChange={(e) => setCssCode(e.target.value)}
              rows={expandCss ? 12 : 6}
              spellCheck={false}
              style={{
                width: "100%",
                padding: 10,
                borderRadius: 14,
                border: "1px solid #e5e7eb",
                background: "#ffffff",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                fontSize: 12,
                lineHeight: 1.5,
                color: "#1f2937",
                outline: "none",
                resize: "vertical",
                boxSizing: "border-box",
              }}
            />
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            padding: "10px 14px",
            borderTop: "1px solid rgba(15,23,42,0.06)",
            background: "#ffffff",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "8px 16px",
              borderRadius: 12,
              border: "1px solid #e5e7eb",
              background: "#ffffff",
              color: "#4b5563",
              fontSize: 13,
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
              background: "#3b82f6",
              color: "#ffffff",
              fontSize: 13,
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
  );
}
