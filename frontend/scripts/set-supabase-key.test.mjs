import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLACEHOLDER, withKey } from './set-supabase-key.mjs';

const source = `anonKey: '${PLACEHOLDER}'`;
const legacy = role => ['e30', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'sig'].join('.');

test('fills in a public key, new or old style', () => {
  for (const key of ['sb_publishable_' + 'x'.repeat(8), legacy('anon')])
    assert.equal(withKey(source, key), `anonKey: '${key}'`);
});

test('refuses a missing key', () => assert.throws(() => withKey(source, undefined), /not set/));

test('refuses secret keys and anything it does not recognise', () => {
  for (const key of ['sb_secret_' + 'x'.repeat(8), legacy('service_role'), 'a.b.c', "x'; alert(1)"])
    assert.throws(() => withKey(source, key), /not the public key/);
});

test('refuses a file without the placeholder', () => assert.throws(() => withKey('', legacy('anon')), /placeholder/));
