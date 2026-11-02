import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitEvenly, guessLayout, rectFromDrag, regionFits } from '../src/regions.ts';

test('splitEvenly covers the desktop with no gaps or overlaps', () => {
  const parts = splitEvenly(3841, 1080, 3, 1);
  assert.equal(parts.length, 3);
  assert.equal(parts[0].x, 0);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i].x, parts[i - 1].x + parts[i - 1].width);
  assert.equal(parts.at(-1)!.x + parts.at(-1)!.width, 3841);
  assert.ok(parts.every((p) => p.y === 0 && p.height === 1080));
});

test('splitEvenly grid order is left to right, top to bottom', () => {
  const [a, b, c, d] = splitEvenly(3840, 2160, 2, 2);
  assert.deepEqual([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y], [0, 0, 1920, 0, 0, 1080, 1920, 1080]);
});

test('guessLayout from desktop shape', () => {
  assert.equal(guessLayout(1920, 1080), null);
  assert.equal(guessLayout(3840, 1080)?.id, '2x1');
  assert.equal(guessLayout(2560, 1024)?.id, '2x1');
  assert.equal(guessLayout(5760, 1080)?.id, '3x1');
  assert.equal(guessLayout(7680, 1080)?.id, '4x1');
  assert.equal(guessLayout(1920, 2160)?.id, '1x2');
});

test('rectFromDrag normalises direction and clamps', () => {
  assert.deepEqual(rectFromDrag({ x: 500, y: 400 }, { x: -20, y: 100 }, 1000, 800), { x: 0, y: 100, width: 500, height: 300 });
  assert.deepEqual(rectFromDrag({ x: 900, y: 700 }, { x: 1200, y: 900 }, 1000, 800), { x: 900, y: 700, width: 100, height: 100 });
});

test('regionFits', () => {
  assert.equal(regionFits({ x: 1920, y: 0, width: 1920, height: 1080 }, 3840, 1080), true);
  assert.equal(regionFits({ x: 1920, y: 0, width: 1920, height: 1080 }, 1920, 1080), false);
  assert.equal(regionFits({ x: 0, y: 0, width: 0, height: 10 }, 100, 100), false);
});
