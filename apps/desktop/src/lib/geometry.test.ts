import { describe, expect, it } from 'vitest';
import {
  EDGE_MARGIN,
  anchorBottomCenter,
  areaFor,
  clampToArea,
  defaultPosition,
  placeWindow,
  type Rect,
} from './geometry';

// Primary 1920x1080 at 100 % with a 48 px taskbar at the bottom; a second
// 4K monitor at 150 % to the right (physical pixels, as Tauri reports them).
const primary: Rect = { x: 0, y: 0, width: 1920, height: 1032 };
const right: Rect = { x: 1920, y: 0, width: 3840, height: 2088 };
const areas = [primary, right];
const size = { width: 200, height: 240 };

describe('desktop window geometry', () => {
  it('puts the pet bottom-right above the taskbar by default', () => {
    expect(defaultPosition(size, primary)).toEqual({
      x: 1920 - 200 - EDGE_MARGIN,
      y: 1032 - 240 - EDGE_MARGIN,
    });
  });

  it('clamps a window that was dragged past the edges or behind the taskbar', () => {
    expect(clampToArea({ x: -50, y: 1000, ...size }, primary)).toEqual({ x: 0, y: 792 });
    expect(clampToArea({ x: 1800, y: -10, ...size }, primary)).toEqual({ x: 1720, y: 0 });
    // Larger than the area: align top-left instead of going negative.
    expect(clampToArea({ x: 5, y: 5, width: 3000, height: 2000 }, primary)).toEqual({ x: 0, y: 0 });
  });

  it('picks the monitor that shows most of the window', () => {
    expect(areaFor({ x: 1850, y: 100, ...size }, areas)).toBe(right);
    expect(areaFor({ x: 1800, y: 100, ...size }, areas)).toBe(primary);
    expect(areaFor({ x: -900, y: -900, ...size }, areas)).toBeNull();
  });

  it('keeps a saved position on a still-connected monitor', () => {
    expect(placeWindow({ x: 3000, y: 500 }, size, areas, primary)).toEqual({ x: 3000, y: 500 });
    // Partly off the right monitor's bottom edge: pulled back in.
    expect(placeWindow({ x: 3000, y: 2000 }, size, areas, primary)).toEqual({ x: 3000, y: 1848 });
  });

  it('falls back to the primary corner when the saved monitor is gone', () => {
    expect(placeWindow({ x: 3000, y: 500 }, size, [primary], primary)).toEqual(
      defaultPosition(size, primary),
    );
    expect(placeWindow(null, size, areas, primary)).toEqual(defaultPosition(size, primary));
  });

  it('keeps the feet in place when the pet grows or shrinks', () => {
    expect(anchorBottomCenter({ x: 1000, y: 500 }, size, { width: 300, height: 360 })).toEqual({
      x: 950,
      y: 380,
    });
    expect(anchorBottomCenter({ x: 950, y: 380 }, { width: 300, height: 360 }, size)).toEqual({
      x: 1000,
      y: 500,
    });
  });
});
