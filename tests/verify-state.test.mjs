import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sendTracker, verifySendMessage, profileDecision, ensureInTransaction, profileErrorAction,
} from '../auth-gate.mjs';

const EMAIL = 'ali@x.test';

// ---------- 1) فشل التسجيل لا يترك حالة "إرسال" ----------

test('failed registration resets send state: no fake "sent" or "sending" afterwards', () => {
  const t = sendTracker();
  t.start(null);            // بداية التسجيل (قبل إنشاء الحساب)
  t.reset();                // فشل createUserWithEmailAndPassword
  const later = verifySendMessage(t.get('uid-new'), EMAIL);
  assert.ok(!later.includes('أرسلنا'));
  assert.ok(!later.includes('جاري'));
});

test('register fails, then login as an unverified account shows the honest idle text', () => {
  const t = sendTracker();
  t.start(null);
  t.reset();
  // دخول لاحق بحساب آخر غير موثّق
  const msg = verifySendMessage(t.get('uid-login'), EMAIL);
  assert.ok(msg.includes('إذا ما وصلتك'));
});

test('a send state from one account never shows on another account', () => {
  const t = sendTracker();
  t.start('uid-A');
  t.sent();
  assert.equal(t.get('uid-A').state, 'sent');
  assert.equal(t.get('uid-B').state, 'idle', 'account B must not inherit account A send state');
  assert.equal(t.get(null).state, 'idle');
});

test('failed send keeps the error code for the current account only', () => {
  const t = sendTracker();
  t.start('uid-A');
  t.failed('auth/too-many-requests');
  assert.deepEqual(t.get('uid-A'), { state: 'failed', code: 'auth/too-many-requests' });
  assert.equal(t.get('uid-B').state, 'idle');
});

// ---------- 2) مسار الحساب غير الموثّق ----------

test('profile decision: unverified missing profile waits (verify screen, not loadError)', () => {
  assert.equal(profileDecision({ exists: false, emailVerified: false }), 'wait');
});

test('profile decision: existing profile is kept whatever the verification state', () => {
  assert.equal(profileDecision({ exists: true, emailVerified: false }), 'existing');
  assert.equal(profileDecision({ exists: true, emailVerified: true }), 'existing');
});

test('profile decision: verified missing profile is created', () => {
  assert.equal(profileDecision({ exists: false, emailVerified: true }), 'create');
});

// ---------- fake transactional store (يحاكي قراءة/كتابة داخل معاملة) ----------

function fakeStore(initial = {}) {
  const docs = new Map(Object.entries(initial));
  const writes = [];
  const invites = new Map();
  const reads = { invite: 0 };
  return {
    docs, writes, invites, reads,
    // معاملة: القراءة من الحالة الحالية، والكتابة تُسجَّل
    tx() {
      return {
        get: async (key) => ({ exists: docs.has(key), data: () => docs.get(key) }),
        set: (key, data) => { writes.push({ key, data }); docs.set(key, data); },
      };
    },
  };
}

async function runEnsure(store, { uid, emailVerified, pendingName = '', invite = null, failRead = false, failInvite = false }) {
  const tx = store.tx();
  return ensureInTransaction({
    read: async () => {
      if (failRead) throw new Error('network');
      const s = await tx.get(uid);
      return { exists: s.exists, data: s.exists ? s.data() : null };
    },
    readInvite: async () => {
      store.reads.invite++;
      if (failInvite) throw new Error('network');
      return invite;
    },
    write: (p) => tx.set(uid, p),
    uid, email: EMAIL, emailVerified, pendingName, now: 1,
  });
}

test('unverified account: no invite read, no write, action wait', async () => {
  const store = fakeStore();
  const r = await runEnsure(store, { uid: 'u1', emailVerified: false });
  assert.equal(r.action, 'wait');
  assert.equal(r.profile, null);
  assert.equal(store.reads.invite, 0);
  assert.equal(store.writes.length, 0);
});

test('verified invited account is created as viewer with the invite name', async () => {
  const store = fakeStore();
  const r = await runEnsure(store, { uid: 'u2', emailVerified: true, invite: { role: 'viewer', active: true, name: 'Ali' } });
  assert.equal(r.action, 'created');
  assert.equal(r.profile.role, 'viewer');
  assert.equal(r.profile.invited, true);
  assert.equal(store.writes.length, 1);
});

test('verified uninvited account is created as pending with typed name', async () => {
  const store = fakeStore();
  const r = await runEnsure(store, { uid: 'u3', emailVerified: true, pendingName: 'Sara' });
  assert.equal(r.profile.role, 'pending');
  assert.equal(r.profile.name, 'Sara');
});

test('existing profile is returned as-is and never overwritten', async () => {
  const fore = { id: 'u4', role: 'fore', buildings: ['C2'] };
  const store = fakeStore({ u4: fore });
  const r = await runEnsure(store, { uid: 'u4', emailVerified: true, pendingName: 'Other' });
  assert.equal(r.action, 'existing');
  assert.equal(store.writes.length, 0);
  assert.equal(store.docs.get('u4').role, 'fore');
});

test('stale device view (file looked missing) does not overwrite a role the engineer just set', async () => {
  // جهاز يظن أن الملف غير موجود، لكن المهندس فعّل الحساب قبل كتابة الجهاز
  const store = fakeStore();
  const staleView = profileDecision({ exists: false, emailVerified: true });
  assert.equal(staleView, 'create');
  store.docs.set('u5', { id: 'u5', role: 'fore' });   // تفعيل المهندس من جهاز آخر
  const r = await runEnsure(store, { uid: 'u5', emailVerified: true });
  assert.equal(r.action, 'existing', 'transaction read is authoritative');
  assert.equal(store.writes.length, 0);
  assert.equal(store.docs.get('u5').role, 'fore');
});

test('two devices creating the same profile: only the first writes, the second keeps it', async () => {
  const store = fakeStore();
  const first = await runEnsure(store, { uid: 'u6', emailVerified: true, pendingName: 'A' });
  const second = await runEnsure(store, { uid: 'u6', emailVerified: true, pendingName: 'B' });
  assert.equal(first.action, 'created');
  assert.equal(second.action, 'existing');
  assert.equal(store.writes.length, 1);
  assert.equal(store.docs.get('u6').name, 'A');
});

test('failed read rejects and writes nothing (no pending profile written over an existing one)', async () => {
  const store = fakeStore({ u7: { id: 'u7', role: 'viewer', active: true } });
  await assert.rejects(runEnsure(store, { uid: 'u7', emailVerified: true, failRead: true }), /network/);
  assert.equal(store.writes.length, 0);
});

test('failed invite read rejects and writes nothing', async () => {
  const store = fakeStore();
  await assert.rejects(runEnsure(store, { uid: 'u8', emailVerified: true, failInvite: true }), /network/);
  assert.equal(store.writes.length, 0);
});

// ---------- 3) خطأ الاستماع لا يغيّر الدور ----------

test('listener error before role is known shows retry (loadError)', () => {
  assert.equal(profileErrorAction(null), 'loadError');
  assert.equal(profileErrorAction(undefined), 'loadError');
  assert.equal(profileErrorAction('loadError'), 'loadError');
});

test('listener error after role is known keeps the role (never falls back to pending)', () => {
  for (const r of ['eng', 'fore', 'viewer', 'pending', 'blocked', 'verify']) {
    assert.equal(profileErrorAction(r), 'keep', r);
  }
});
