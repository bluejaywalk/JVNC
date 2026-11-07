const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldCapture, VK_TAB, VK_ESCAPE, VK_LWIN, VK_RWIN } = require('../electron/system-keys.cjs');

const VK_A = 0x41;
const state = (over = {}) => ({ down: true, alt: false, ctrl: false, held: new Set(), ...over });

test('captures the Windows keys on their own', () => {
  assert.equal(shouldCapture(VK_LWIN, state()), true);
  assert.equal(shouldCapture(VK_RWIN, state()), true);
});

test('captures Tab only while Alt is down', () => {
  assert.equal(shouldCapture(VK_TAB, state()), false);
  assert.equal(shouldCapture(VK_TAB, state({ alt: true })), true);
});

test('captures Esc with Alt or Ctrl', () => {
  assert.equal(shouldCapture(VK_ESCAPE, state()), false);
  assert.equal(shouldCapture(VK_ESCAPE, state({ alt: true })), true);
  assert.equal(shouldCapture(VK_ESCAPE, state({ ctrl: true })), true);
});

test('leaves other keys alone', () => {
  assert.equal(shouldCapture(VK_A, state({ alt: true, ctrl: true })), false);
});

test('captures a key-up only if its key-down was captured', () => {
  // Alt released before Tab: the Tab key-up must still go to the server.
  assert.equal(shouldCapture(VK_TAB, state({ down: false, held: new Set([VK_TAB]) })), true);
  // A Tab key-up we never took the key-down of belongs to Windows.
  assert.equal(shouldCapture(VK_TAB, state({ down: false, alt: true })), false);
  assert.equal(shouldCapture(VK_LWIN, state({ down: false })), false);
});
