import { LogicalSize, PhysicalPosition } from '@tauri-apps/api/dpi';
import {
  availableMonitors,
  getCurrentWindow,
  primaryMonitor,
  type Monitor,
} from '@tauri-apps/api/window';
import {
  anchorBottomCenter,
  areaFor,
  clampToArea,
  placeWindow,
  type Point,
  type Rect,
} from './geometry';
import { petWindowSize, type DesktopSettings } from './settings';

const win = () => getCurrentWindow();

function workArea(m: Monitor): Rect {
  return {
    x: m.workArea.position.x,
    y: m.workArea.position.y,
    width: m.workArea.size.width,
    height: m.workArea.size.height,
  };
}

async function physicalSize(s: DesktopSettings) {
  const logical = petWindowSize(s.size);
  const scale = await win().scaleFactor();
  return {
    logical,
    physical: {
      width: Math.round(logical.width * scale),
      height: Math.round(logical.height * scale),
    },
  };
}

/** Applies size and position (saved, clamped to a connected monitor, or default corner). */
export async function placePetWindow(s: DesktopSettings): Promise<Point | null> {
  const [monitors, primary] = await Promise.all([availableMonitors(), primaryMonitor()]);
  const { logical, physical } = await physicalSize(s);
  await win().setSize(new LogicalSize(logical.width, logical.height));
  const fallback = primary ?? monitors[0];
  if (!fallback) return null;
  const pos = placeWindow(s.position, physical, monitors.map(workArea), workArea(fallback));
  await win().setPosition(new PhysicalPosition(pos.x, pos.y));
  return pos;
}

/** Changes the pet size; the feet stay where they were, then the window is kept on screen. */
export async function resizePetWindow(s: DesktopSettings): Promise<Point | null> {
  const [pos, before] = await Promise.all([win().outerPosition(), win().outerSize()]);
  const { logical, physical } = await physicalSize(s);
  await win().setSize(new LogicalSize(logical.width, logical.height));
  const next = anchorBottomCenter(pos, before, physical);
  await win().setPosition(new PhysicalPosition(next.x, next.y));
  return settleAfterMove();
}

/**
 * The window moved to a monitor with another scale factor (possibly mid-drag):
 * keep the current position, re-apply the logical size, stay on that monitor.
 */
export async function rescalePetWindow(s: DesktopSettings): Promise<Point | null> {
  const { logical } = await physicalSize(s);
  await win().setSize(new LogicalSize(logical.width, logical.height));
  return settleAfterMove();
}

/** After a drag: keep the pet inside the work area of the monitor it was dropped on. */
export async function settleAfterMove(): Promise<Point | null> {
  const [monitors, pos, size] = await Promise.all([
    availableMonitors(),
    win().outerPosition(),
    win().outerSize(),
  ]);
  const rect = { x: pos.x, y: pos.y, width: size.width, height: size.height };
  const area = areaFor(rect, monitors.map(workArea));
  if (!area) return null;
  const next = clampToArea(rect, area);
  if (next.x !== pos.x || next.y !== pos.y) {
    await win().setPosition(new PhysicalPosition(next.x, next.y));
  }
  return next;
}

/** Window flags that follow the settings; `away` = the pet is on another device. */
export async function applyWindowFlags(s: DesktopSettings, away = false) {
  await win().setAlwaysOnTop(s.alwaysOnTop);
  await win().setIgnoreCursorEvents(s.clickThrough);
  if (s.performance === 'hidden' || away) await win().hide();
  else await win().show();
}
