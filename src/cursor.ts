// Cleans up cursor shapes sent by Windows VNC servers (TightVNC in
// particular) before noVNC shows them as the local mouse pointer.
//
// The RFB cursor format is a colour image plus a 1-bit "opaque" mask, so it
// cannot describe Windows' inverting pixels, which flip the colour of
// whatever is under them. The text I-beam is made of them.
//
// - At 100% display scaling the I-beam is a black-and-white cursor, and
//   TightVNC sends its inverting pixels as opaque black. That vanishes on
//   dark backgrounds such as VS Code's editor.
// - When Windows scales the pointer (e.g. 150% display scaling) the I-beam
//   becomes a 32-bit cursor whose inverting pixels are white with zero
//   alpha. TightVNC marks them transparent, so the whole cursor arrives
//   fully transparent, with the beam's shape left only in the colour data.
//   Windows then shows a fully transparent cursor image as a solid black
//   square: the "black box".
//
// fixCursor() recovers the shape of a fully transparent cursor from its
// colour data, and gives any all-black cursor a white outline so it stays
// visible on any background (the same trick macOS uses for inverting
// cursors). A cursor with nothing to show becomes empty.
//
// Windows hides the pointer on a computer with no mouse plugged in, so
// TightVNC sends an empty or invisible cursor and the viewer would show no
// pointer at all. installCursorFix() shows DEFAULT_POINTER, a plain arrow,
// whenever the server's cursor is empty or hasn't arrived yet.

export interface CursorImage {
  rgba: Uint8Array;
  w: number;
  h: number;
  hotx: number;
  hoty: number;
}

/** Channel value at or below which a pixel counts as black. */
const DARK = 24;

const isDark = (p: Uint8Array, i: number) =>
  p[i] <= DARK && p[i + 1] <= DARK && p[i + 2] <= DARK;

/** Bright enough to be an inverting pixel rather than leftover noise. */
const isBright = (p: Uint8Array, i: number) => p[i] + p[i + 1] + p[i + 2] >= 384;

export function fixCursor(cursor: CursorImage): CursorImage {
  const { w, h } = cursor;
  if (w <= 0 || h <= 0 || cursor.rgba.length < w * h * 4) return cursor;

  let rgba = cursor.rgba;
  let changed = false;

  if (!hasVisiblePixel(rgba)) {
    rgba = recoverInverted(rgba);
    if (!hasVisiblePixel(rgba)) {
      // Really nothing to show. Send an empty cursor (noVNC hides the
      // pointer) rather than a transparent image Windows draws as black.
      return { rgba: new Uint8Array(0), w: 0, h: 0, hotx: 0, hoty: 0 };
    }
    changed = true;
  }

  if (isAllBlack(rgba)) {
    return outline({ ...cursor, rgba });
  }

  return changed ? { ...cursor, rgba } : cursor;
}

/** Turns transparent-but-bright pixels (inverting pixels) opaque black. */
function recoverInverted(src: Uint8Array): Uint8Array {
  const p = src.slice();
  for (let i = 0; i < p.length; i += 4) {
    if (isBright(p, i)) {
      p[i] = p[i + 1] = p[i + 2] = 0;
      p[i + 3] = 255;
    } else {
      p[i + 3] = 0;
    }
  }
  return p;
}

function hasVisiblePixel(p: Uint8Array): boolean {
  for (let i = 3; i < p.length; i += 4) if (p[i]) return true;
  return false;
}

/** At least one opaque pixel, and every opaque pixel is black. */
function isAllBlack(p: Uint8Array): boolean {
  let any = false;
  for (let i = 0; i < p.length; i += 4) {
    if (!p[i + 3]) continue;
    if (!isDark(p, i)) return false;
    any = true;
  }
  return any;
}

/**
 * Adds a 1px white outline around the opaque pixels, growing the image by
 * one pixel on each side so the outline is never clipped.
 */
function outline(c: CursorImage): CursorImage {
  const W = c.w + 2;
  const H = c.h + 2;
  const out = new Uint8Array(W * H * 4);
  const opaque = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < c.w && y < c.h && c.rgba[(y * c.w + x) * 4 + 3] !== 0;

  for (let Y = 0; Y < H; Y++) {
    for (let X = 0; X < W; X++) {
      const x = X - 1;
      const y = Y - 1;
      const o = (Y * W + X) * 4;
      if (opaque(x, y)) {
        const i = (y * c.w + x) * 4;
        out[o] = c.rgba[i];
        out[o + 1] = c.rgba[i + 1];
        out[o + 2] = c.rgba[i + 2];
        out[o + 3] = 255;
        continue;
      }
      let edge = false;
      for (let dy = -1; dy <= 1 && !edge; dy++) {
        for (let dx = -1; dx <= 1 && !edge; dx++) {
          if ((dx || dy) && opaque(x + dx, y + dy)) edge = true;
        }
      }
      if (edge) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 255;
      }
    }
  }
  return { rgba: out, w: W, h: H, hotx: c.hotx + 1, hoty: c.hoty + 1 };
}

