import { GRID_COLS, GRID_ROWS, WIDGET_SIZE_CELLS, type WidgetInstance, type WidgetRect } from "./widget-types";

// 坐标按网格步长保存，旧数据按原 1 基格子读取，不在启动时改写。
export function widgetRect(widget: WidgetInstance): WidgetRect {
  const [height, width] = WIDGET_SIZE_CELLS[widget.size];
  return widget.bounds ?? { x: widget.col - 1, y: widget.row - 1, width, height };
}

export function validRect(value: unknown): value is WidgetRect {
  if (!value || typeof value !== "object") return false;
  const { x, y, width, height } = value as WidgetRect;
  return [x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 &&
    width >= 1 && height >= 1 && x + width <= GRID_COLS && y + height <= GRID_ROWS;
}

export function fitRect(rect: WidgetRect): WidgetRect {
  const width = Math.min(GRID_COLS, Math.max(1, rect.width));
  const height = Math.min(GRID_ROWS, Math.max(1, rect.height));
  const x = Math.min(GRID_COLS - width, Math.max(0, rect.x));
  const y = Math.min(GRID_ROWS - height, Math.max(0, rect.y));
  return { x, y, width, height };
}

export function withRect(w: WidgetInstance, bounds: WidgetRect, page = w.page): WidgetInstance {
  return { ...w, page, bounds, col: 1 + Math.floor(bounds.x), row: 1 + Math.floor(bounds.y) };
}

export function widgetSpan(w: WidgetInstance): [number, number] {
  const { x, y, width, height } = widgetRect(w);
  return [Math.ceil(y + height) - Math.floor(y), Math.ceil(x + width) - Math.floor(x)];
}

export function intersects(a: WidgetRect, b: WidgetRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

export function widgetConflict(w: WidgetInstance, others: WidgetInstance[]) {
  const rect = widgetRect(w);
  return others.some(other => other.id !== w.id && other.page === w.page && intersects(rect, widgetRect(other)));
}

export function resizeFromEdge(start: WidgetRect, edge: string, dx: number, dy: number, snap: boolean): WidgetRect {
  const unit = (v: number) => snap ? Math.round(v) : v;
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  const x = edge.includes("w") ? Math.min(right - 1, Math.max(0, unit(start.x + dx))) : start.x;
  const y = edge.includes("n") ? Math.min(bottom - 1, Math.max(0, unit(start.y + dy))) : start.y;
  const endX = edge.includes("e") ? Math.min(GRID_COLS, Math.max(x + 1, unit(right + dx))) : right;
  const endY = edge.includes("s") ? Math.min(GRID_ROWS, Math.max(y + 1, unit(bottom + dy))) : bottom;
  return { x, y, width: endX - x, height: endY - y };
}
