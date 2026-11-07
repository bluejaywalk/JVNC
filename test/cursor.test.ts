import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixCursor, type CursorImage } from '../src/cursor.ts';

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

test('clears the black background of a "black box" cursor', () => {
  // An alpha cursor whose alpha was lost: opaque everywhere, black around
  // a white-outlined I-beam with a black core.
  const box = make([
    'kkkkkkk',
    'kkwwwkk',
    'kkwkwkk',
    'kkwkwkk',
    'kkwwwkk',
    'kkkkkkk',
  ], 3, 2);
  const fixed = fixCursor(box);
  assert.deepEqual(draw(fixed), [
    '.......',
    '..www..',
    '..wkw..',
    '..wkw..',
    '..www..',
    '.......',
  ]);
  assert.equal(fixed.hotx, 3);
  assert.equal(fixed.hoty, 2);
});

test('a box that is black all over becomes a small dot', () => {
  const box = make(['kkkkk', 'kkkkk', 'kkkkk', 'kkkkk'], 2, 1);
  const fixed = fixCursor(box);
  assert.deepEqual(draw(fixed), [
    '.www.',
    'wkkkw',
    'wkkkw',
    'wkkkw',
    '.www.',
  ]);
  assert.equal(fixed.hotx, 2);
  assert.equal(fixed.hoty, 2);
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

test('a fully transparent cursor stays transparent', () => {
  const hidden = make(['...', '...']);
  assert.equal(fixCursor(hidden), hidden);
});
