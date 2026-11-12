import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_POINTER, fixCursor, installCursorFix, scaleCursor, type CursorImage } from '../src/cursor.ts';

type Px = [number, number, number, number];
const T: Px = [0, 0, 0, 0]; // transparent
const K: Px = [0, 0, 0, 255]; // black
const W: Px = [255, 255, 255, 255]; // white
const R: Px = [200, 30, 30, 255]; // red

/** Builds a cursor from rows of single-letter pixels. */
function make(rows: string[], hotx = 0, hoty = 0): CursorImage {
  const map: Record<string, Px> = { '.': T, k: K, w: W, r: R };
  const h = rows.length;
  const w = rows[0].length;
  const rgba = new Uint8Array(w * h * 4);
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => rgba.set(map[ch], (y * w + x) * 4)),
  );
  return { rgba, w, h, hotx, hoty };
}

/** Renders a cursor back to letters: . transparent, k black, w white, ? other. */
function draw(c: CursorImage): string[] {
  const rows: string[] = [];
  for (let y = 0; y < c.h; y++) {
    let row = '';
    for (let x = 0; x < c.w; x++) {
      const [r, g, b, a] = c.rgba.subarray((y * c.w + x) * 4, (y * c.w + x) * 4 + 4);
      if (!a) row += '.';
      else if (r === 0 && g === 0 && b === 0) row += 'k';
      else if (r === 255 && g === 255 && b === 255) row += 'w';
      else row += '?';
    }
    rows.push(row);
  }
  return rows;
}

test('leaves an ordinary arrow cursor untouched', () => {
  const arrow = make([
    'k....',
    'kwk..',
    'kwwk.',
    'kwwwk',
    'kkkkk',
  ]);
  assert.equal(fixCursor(arrow), arrow);
});

test('leaves a coloured cursor untouched', () => {
  const c = make(['.r.', 'rrr', '.r.']);
  assert.equal(fixCursor(c), c);
});

test('recovers an I-beam sent as fully transparent white pixels', () => {
  // 150% scaling: the beam's pixels are white with zero alpha.
  const c = make(['.....', '..k..', '..k..', '.....'], 2, 2);
  for (const i of [7, 12]) c.rgba.set([255, 255, 255, 0], i * 4);
  const fixed = fixCursor(c);
  assert.deepEqual(draw(fixed), [
    '.......',
    '..www..',
    '..wkw..',
    '..wkw..',
    '..www..',
    '.......',
  ]);
  assert.equal(fixed.hotx, 3);
  assert.equal(fixed.hoty, 3);
});

test('the real TightVNC I-beam at 150% scaling is no longer invisible', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/tightvnc-ibeam-150.json', import.meta.url), 'utf8'));
  const rgba = new Uint8Array(Buffer.from(raw.rgba, 'base64'));
  const cursor = { rgba, w: raw.w, h: raw.h, hotx: raw.hotx, hoty: raw.hoty };
  assert.ok(!draw(cursor).join('').match(/[kw?]/), 'fixture is fully transparent');
  const fixed = fixCursor(cursor);
  const rows = draw(fixed);
  const count = (ch: string) => rows.join('').split(ch).length - 1;
  assert.equal(count('k'), 94, 'every beam pixel is shown in black');
  assert.ok(count('w') > 94, 'with a white outline');
  assert.equal(count('?'), 0);
});

test('a fully transparent cursor with no shape becomes empty (hidden)', () => {
  const hidden = make(['...', '...']);
  hidden.rgba.set([4, 0, 0, 0], 0);
  const fixed = fixCursor(hidden);
  assert.equal(fixed.w, 0);
  assert.equal(fixed.h, 0);
});

test('bright pixels in the transparent part of a visible cursor are ignored', () => {
  const c = make(['.r.', 'rrr', '.r.']);
  c.rgba.set([255, 255, 255, 0], 0);
  assert.equal(fixCursor(c), c);
});

