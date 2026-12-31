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

/** The window is larger while the text field at the pet is open. */
let talking = false;

async function physicalSize(s: DesktopSettings, talk = talking) {
  const logical = petWindowSize(s.size, talk);
  const scale = await win().scaleFactor();
  return {
    logical,
    physical: {
      width: Math.round(logical.width * scale),
      height: Math.round(logical.height * scale),
    },
  };
}

/** Where the window belongs without the text field: only this is remembered. */
async function homeOf(s: DesktopSettings, pos: Point): Promise<Point> {
  if (!talking) return pos;
  const [large, small] = await Promise.all([physicalSize(s), physicalSize(s, false)]);
  return anchorBottomCenter(pos, large.physical, small.physical);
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
  return settleAfterMove(s);
}

let changing: Promise<unknown> = Promise.resolve();
let moved: { from: Point; to: Point } | null = null;

/** Makes room for the text field, or takes it away; the pet stays where it is. */
export function setTalkRoom(s: DesktopSettings, on: boolean): Promise<void> {
  const work = async () => {
    if (talking === on) return;
    const before = await win().outerPosition();
    talking = on;
    await resizePetWindow(s);
    if (on) {
      moved = { from: before, to: await win().outerPosition() };
      await win().setFocus();
    } else if (moved && moved.to.x === before.x && moved.to.y === before.y) {
      // At the edge of the screen the larger window had to step aside: go back.
      await win().setPosition(new PhysicalPosition(moved.from.x, moved.from.y));
    }
  };
  // One after the other: both read the window before they change it.
  const next = changing.then(work, work);
  changing = next.catch(() => undefined);
  return next;
}

/**
 * The window moved to a monitor with another scale factor (possibly mid-drag):
 * keep the current position, re-apply the logical size, stay on that monitor.
 */
export async function rescalePetWindow(s: DesktopSettings): Promise<Point | null> {
  const { logical } = await physicalSize(s);
  await win().setSize(new LogicalSize(logical.width, logical.height));
  return settleAfterMove(s);
}

/**
 * After a drag: keep the pet inside the work area of the monitor it was dropped
 * on. Returns the position to remember.
 */
export async function settleAfterMove(s: DesktopSettings): Promise<Point | null> {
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
  return homeOf(s, next);
}

/** Window flags that follow the settings; `away` = the pet is on another device. */
export async function applyWindowFlags(s: DesktopSettings, away = false) {
  await win().setAlwaysOnTop(s.alwaysOnTop);
  await win().setIgnoreCursorEvents(s.clickThrough);
  if (s.performance === 'hidden' || away) await win().hide();
  else await win().show();
}
