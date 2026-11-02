// Pure helpers for picking a monitor-sized region of a remote desktop.
import type { Rect } from '@novnc/novnc';

export interface Layout {
  id: string;
  label: string;
  cols: number;
  rows: number;
}

export const LAYOUTS: Layout[] = [
  { id: '2x1', label: '2 side by side', cols: 2, rows: 1 },
  { id: '3x1', label: '3 side by side', cols: 3, rows: 1 },
  { id: '4x1', label: '4 side by side', cols: 4, rows: 1 },
  { id: '1x2', label: '2 stacked', cols: 1, rows: 2 },
  { id: '2x2', label: '2 × 2 grid', cols: 2, rows: 2 },
];

/** Split a desktop into an even grid of monitors, left to right, top to bottom. */
export function splitEvenly(width: number, height: number, cols: number, rows: number): Rect[] {
  const out: Rect[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = Math.round((c * width) / cols);
      const y = Math.round((r * height) / rows);
      out.push({
        x,
        y,
        width: Math.round(((c + 1) * width) / cols) - x,
        height: Math.round(((r + 1) * height) / rows) - y,
      });
    }
  }
  return out;
}

/**
 * Best guess at the monitor layout when the server doesn't report one,
 * from the desktop's shape: 3840×1080 is most likely two 16:9 monitors side
 * by side. Returns null when it looks like a single monitor.
 */
export function guessLayout(width: number, height: number): Layout | null {
  const ratio = width / height;
  const byId = (id: string) => LAYOUTS.find((l) => l.id === id)!;
  if (ratio >= 6.2) return byId('4x1'); // 4 × 16:9 = 7.1
  if (ratio >= 4.4) return byId('3x1'); // 3 × 16:9 = 5.3
  if (ratio >= 2.4) return byId('2x1'); // 2 × 16:9 = 3.6, 2 × 5:4 = 2.5
  if (ratio <= 0.95) return byId('1x2');
  return null;
}

/** Rectangle from two drag points, clamped to the desktop. */
export function rectFromDrag(
  a: { x: number; y: number },
  b: { x: number; y: number },
  width: number,
  height: number,
): Rect {
  const clampX = (v: number) => Math.min(Math.max(Math.round(v), 0), width);
  const clampY = (v: number) => Math.min(Math.max(Math.round(v), 0), height);
  const x1 = clampX(Math.min(a.x, b.x));
  const y1 = clampY(Math.min(a.y, b.y));
  const x2 = clampX(Math.max(a.x, b.x));
  const y2 = clampY(Math.max(a.y, b.y));
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Whether a saved region still fits a desktop of this size. */
export function regionFits(region: Rect, width: number, height: number): boolean {
  return (
    region.width > 0 &&
    region.height > 0 &&
    region.x >= 0 &&
    region.y >= 0 &&
    region.x + region.width <= width &&
    region.y + region.height <= height
  );
}

export function describeRegion(r: Rect): string {
  return `${r.width}×${r.height} at ${r.x},${r.y}`;
}
