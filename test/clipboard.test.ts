import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClipboardSync } from '../src/clipboard.ts';

function setup(local = '') {
  const state = { local, sent: [] as string[] };
  const sync = new ClipboardSync(
    {
      read: async () => state.local,
      write: async (t) => {
        state.local = t;
      },
    },
    (t) => state.sent.push(t),
  );
  return { state, sync };
}

test('pushes local text to the remote once', async () => {
  const { state, sync } = setup('hello');
  await sync.pushLocal();
  await sync.pushLocal();
  assert.deepEqual(state.sent, ['hello']);
  state.local = 'world';
  await sync.pushLocal();
  assert.deepEqual(state.sent, ['hello', 'world']);
});

test('does not send empty text', async () => {
  const { state, sync } = setup('');
  await sync.pushLocal();
  assert.deepEqual(state.sent, []);
});

test('remote text lands locally and is not echoed back', async () => {
  const { state, sync } = setup('old');
  await sync.fromRemote('from server');
  assert.equal(state.local, 'from server');
  await sync.pushLocal();
  assert.deepEqual(state.sent, []);
});

test('disabled sync does nothing', async () => {
  const { state, sync } = setup('secret');
  sync.enabled = false;
  await sync.pushLocal();
  await sync.fromRemote('x');
  assert.deepEqual(state.sent, []);
  assert.equal(state.local, 'secret');
});

test('reset sends the clipboard again in a new session', async () => {
  const { state, sync } = setup('hi');
  await sync.pushLocal();
  sync.reset();
  await sync.pushLocal();
  assert.deepEqual(state.sent, ['hi', 'hi']);
});
