import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifySendMessage, sendFailureMessage, checkFailureMessage, verifyPendingMessage,
  latestGuard, singleFlight,
} from '../auth-gate.mjs';

const EMAIL = 'ali@x.test';

test('screen never says a message was sent unless the send succeeded', () => {
  assert.ok(!verifySendMessage({ state: 'failed', code: 'auth/internal-error' }, EMAIL).includes('أرسلنا'));
  assert.ok(!verifySendMessage({ state: 'sending' }, EMAIL).includes('أرسلنا'));
  assert.ok(!verifySendMessage({ state: 'idle' }, EMAIL).includes('أرسلنا'));
});

test('sent state confirms the send and names the email', () => {
  const t = verifySendMessage({ state: 'sent' }, EMAIL);
  assert.ok(t.includes('أرسلنا'));
  assert.ok(t.includes(EMAIL));
});

test('sending and idle states give honest, distinct text', () => {
  assert.ok(verifySendMessage({ state: 'sending' }, EMAIL).includes('جاري'));
  assert.ok(verifySendMessage({ state: 'idle' }, EMAIL).includes('إذا ما وصلتك'));
});

test('send failure: rate limit, network, and unknown codes are each described', () => {
  assert.ok(sendFailureMessage('auth/too-many-requests').includes('كثيرة'));
  assert.ok(sendFailureMessage('auth/network-request-failed').includes('الاتصال'));
  assert.ok(sendFailureMessage('no-user').includes('سجّل الدخول'));
  const unknown = sendFailureMessage('auth/some-new-code');
  assert.ok(unknown.includes('auth/some-new-code'), 'unknown codes are shown as-is, not guessed');
});

test('retryable send failures offer a retry; no-user asks to sign in instead', () => {
  for (const c of ['auth/too-many-requests', 'auth/network-request-failed', 'auth/x']) {
    assert.ok(sendFailureMessage(c).includes('أعد إرسال الرسالة'), c);
  }
  assert.ok(!sendFailureMessage('no-user').includes('أعد إرسال الرسالة'));
});

test('check failure: network and expired session are separate from a generic failure', () => {
  assert.ok(checkFailureMessage('auth/network-request-failed').includes('الاتصال'));
  assert.ok(checkFailureMessage('auth/user-token-expired').includes('سجّل الدخول'));
  assert.ok(checkFailureMessage('auth/weird').includes('auth/weird'));
  assert.notEqual(checkFailureMessage('auth/network-request-failed'), checkFailureMessage('auth/weird'));
});

test('not-yet-verified message offers resend and does not claim the cause (no expiry guess)', () => {
  assert.ok(verifyPendingMessage.includes('غير موثّق'));
  assert.ok(verifyPendingMessage.includes('أعد إرسال الرسالة'));
  assert.ok(!/منتهي|انتهت صلاحية|مستخدم سابقاً/.test(verifyPendingMessage));
});

test('latestGuard: only the most recent call is current', () => {
  const guard = latestGuard();
  const first = guard();
  assert.equal(first(), true);
  const second = guard();
  assert.equal(first(), false, 'an older load must stop');
  assert.equal(second(), true);
  const third = guard();
  assert.equal(second(), false);
  assert.equal(third(), true);
});

test('singleFlight: concurrent calls with the same key share one run', async () => {
  const run = singleFlight();
  let calls = 0;
  const fn = async () => { calls++; await new Promise(r => setTimeout(r, 5)); return 'ok'; };
  const [a, b] = await Promise.all([run('u1', fn), run('u1', fn)]);
  assert.equal(a, 'ok');
  assert.equal(b, 'ok');
  assert.equal(calls, 1);
});

test('singleFlight: after completion a new call runs again', async () => {
  const run = singleFlight();
  let calls = 0;
  const fn = async () => { calls++; return calls; };
  assert.equal(await run('u1', fn), 1);
  assert.equal(await run('u1', fn), 2);
});

test('singleFlight: different keys do not block each other', async () => {
  const run = singleFlight();
  const seen = [];
  await Promise.all([run('a', async () => seen.push('a')), run('b', async () => seen.push('b'))]);
  assert.deepEqual(seen.sort(), ['a', 'b']);
});

test('singleFlight: a failed run is cleared so the next call retries', async () => {
  const run = singleFlight();
  await assert.rejects(run('u1', async () => { throw new Error('net'); }));
  assert.equal(await run('u1', async () => 'recovered'), 'recovered');
});
