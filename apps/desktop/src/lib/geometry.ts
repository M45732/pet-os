/**
 * Pure window placement (physical pixels). Monitors are described by their work
 * area, i.e. without the taskbar, so the pet never hides behind it or leaves
 * the visible screens. Works for several monitors with different scale factors
 * because every rectangle is in the same physical coordinate space.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Margin between the pet and the edge of the work area, in physical pixels. */
export const EDGE_MARGIN = 16;

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The work area that shows the largest part of the window, or null if none does. */
export function areaFor(win: Rect, areas: readonly Rect[]): Rect | null {
  let best: Rect | null = null;
  let bestOverlap = 0;
  for (const area of areas) {
    const o = overlap(win, area);
    if (o > bestOverlap) {
      best = area;
      bestOverlap = o;
    }
  }
  return best;
}

/** Moves the window fully inside the area; a window larger than the area aligns top-left. */
export function clampToArea(win: Rect, area: Rect): Point {
  const maxX = area.x + area.width - win.width;
  const maxY = area.y + area.height - win.height;
  return {
    x: Math.round(Math.max(area.x, Math.min(win.x, maxX))),
    y: Math.round(Math.max(area.y, Math.min(win.y, maxY))),
  };
}

/** Bottom-right corner of the work area, just above the taskbar. */
export function defaultPosition(size: { width: number; height: number }, area: Rect): Point {
  return clampToArea(
    {
      x: area.x + area.width - size.width - EDGE_MARGIN,
      y: area.y + area.height - size.height - EDGE_MARGIN,
      ...size,
    },
    area,
  );
}

/**
 * Where to put the pet window: the saved position when it is still on a
 * connected monitor (clamped to that monitor's work area), otherwise the
 * default corner of the primary monitor (e.g. after a monitor was unplugged).
 */
export function placeWindow(
  saved: Point | null,
  size: { width: number; height: number },
  areas: readonly Rect[],
  primary: Rect,
): Point {
  if (saved) {
    const win = { ...saved, ...size };
    const area = areaFor(win, areas);
    if (area) return clampToArea(win, area);
  }
  return defaultPosition(size, primary);
}

/** New top-left after a resize that keeps the pet's feet in place (bottom centre). */
export function anchorBottomCenter(
  pos: Point,
  from: { width: number; height: number },
  to: { width: number; height: number },
): Point {
  return {
    x: Math.round(pos.x + (from.width - to.width) / 2),
    y: Math.round(pos.y + from.height - to.height),
  };
}