test('gives an all-black (inverted) I-beam a white outline', () => {
  const ibeam = make([
    'kkk',
    '.k.',
    '.k.',
    'kkk',
  ], 1, 2);
  const fixed = fixCursor(ibeam);
  assert.deepEqual(draw(fixed), [
    'wwwww',
    'wkkkw',
    'wwkww',
    'wwkww',
    'wkkkw',
    'wwwww',
  ]);
  assert.equal(fixed.hotx, 2);
  assert.equal(fixed.hoty, 3);
});

test('scaleCursor doubles a cursor and moves its hotspot with it', () => {
  const c = make(['kw', 'wk'], 1, 0);
  const big = scaleCursor(c, 2);
  assert.deepEqual(draw(big), ['kkww', 'kkww', 'wwkk', 'wwkk']);
  assert.equal(big.hotx, 3);
  assert.equal(big.hoty, 1);
});

test('scaleCursor halves smoothly without darkening edges', () => {
  // A white 2x2 block in the corner of a transparent 4x4 cursor.
  const c = make(['ww..', 'ww..', '....', '....'], 0, 0);
  const small = scaleCursor(c, 0.5);
  assert.deepEqual(draw(small), ['w.', '..']);
  // Half-covered pixels keep their colour and get partial alpha.
  const edge = scaleCursor(make(['w.', '..']), 0.5);
  assert.deepEqual([...edge.rgba], [255, 255, 255, 64]);
});

test('scaleCursor keeps cursors within 128 pixels', () => {
  const c = make(Array(48).fill('k'.repeat(48)), 47, 47);
  const big = scaleCursor(c, 4);
  assert.equal(big.w, 128);
  assert.equal(big.h, 128);
  assert.ok(big.hotx < 128 && big.hoty < 128);
});

test('scaleCursor at 1x returns the same cursor', () => {
  const c = make(['kw']);
  assert.equal(scaleCursor(c, 1), c);
});

/** A stand-in for noVNC's RFB that records the cursors it is given. */
function fakeRfb() {
  const shown: CursorImage[] = [];
  const rfb = {
    _display: { scale: 1 },
    _updateCursor(rgba: Uint8Array, hotx: number, hoty: number, w: number, h: number) {
      shown.push({ rgba, hotx, hoty, w, h });
    },
  };
  return { rfb, shown };
}

test('shows the default arrow before the server sends a cursor', () => {
  const { rfb, shown } = fakeRfb();
  installCursorFix(rfb);
  assert.equal(shown.length, 1);
  assert.deepEqual(shown[0], DEFAULT_POINTER);
});

test('shows the default arrow when the server hides the cursor (no mouse)', () => {
  const { rfb, shown } = fakeRfb();
  installCursorFix(rfb);
  // Empty cursor, as sent when Windows hides the pointer.
  rfb._updateCursor(new Uint8Array(0), 0, 0, 0, 0);
  assert.deepEqual(shown.at(-1), DEFAULT_POINTER);
  // Fully transparent cursor with nothing to recover.
  const blank = make(['...', '...']);
  rfb._updateCursor(blank.rgba, 0, 0, blank.w, blank.h);
  assert.deepEqual(shown.at(-1), DEFAULT_POINTER);
});

test("passes the server's own cursor through when it has one", () => {
  const { rfb, shown } = fakeRfb();
  installCursorFix(rfb);
  const red = make(['rr', 'rr'], 1, 1);
  rfb._updateCursor(red.rgba, 1, 1, red.w, red.h);
  assert.deepEqual(shown.at(-1), red);
});

test('default arrow scales with the pointer size setting', () => {
  const { rfb, shown } = fakeRfb();
  const control = installCursorFix(rfb);
  control.setSize(2);
  assert.equal(shown.at(-1)!.w, DEFAULT_POINTER.w * 2);
  assert.equal(shown.at(-1)!.h, DEFAULT_POINTER.h * 2);
});
