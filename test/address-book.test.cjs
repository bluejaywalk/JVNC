const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AddressBook } = require('../electron/address-book.cjs');

// Reversible fake "keychain" so tests can check what is stored on disk.
const fakeSecrets = (available = true) => ({
  isAvailable: async () => available,
  encrypt: async (s) => Buffer.from(`enc:${s}`),
  decrypt: async (b) => {
    const s = b.toString();
    if (!s.startsWith('enc:')) throw new Error('bad');
    return s.slice(4);
  },
});

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jvnc-')), 'servers.json');

test('saves, lists without passwords, and reloads from disk', async () => {
  const file = tmpFile();
  const book = new AddressBook(file, fakeSecrets());
  const saved = await book.save({ name: 'Office', host: ' 10.0.0.5 ', port: 5901, viewOnly: true }, 'hunter2');
  assert.equal(saved.host, '10.0.0.5');
  assert.equal(saved.hasPassword, true);
  assert.equal('password' in saved, false);

  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes('hunter2'), 'plaintext password must not be on disk');

  const reloaded = new AddressBook(file, fakeSecrets());
  assert.equal(reloaded.list().length, 1);
  assert.equal(await reloaded.getPassword(saved.id), 'hunter2');
});

test('password: undefined keeps, null forgets, string replaces', async () => {
  const book = new AddressBook(tmpFile(), fakeSecrets());
  const { id } = await book.save({ host: 'h' }, 'one');
  await book.save({ id, host: 'h', name: 'renamed' }, undefined);
  assert.equal(await book.getPassword(id), 'one');
  assert.equal(book.list()[0].name, 'renamed');
  await book.save({ id, host: 'h' }, 'two');
  assert.equal(await book.getPassword(id), 'two');
  await book.save({ id, host: 'h' }, null);
  assert.equal(await book.getPassword(id), null);
  assert.equal(book.list()[0].hasPassword, false);
});

test('name defaults to host and port defaults to 5900', async () => {
  const book = new AddressBook(tmpFile(), fakeSecrets());
  const s = await book.save({ host: 'myhost', port: '' });
  assert.equal(s.name, 'myhost');
  assert.equal(s.port, 5900);
});

test('rejects missing host and bad port', async () => {
  const book = new AddressBook(tmpFile(), fakeSecrets());
  await assert.rejects(() => book.save({ host: '  ' }), /host/);
  await assert.rejects(() => book.save({ host: 'h', port: 70000 }), /port/);
});

test('refuses to store a password without a keychain, but still saves without one', async () => {
  const book = new AddressBook(tmpFile(), fakeSecrets(false));
  await assert.rejects(() => book.save({ host: 'h' }, 'pw'), /keychain/);
  assert.equal(book.list().length, 0);
  await book.save({ host: 'h' });
  assert.equal(book.list().length, 1);
});

test('remove deletes a server', async () => {
  const book = new AddressBook(tmpFile(), fakeSecrets());
  const { id } = await book.save({ host: 'a' });
  await book.save({ host: 'b' });
  book.remove(id);
  assert.deepEqual(book.list().map((s) => s.host), ['b']);
});

test('an unreadable file is backed up, not overwritten', async () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{not json');
  const book = new AddressBook(file, fakeSecrets());
  assert.equal(book.list().length, 0);
  const backups = fs.readdirSync(path.dirname(file)).filter((f) => f.includes('.corrupt-'));
  assert.equal(backups.length, 1);
});

test('a password that cannot be decrypted reads as missing', async () => {
  const file = tmpFile();
  const { id } = await new AddressBook(file, fakeSecrets()).save({ host: 'h' }, 'pw');
  const other = { ...fakeSecrets(), decrypt: async () => { throw new Error('wrong key'); } };
  assert.equal(await new AddressBook(file, other).getPassword(id), null);
});

test('region: set, keep when absent, clear with null, reject junk', async () => {
  const book = new AddressBook(tmpFile(), fakeSecrets());
  const { id } = await book.save({ host: 'h', region: { x: 1920, y: 0, width: 1920, height: 1080, label: 'Monitor 2' } });
  assert.deepEqual(book.list()[0].region, { x: 1920, y: 0, width: 1920, height: 1080, label: 'Monitor 2' });
  await book.save({ id, host: 'h', name: 'renamed' });
  assert.equal(book.list()[0].region.x, 1920);
  await book.save({ id, host: 'h', region: null });
  assert.equal(book.list()[0].region, undefined);
  await assert.rejects(() => book.save({ id, host: 'h', region: { x: -1, y: 0, width: 5, height: 5 } }), /region/);
  await assert.rejects(() => book.save({ id, host: 'h', region: { x: 0, y: 0, width: 0, height: 5 } }), /region/);
});

test('views: replace list, keep when absent, validate', async () => {
  const book = new AddressBook(tmpFile(), fakeSecrets());
  const views = [
    { id: 'a', label: ' Left half ', x: 0, y: 0, width: 960, height: 1080 },
    { id: 'b', label: 'Chat', x: 3000, y: 100, width: 800, height: 900 },
  ];
  const { id } = await book.save({ host: 'h', views });
  assert.deepEqual(book.list()[0].views.map((v) => v.label), ['Left half', 'Chat']);
  await book.save({ id, host: 'h', name: 'renamed' });
  assert.equal(book.list()[0].views.length, 2);
  await book.save({ id, host: 'h', views: [views[1]] });
  assert.deepEqual(book.list()[0].views.map((v) => v.id), ['b']);
  await assert.rejects(() => book.save({ id, host: 'h', views: [{ ...views[0], label: '' }] }), /name/);
  await assert.rejects(() => book.save({ id, host: 'h', views: [views[0], views[0]] }), /id/);
  await assert.rejects(() => book.save({ id, host: 'h', views: [{ ...views[0], width: 0 }] }), /region/);
  await assert.rejects(() => book.save({ id, host: 'h', views: 'nope' }), /views/);
});
