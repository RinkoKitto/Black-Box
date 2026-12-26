import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Scaling, X } from "lucide-react";
import { getGridGeometry } from "@/lib/desktop-grid-layout";
import { fitRect, intersects, resizeFromEdge, widgetConflict, widgetRect, withRect } from "@/lib/widget-geometry";
import { GRID_COLS, GRID_ROWS, WIDGET_SIZE_CELLS, type WidgetInstance, type WidgetRect } from "@/lib/widget-types";
import type { IconPosition } from "@/lib/desktop-config";

export function frameStyle(rect: WidgetRect): CSSProperties {
  const { x, y, width, height } = rect;
  return {
    left: `calc((100% + var(--slot-gap-x)) * ${x / GRID_COLS})`,
    top: `calc((100% + var(--slot-gap-y)) * ${y / GRID_ROWS})`,
    width: `calc((100% + var(--slot-gap-x)) * ${width / GRID_COLS} - var(--slot-gap-x))`,
    height: `calc((100% + var(--slot-gap-y)) * ${height / GRID_ROWS} - var(--slot-gap-y))`,
  };
}

export function placementNote(widget: WidgetInstance, others: WidgetInstance[], icons: IconPosition[]) {
  if (widgetConflict(widget, others)) return "与组件重叠";
  return icons.some(i => intersects(widgetRect(widget), { x: i.col - 1, y: i.row - 1, width: 1, height: 1 }))
    ? "图标将移位" : "";
}

type Props = {
  widget: WidgetInstance;
  widgets: WidgetInstance[];
  icons: IconPosition[];
  editing: boolean;
  snap: boolean;
  onChange: (next: WidgetInstance[]) => void;
  children: ReactNode;
};

export function WidgetFrame({ widget, widgets, icons, editing, snap, onChange, children }: Props) {
  const [draft, setDraft] = useState<WidgetRect | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; col: number; row: number; rect: WidgetRect } | null>(null);
  const original = widgetRect(widget);
  const rect = editing && draft ? draft : original;
  const next = withRect(widget, rect);
  const note = draft ? placementNote(next, widgets, icons) : "";
  const blocked = note === "与组件重叠";

  function finish(bounds: WidgetRect) {
    const item = withRect(widget, bounds);
    if (!widgetConflict(item, widgets)) onChange(widgets.map(w => w.id === widget.id ? item : w));
    setDraft(null);
  }

  function start(e: PointerEvent<HTMLElement>) {
    const grid = e.currentTarget.closest<HTMLElement>(".icon-grid");
    if (!grid) return;
    const { colStep, rowStep } = getGridGeometry(grid);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, col: colStep, row: rowStep, rect: original };
  }

  function change(e: PointerEvent<HTMLElement>, edge: string, commit: boolean) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const value = resizeFromEdge(d.rect, edge, (e.clientX - d.x) / d.col, (e.clientY - d.y) / d.row, snap);
    if (commit) {
      drag.current = null;
      finish(value);
    } else setDraft(value);
  }

  return (
    <div className="widget-frame" data-flip-id={`widget:${widget.id}`} style={frameStyle(rect)}
      data-preview={draft ? (blocked ? "blocked" : "valid") : undefined}>
      {children}
      {editing && <div className="widget-editor" onPointerDown={e => e.stopPropagation()}
        onPointerUp={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
        <button type="button" className="widget-size" aria-label="调整组件尺寸"
          onClick={() => { setDraft(original); dialog.current?.showModal(); }}><Scaling size={15} /></button>
        <button type="button" className="widget-remove" aria-label="删除组件"
          onClick={() => onChange(widgets.filter(w => w.id !== widget.id))}><X size={16} /></button>
        {(["e", "s", "se", "w", "n"] as const).map(edge => (
          <span key={edge} className={`widget-grip grip-${edge}`} aria-hidden="true"
            onPointerDown={start} onPointerMove={e => change(e, edge, false)} onPointerUp={e => change(e, edge, true)}
            onPointerCancel={() => { drag.current = null; setDraft(null); }} />
        ))}
        {draft && <output>{note || `${rect.width.toFixed(2)} × ${rect.height.toFixed(2)}`}</output>}
        <dialog ref={dialog} className="widget-dimensions" aria-label="组件尺寸" onClose={() => setDraft(null)}>
          {draft && <form onSubmit={e => { e.preventDefault(); finish(rect); dialog.current?.close(); }}>
            <strong>组件尺寸</strong>
            <div className="widget-fields">
              {(["width", "height"] as const).map(key => (
                <label key={key}>{key === "width" ? "宽度（格）" : "高度（格）"}
                  <input type="number" inputMode="decimal" required min={1} max={key === "width" ? GRID_COLS : GRID_ROWS}
                    step="any" name={key} defaultValue={Number(original[key].toFixed(3))}
                    onChange={e => {
                      if (e.currentTarget.validity.valid) setDraft(fitRect({ ...original, width: rect.width, height: rect.height, [key]: e.currentTarget.valueAsNumber }));
                    }} />
                </label>
              ))}
            </div>
            <div className="widget-presets">
              {Object.entries(WIDGET_SIZE_CELLS).map(([size, [height, width]]) => (
                <button type="button" key={size} onClick={e => {
                  const fields = e.currentTarget.form!.elements;
                  (fields.namedItem("width") as HTMLInputElement).value = String(width);
                  (fields.namedItem("height") as HTMLInputElement).value = String(height);
                  setDraft(fitRect({ ...original, width, height }));
                }}>{size.replace("x", "×")}</button>
              ))}
            </div>
            <small role="status">{note || "快捷尺寸按行 × 列排列，可输入小数"}</small>
            <div className="widget-fields">
              <button type="button" onClick={() => dialog.current?.close()}>取消</button>
              <button type="submit" disabled={blocked}>应用</button>
            </div>
          </form>}
        </dialog>
      </div>}
    </div>
  );
}