/** A standard white arrow with a black outline, hotspot at its tip. */
export const DEFAULT_POINTER: CursorImage = fromArt([
  'X           ',
  'XX          ',
  'X.X         ',
  'X..X        ',
  'X...X       ',
  'X....X      ',
  'X.....X     ',
  'X......X    ',
  'X.......X   ',
  'X........X  ',
  'X.........X ',
  'X......XXXXX',
  'X...X..X    ',
  'X..XX..X    ',
  'X.X  X..X   ',
  'XX   X..X   ',
  'X     X..X  ',
  '      X..X  ',
  '       XX   ',
]);

/** X is opaque black, . opaque white, anything else transparent. */
function fromArt(rows: string[]): CursorImage {
  const w = rows[0].length;
  const h = rows.length;
  const rgba = new Uint8Array(w * h * 4);
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const o = (y * w + x) * 4;
      if (ch === 'X') rgba[o + 3] = 255;
      else if (ch === '.') rgba.fill(255, o, o + 4);
    });
  });
  return { rgba, w, h, hotx: 0, hoty: 0 };
}

/**
 * Resizes a cursor by `factor` (area-averaged, so shrinking stays smooth),
 * keeping its hotspot on the same point. The result is capped at
 * MAX_CURSOR pixels a side, the largest cursor image Chromium shows.
 */
export const MAX_CURSOR = 128;

export function scaleCursor(c: CursorImage, factor: number): CursorImage {
  if (c.w <= 0 || c.h <= 0 || !(factor > 0)) return c;
  factor = Math.min(factor, MAX_CURSOR / c.w, MAX_CURSOR / c.h);
  const W = Math.max(1, Math.round(c.w * factor));
  const H = Math.max(1, Math.round(c.h * factor));
  if (W === c.w && H === c.h) return c;

  const sx = c.w / W;
  const sy = c.h / H;
  const out = new Uint8Array(W * H * 4);
  for (let Y = 0; Y < H; Y++) {
    const y0 = Y * sy;
    const y1 = y0 + sy;
    for (let X = 0; X < W; X++) {
      const x0 = X * sx;
      const x1 = x0 + sx;
      // Sum the source pixels this output pixel covers, weighted by overlap.
      // Colour is weighted by alpha so transparent pixels don't darken edges.
      let r = 0, g = 0, b = 0, a = 0, area = 0;
      for (let y = Math.floor(y0); y < Math.min(c.h, Math.ceil(y1)); y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        for (let x = Math.floor(x0); x < Math.min(c.w, Math.ceil(x1)); x++) {
          const wgt = wy * (Math.min(x + 1, x1) - Math.max(x, x0));
          const i = (y * c.w + x) * 4;
          const pa = c.rgba[i + 3] * wgt;
          r += c.rgba[i] * pa;
          g += c.rgba[i + 1] * pa;
          b += c.rgba[i + 2] * pa;
          a += pa;
          area += wgt;
        }
      }
      const o = (Y * W + X) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
        out[o + 3] = Math.round(a / area);
      }
    }
  }
  return {
    rgba: out,
    w: W,
    h: H,
    hotx: Math.min(W - 1, Math.floor((c.hotx + 0.5) * W / c.w)),
    hoty: Math.min(H - 1, Math.floor((c.hoty + 0.5) * H / c.h)),
  };
}

/** "auto" follows the remote screen's on-screen scale; a number is fixed. */
export type CursorSize = 'auto' | number;

export interface CursorControl {
  setSize(size: CursorSize): void;
}

type UpdateCursor = (this: unknown, rgba: Uint8Array, hotx: number, hoty: number, w: number, h: number) => void;

/**
 * Routes every cursor shape noVNC receives through fixCursor() and
 * scaleCursor(). Hooks the private RFB._updateCursor of noVNC 1.7.0, which
 * both cursor encodings call with the decoded RGBA image, and reads the
 * view scale from the private RFB._display.
 */
export function installCursorFix(rfb: object, size: CursorSize = 'auto'): CursorControl {
  const target = rfb as {
    _updateCursor?: UpdateCursor;
    _display?: { scale?: number };
    _canvas?: HTMLCanvasElement;
  };
  const original = target._updateCursor;
  if (typeof original !== 'function') return { setSize() {} };

  // Start with the arrow, so there is a pointer even if the server never
  // sends a cursor shape.
  let last: CursorImage = DEFAULT_POINTER;
  let shownFactor = NaN;

  const factor = () => {
    if (size !== 'auto') return size;
    const s = target._display?.scale;
    return typeof s === 'number' && s > 0 ? s : 1;
  };

  const show = () => {
    shownFactor = factor();
    const c = scaleCursor(last, shownFactor);
    original.call(rfb, c.rgba, c.hotx, c.hoty, c.w, c.h);
  };

  target._updateCursor = function (rgba, hotx, hoty, w, h) {
    const fixed = fixCursor({ rgba, w, h, hotx, hoty });
    // An empty cursor usually means Windows has hidden the pointer because
    // the computer has no mouse. Show the arrow instead of nothing.
    last = fixed.w > 0 && fixed.h > 0 ? fixed : DEFAULT_POINTER;
    show();
  };

  show();

  // Redraw when the view is rescaled (fit to window, window resize,
  // switching monitor), which changes the canvas's on-screen size.
  if (typeof ResizeObserver !== 'undefined' && target._canvas) {
    new ResizeObserver(() => {
      if (size === 'auto' && factor() !== shownFactor) show();
    }).observe(target._canvas);
  }

  return {
    setSize(next) {
      size = next;
      show();
    },
  };
}
