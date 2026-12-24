"use client";

import { useRef, type ReactNode, type Ref } from "react";
import { ChevronLeft } from "lucide-react";

type PageShellProps = {
  title?: ReactNode;
  onBack?: () => void;
  leftAction?: ReactNode;
  rightAction?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  bodyRef?: Ref<HTMLDivElement>;
};

export function PageShell({ title = "", onBack, leftAction, rightAction, children, footer, className, bodyRef }: PageShellProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const edgeSwipeRef = useRef<{ x: number; y: number; edge: "left" | "right" } | null>(null);

  const onEdgeStart = (clientX: number, clientY: number) => {
    if (!onBack) return;
    const rect = shellRef.current?.getBoundingClientRect();
    if (!rect) return;
    const relX = clientX - rect.left;
    if (relX <= 28) {
      edgeSwipeRef.current = { x: clientX, y: clientY, edge: "left" };
    } else if (rect.width - relX <= 28) {
      edgeSwipeRef.current = { x: clientX, y: clientY, edge: "right" };
    } else {
      edgeSwipeRef.current = null;
    }
  };

  const onEdgeEnd = (clientX: number, clientY: number) => {
    const start = edgeSwipeRef.current;
    edgeSwipeRef.current = null;
    if (!start || !onBack) return;
    const dx = clientX - start.x;
    const dy = Math.abs(clientY - start.y);
    if (Math.abs(dx) < 60 || Math.abs(dx) < dy * 1.4) return;
    if ((start.edge === "left" && dx > 60) || (start.edge === "right" && dx < -60)) {
      onBack();
    }
  };

  return (
    <div
      ref={shellRef}
      onTouchStart={e => {
        const t = e.touches[0];
        if (t) onEdgeStart(t.clientX, t.clientY);
      }}
      onTouchEnd={e => {
        const t = e.changedTouches[0];
        if (t) onEdgeEnd(t.clientX, t.clientY);
      }}
      onPointerDown={e => {
        if (e.pointerType === "mouse") onEdgeStart(e.clientX, e.clientY);
      }}
      onPointerUp={e => {
        if (e.pointerType === "mouse") onEdgeEnd(e.clientX, e.clientY);
      }}
      className={`page-shell ${className ?? ""}`}
    >
      <header className="page-header" data-ui="header">
        <div className="page-header-safe-area" />
        <div className="page-header-content">
          {onBack ? (
            <button className="page-back-btn" type="button" onClick={onBack} aria-label="返回">
              <ChevronLeft size={24} strokeWidth={1.5} />
            </button>
          ) : leftAction ? (
            <span>{leftAction}</span>
          ) : (
            <span style={{ width: 40 }} />
          )}
          <span className="page-title">{title}</span>
          <span className="page-header-right">{rightAction ?? <span style={{ width: 40 }} />}</span>
        </div>
      </header>
      <div ref={bodyRef} className="page-body" data-ui="body">
        {children}
      </div>
      {footer}
    </div>
  );
}

/**
 * Floating overlay header for canvas-style pages (e.g. character page).
 * Uses absolute positioning + pointer-events-none so the canvas beneath
 * remains interactive. The back button uses pointer-events-auto.
 */
type PageOverlayHeaderProps = {
  title: ReactNode;
  onBack: () => void;
  rightAction?: ReactNode;
  className?: string;
};

export function PageOverlayHeader({ title, onBack, rightAction, className }: PageOverlayHeaderProps) {
  return (
    <header className={`page-header pointer-events-none absolute top-0 left-0 right-0 z-10 ${className ?? ""}`}>
      <div className="page-header-safe-area" />
      <div className="page-header-content">
        <button className="page-back-btn pointer-events-auto" type="button" onClick={onBack} aria-label="返回">
          <ChevronLeft size={24} strokeWidth={1.5} />
        </button>
        <span className="page-title">{title}</span>
        <span className="page-header-right pointer-events-auto">{rightAction ?? <span style={{ width: 40 }} />}</span>
      </div>
    </header>
  );
}
