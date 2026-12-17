import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// data.js يستورد Firebase من CDN فلا يمكن تحميله في Node، لذلك نتحقق من بنيته كنص
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const data = read('data.js');
const app = read('app.js');
const rules = read('firestore.rules');

test('register: a failed account creation resets the send state', () => {
  assert.match(data, /verify\.start\(null\);\s*let cred;\s*try \{\s*cred = await createUserWithEmailAndPassword/);
  assert.match(data, /catch \(e\) \{[\s\S]*?verify\.reset\(\);\s*throw e;/);
});

test('send state is read only for the signed-in account', () => {
  assert.match(data, /verifySendState = \(\) => verify\.get\(/);
});

test('profile creation goes through a transaction and never writes outside it', () => {
  assert.match(data, /runTransaction\(db, \(tx\) => ensureInTransaction\(/);
  assert.ok(!/setDoc\(ref, p\)/.test(data), 'no direct setDoc of the profile');
});

test('profile creation does not swallow read or write errors', () => {
  const start = data.indexOf('async function ensureProfileOnce');
  const end = data.indexOf('export function watchProfile');
  assert.ok(start >= 0 && end > start, 'ensureProfileOnce must exist before watchProfile');
  const fn = data.slice(start, end);
  const lines = fn.split('\n').filter(l => !l.includes('localStorage'));
  assert.ok(!lines.some(l => /catch \(/.test(l)), 'no catch around profile read or write');
});

test('existing profile is read with cache-capable getDoc before any transaction (offline start works)', () => {
  const start = data.indexOf('async function ensureProfileOnce');
  const end = data.indexOf('export function watchProfile');
  const seg = data.slice(start, end);
  const read = seg.indexOf('await getDoc(ref)');
  const tx = seg.indexOf('runTransaction(');
  assert.ok(read >= 0 && tx > read, 'getDoc must come before runTransaction');
  assert.match(seg, /if \(pre\.exists\(\)\) return pre\.data\(\);/);
});

const gate = read('auth-gate.mjs');

test('profile listener lives in the pure module and data.js uses it', () => {
  assert.match(data, /profileListener\(\{ subscribe: onSnapshot,/);
  assert.match(gate, /export function profileListener\(/);
});

test('profile listener: a cache-only "missing" snapshot is ignored', () => {
  assert.match(gate, /if \(!s\.exists\(\) && s\.metadata\.fromCache\) return;/);
});

test('profile listener: an error is reported, never turned into "missing"', () => {
  assert.ok(!/\(\) => cb\(null\)/.test(data));
  assert.ok(!/\(\) => cb\(null\)/.test(gate));
  assert.match(gate, /if \(onError\) onError\(err\);/);
});

test('app: listener error uses the policy and does not change the role to pending', () => {
  assert.match(app, /profileErrorAction\(S\.role\) === 'loadError'/);
  assert.ok(!/S\.role = 'pending'/.test(app));
});

test('app: every load is guarded so stale loads cannot apply', () => {
  assert.match(app, /const current = isCurrentLoad\(\);/);
  assert.match(app, /if \(!current\(\)\) return;/);
  assert.match(app, /if \(current\(\)\) applyAccess/);
});

test('firestore rules: owner can read own profile without verification', () => {
  const block = rules.slice(rules.indexOf('match /users/{uid}'), rules.indexOf('match /apts/'));
  assert.match(block, /allow read: if isEng\(\) \|\| \(signed\(\) && request\.auth\.uid == uid\);/);
  assert.ok(!/email_verified/.test(block), 'the users rules must not require verification for the owner');
});

test('firestore rules: owner can create a pending profile without verification gate in the users rule', () => {
  const block = rules.slice(rules.indexOf('match /users/{uid}'), rules.indexOf('match /apts/'));
  assert.match(block, /allow create: if signed\(\) && request\.auth\.uid == uid/);
});
