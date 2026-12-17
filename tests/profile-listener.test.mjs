import test from 'node:test';
import assert from 'node:assert/strict';
import { profileListener, profileErrorAction, accessFor } from '../auth-gate.mjs';

// دالة اشتراك وهمية: تحفظ المعالجات حتى نطلق اللقطات والأخطاء يدوياً
function fakeSubscribe() {
  const sub = { next: null, error: null, unsubscribed: false };
  const subscribe = (ref, next, error) => { sub.next = next; sub.error = error; return () => { sub.unsubscribed = true; }; };
  const snap = (exists, data, fromCache = false) => ({ exists: () => exists, data: () => data, metadata: { fromCache } });
  return { subscribe, sub, snap };
}

test('server snapshot of an existing profile reaches cb with data', () => {
  const f = fakeSubscribe(); const got = [];
  profileListener({ subscribe: f.subscribe, ref: 'r', cb: (p) => got.push(p) });
  f.sub.next(f.snap(true, { role: 'fore' }));
  assert.deepEqual(got, [{ role: 'fore' }]);
});

test('server snapshot of a missing profile reaches cb with null (real absence)', () => {
  const f = fakeSubscribe(); const got = [];
  profileListener({ subscribe: f.subscribe, ref: 'r', cb: (p) => got.push(p) });
  f.sub.next(f.snap(false, undefined, false));
  assert.deepEqual(got, [null]);
});

test('cache-only "missing" snapshot is ignored (no role change to pending)', () => {
  const f = fakeSubscribe(); const got = [];
  profileListener({ subscribe: f.subscribe, ref: 'r', cb: (p) => got.push(p) });
  f.sub.next(f.snap(false, undefined, true));
  assert.deepEqual(got, [], 'cb must not be called for an offline cache miss');
});

test('listener error goes to onError and never to cb(null)', () => {
  const f = fakeSubscribe(); const got = []; const errs = [];
  profileListener({ subscribe: f.subscribe, ref: 'r', cb: (p) => got.push(p), onError: (e) => errs.push(e) });
  f.sub.error(new Error('permission-denied'));
  assert.equal(got.length, 0, 'a listener error must not look like a missing profile');
  assert.equal(errs.length, 1);
});

test('listener error with a known role keeps that role (no fallback to pending)', () => {
  const f = fakeSubscribe();
  let role = 'fore';
  profileListener({
    subscribe: f.subscribe, ref: 'r',
    cb: () => {},
    onError: () => { if (profileErrorAction(role) === 'loadError') role = 'loadError'; },
  });
  f.sub.error(new Error('unavailable'));
  assert.equal(role, 'fore');
});

test('listener error before role is known moves to retry, not to a granted role', () => {
  const f = fakeSubscribe();
  let role = null;
  profileListener({
    subscribe: f.subscribe, ref: 'r',
    cb: () => {},
    onError: () => { if (profileErrorAction(role) === 'loadError') role = 'loadError'; },
  });
  f.sub.error(new Error('unavailable'));
  assert.equal(role, 'loadError');
});

test('listener error on an unverified account never grants a role', () => {
  // الحساب غير الموثّق يبقى على شاشة التحقق، والخطأ لا يمنحه أي دور
  assert.equal(accessFor({ emailVerified: false, isEng: true, profile: null }).state, 'verify');
  assert.equal(profileErrorAction('verify'), 'keep');
});

test('listener error for an engineer whose verification is not confirmed keeps verify, not eng', () => {
  assert.equal(accessFor({ emailVerified: false, isEng: true, profile: { role: 'eng' } }).state, 'verify');
});
