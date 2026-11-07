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
// cursors). A cursor with nothing to show becomes empty, which hides it.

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
