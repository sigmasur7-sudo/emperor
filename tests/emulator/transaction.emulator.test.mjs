// اختبارات المعاملات (Transactions) والكاش غير المتصل على Firestore Emulator.
// الكود المختبَر هو نفسه منطق ensureInTransaction من auth-gate.mjs، مع محوّلات تطابق data.js.
// لم تُنفَّذ بعد في هذه البيئة: تحتاج Emulator على جهاز المطوّر (انظر README).
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, runTransaction, onSnapshot, disableNetwork, enableNetwork,
} from 'firebase/firestore';
import { ensureInTransaction } from '../../auth-gate.mjs';

const RULES = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'emperor-tx-test',
    firestore: { rules: RULES, host: '127.0.0.1', port: 8080 },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const seed = (path, data) => env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), ...path), data));
const device = (uid) => env.authenticatedContext(uid, { email: `${uid}@x.test`, email_verified: true }).firestore();
const engineer = () => env.authenticatedContext('eng', { email: 'sigmasur7@gmail.com', email_verified: true }).firestore();

// محوّلات مطابقة لـ data.js: القراءة والكتابة داخل المعاملة
function txEnsure(db, uid, { emailVerified = true, invite = null, pendingName = '' } = {}) {
  const ref = doc(db, 'users', uid);
  return runTransaction(db, (tx) => ensureInTransaction({
    read: async () => {
      const s = await tx.get(ref);
      return { exists: s.exists(), data: s.exists() ? s.data() : null };
    },
    readInvite: async () => {
      const s = await tx.get(doc(db, 'invites', `${uid}@x.test`));
      return s.exists() ? s.data() : invite;
    },
    write: (p) => tx.set(ref, p),
    uid, email: `${uid}@x.test`, emailVerified, pendingName, now: Date.now(),
  }));
}

// ---------- 1) جهازان لا يكتبان فوق ملف واحد ----------

test('two devices creating the same profile at once: exactly one profile, no overwrite', async () => {
  const a = await Promise.all([txEnsure(device('u1'), 'u1', { pendingName: 'A' }), txEnsure(device('u1'), 'u1', { pendingName: 'B' })]);
  const created = a.filter((r) => r.action === 'created');
  assert.equal(created.length, 1, 'only one device creates');
  const stored = await env.withSecurityRulesDisabled((c) => getDoc(doc(c.firestore(), 'users', 'u1')));
  assert.equal(stored.data().name, created[0].profile.name, 'stored profile is the one that was created');
});

test('engineer changes the role during a device transaction: the device keeps the engineer role', async () => {
  // الجهاز يقرأ الملف، ثم يغيّر المهندس الدور قبل أن يكتب الجهاز.
  // المعاملة تُعاد تلقائياً، والقراءة الجديدة هي المرجع، فلا يُكتب فوق الدور.
  let changed = false;
  const db = device('u2');
  const r = await runTransaction(db, async (tx) => {
    const ref = doc(db, 'users', 'u2');
    const s = await tx.get(ref);
    if (!changed) {
      changed = true;
      await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'users', 'u2'), { id: 'u2', role: 'fore', buildings: ['C2'] }));
    }
    if (s.exists()) return { action: 'existing', profile: s.data() };
    tx.set(ref, { id: 'u2', role: 'pending' });
    return { action: 'created' };
  });
  assert.equal(r.action, 'existing', 'retry must see the role set by the engineer');
  const stored = await env.withSecurityRulesDisabled((c) => getDoc(doc(c.firestore(), 'users', 'u2')));
  assert.equal(stored.data().role, 'fore');
});

test('unverified device cannot create a profile through the transaction', async () => {
  const r = await txEnsure(device('u3'), 'u3', { emailVerified: false });
  assert.equal(r.action, 'wait');
  const stored = await env.withSecurityRulesDisabled((c) => getDoc(doc(c.firestore(), 'users', 'u3')));
  assert.equal(stored.exists(), false);
});

// ---------- 2) الكاش غير المتصل ثم عودة الاتصال ----------

test('offline device reads cached profile; engineer change arrives after reconnecting', async () => {
  await seed(['users', 'u4'], { id: 'u4', role: 'viewer', active: true, email: 'u4@x.test', name: 'u4' });
  const dev = device('u4');
  const first = await getDoc(doc(dev, 'users', 'u4'));       // اتصال: يملأ الكاش
  assert.equal(first.data().role, 'viewer');

  await disableNetwork(dev);                                  // انقطاع الاتصال
  const offline = await getDoc(doc(dev, 'users', 'u4'));      // من الكاش
  assert.equal(offline.data().role, 'viewer', 'offline start uses cached profile');

  // المهندس يغيّر الصلاحية أثناء انقطاع الجهاز
  await updateDoc(doc(engineer(), 'users', 'u4'), { role: 'blocked' });

  const seen = [];
  const stop = onSnapshot(doc(dev, 'users', 'u4'), (s) => seen.push(s.data() && s.data().role));
  await enableNetwork(dev);                                   // عودة الاتصال
  await waitFor(() => seen.includes('blocked'), 8000);
  stop();
  assert.ok(seen.includes('blocked'), 'device receives the server role after reconnecting');
});

test('offline device with no cache for a profile: read fails (no guessed role)', async () => {
  await seed(['users', 'u5'], { id: 'u5', role: 'fore' });
  const dev = device('u6');
  await disableNetwork(dev);
  await assert.rejects(getDoc(doc(dev, 'users', 'u5')));
});

// ---------- 6) خطأ الاستماع لا يعطي دوراً ----------

test('listener on a forbidden profile reports an error and never delivers a snapshot', async () => {
  await seed(['users', 'u7'], { id: 'u7', role: 'fore' });
  const dev = device('u8');
  const got = [];
  const errors = [];
  const stop = onSnapshot(doc(dev, 'users', 'u7'), (s) => got.push(s), (err) => errors.push(err));
  await waitFor(() => errors.length > 0, 8000);
  stop();
  assert.equal(got.length, 0, 'no snapshot (not even a null profile) for a forbidden read');
  assert.equal(errors.length, 1);
});

async function waitFor(cond, ms) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}
