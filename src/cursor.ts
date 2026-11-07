// Cleans up cursor shapes sent by Windows VNC servers (TightVNC in
// particular) before noVNC shows them as the local mouse pointer.
//
// The RFB cursor format is a colour image plus a 1-bit "opaque" mask, so it
// cannot describe two things Windows cursors do all the time:
//
// 1. Inverting pixels. The classic text I-beam flips the colour of whatever
//    is under it. TightVNC sends those pixels as plain black, which vanishes
//    on dark backgrounds such as VS Code's editor.
// 2. Alpha-blended cursors. Windows uses 32-bit cursors with an alpha
//    channel when the pointer is scaled (display scaling, a larger pointer
//    size or a pointer colour). TightVNC reads their transparency from an
//    alpha channel that is often lost when it draws the cursor, so every
//    pixel is marked opaque and the see-through area arrives as solid black:
//    the cursor shows as a black box.
//
// fixCursor() undoes both: it clears the black background of a "box"
// cursor, and gives an all-black cursor a white outline so it stays visible
// on any background (the same trick macOS uses for inverting cursors).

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

export function fixCursor(cursor: CursorImage): CursorImage {
  const { w, h } = cursor;
  if (w <= 0 || h <= 0 || cursor.rgba.length < w * h * 4) return cursor;

  let rgba = cursor.rgba;
  let changed = false;

  if (isBlackBox(rgba, w, h)) {
    rgba = clearBorderBlack(rgba, w, h);
    changed = true;
    if (!hasVisiblePixel(rgba)) {
      // Nothing but black: there is no shape left to show, so show a small
      // dot at the hotspot rather than a black square.
      return dot();
    }
  }

  if (isAllBlack(rgba)) {
    return outline({ ...cursor, rgba });
  }

  return changed ? { ...cursor, rgba } : cursor;
}

/**
 * A cursor that is opaque edge to edge with a black border. Real pointers
 * never look like that, but alpha cursors that lost their alpha do.
 */
function isBlackBox(p: Uint8Array, w: number, h: number): boolean {
  if (w < 4 || h < 4) return false;
  for (let i = 3; i < w * h * 4; i += 4) {
    if (p[i] === 0) return false;
  }
  for (let x = 0; x < w; x++) {
    if (!isDark(p, x * 4) || !isDark(p, ((h - 1) * w + x) * 4)) return false;
  }
  for (let y = 0; y < h; y++) {
    if (!isDark(p, y * w * 4) || !isDark(p, (y * w + w - 1) * 4)) return false;
  }
  return true;
}

/**
 * Makes the black area connected to the edges transparent. Black pixels
 * enclosed by the cursor's own outline (the inside of an I-beam with a
 * white border, say) are kept.
 */
function clearBorderBlack(src: Uint8Array, w: number, h: number): Uint8Array {
  const p = src.slice();
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (x: number, y: number) => {
    const n = y * w + x;
    if (!seen[n] && isDark(p, n * 4)) {
      seen[n] = 1;
      stack.push(n);
    }
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const n = stack.pop()!;
    p[n * 4 + 3] = 0;
    const x = n % w;
    const y = (n - x) / w;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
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

/** A 3x3 black dot with a white ring; its centre is the hotspot. */
function dot(): CursorImage {
  const size = 5;
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const corner = (x === 0 || x === size - 1) && (y === 0 || y === size - 1);
      if (corner) continue;
      const ring = x === 0 || y === 0 || x === size - 1 || y === size - 1;
      const o = (y * size + x) * 4;
      const v = ring ? 255 : 0;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  }
  return { rgba, w: size, h: size, hotx: 2, hoty: 2 };
}

/**
 * Routes every cursor shape noVNC receives through fixCursor(). Hooks the
 * private RFB._updateCursor of noVNC 1.7.0, which both cursor encodings
 * call with the decoded RGBA image.
 */
export function installCursorFix(rfb: object): void {
  const target = rfb as {
    _updateCursor?: (this: unknown, rgba: Uint8Array, hotx: number, hoty: number, w: number, h: number) => void;
  };
  const original = target._updateCursor;
  if (typeof original !== 'function') return;
  target._updateCursor = function (this: unknown, rgba, hotx, hoty, w, h) {
    const c = fixCursor({ rgba, w, h, hotx, hoty });
    // TEMPORARY (cursor debugging): save what the server sent and what we show.
    const debug = (globalThis as { jvnc?: Window['jvnc'] }).jvnc?.debugCursor;
    if (debug) {
      debug({ rgba: rgba.slice(), w, h, hotx, hoty, stage: 'raw' });
      if (c.rgba !== rgba) debug({ ...c, rgba: c.rgba.slice(), stage: 'fixed' });
    }
    original.call(this, c.rgba, c.hotx, c.hoty, c.w, c.h);
  };
}
