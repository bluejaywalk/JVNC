import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTarget } from '../src/connection.ts';

test('plain host uses the port field', () => {
  assert.deepEqual(parseTarget(' myhost ', '5901'), { host: 'myhost', port: 5901 });
});

test('blank port falls back to 5900', () => {
  assert.deepEqual(parseTarget('10.0.0.5', ''), { host: '10.0.0.5', port: 5900 });
});

test('host:display maps to 5900 + display', () => {
  assert.deepEqual(parseTarget('myhost:1', '5900'), { host: 'myhost', port: 5901 });
});

test('host:port and host::port use the explicit port', () => {
  assert.deepEqual(parseTarget('myhost:5905', '5900'), { host: 'myhost', port: 5905 });
  assert.deepEqual(parseTarget('myhost::22', '5900'), { host: 'myhost', port: 22 });
});

test('bracketed IPv6', () => {
  assert.deepEqual(parseTarget('[fe80::1]:5902', '5900'), { host: 'fe80::1', port: 5902 });
  assert.deepEqual(parseTarget('[fe80::1]', '5903'), { host: 'fe80::1', port: 5903 });
});
