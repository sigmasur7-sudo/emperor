// تدفق التسجيل والتحقق على Auth Emulator. يحاكي ترتيب register() في data.js.
// لم تُنفَّذ بعد في هذه البيئة: تحتاج Emulator على جهاز المطوّر (انظر README).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, createUserWithEmailAndPassword, sendEmailVerification,
  onAuthStateChanged, applyActionCode, signOut,
} from 'firebase/auth';
import { sendTracker, verifySendMessage } from '../../auth-gate.mjs';

const PROJECT = 'emperor-auth-test';
const EMU = 'http://127.0.0.1:9099';
let app, auth;

before(() => {
  app = initializeApp({ apiKey: 'fake-api-key', projectId: PROJECT }, 'auth-flow-test');
  auth = getAuth(app);
  connectAuthEmulator(auth, EMU, { disableWarnings: true });
});
after(async () => { await deleteApp(app); });

async function oobCodeFor(email, type) {
  const res = await fetch(`${EMU}/emulator/v1/projects/${PROJECT}/oobCodes`);
  const { oobCodes } = await res.json();
  const hit = oobCodes.filter((o) => o.email === email && o.requestType === type).pop();
  if (!hit) throw new Error('no oob code for ' + email);
  return hit.oobCode;
}

test('onAuthStateChanged fires before the verification send finishes, and the screen never says "sent" early', async () => {
  const tracker = sendTracker();
  const email = 'order@x.test';
  const events = [];
  let sawUnverifiedAt = null;

  const unsub = onAuthStateChanged(auth, (user) => {
    if (!user) return;
    events.push('auth-callback');
    sawUnverifiedAt = { emailVerified: user.emailVerified, text: verifySendMessage(tracker.get(user.uid), email) };
  });

  // مطابق لـ register(): الحالة تُضبط قبل إنشاء الحساب
  tracker.start(null);
  const cred = await createUserWithEmailAndPassword(auth, email, 'secret123');
  tracker.start(cred.user.uid);
  const sending = sendEmailVerification(cred.user).then(() => { tracker.sent(); events.push('send-resolved'); });
  await sending;
  unsub();

  assert.ok(events.includes('auth-callback'));
  assert.equal(sawUnverifiedAt.emailVerified, false);
  assert.ok(!sawUnverifiedAt.text.includes('أرسلنا'), 'callback must not show "sent" before the send finished');
  assert.ok(verifySendMessage(tracker.get(cred.user.uid), email).includes('أرسلنا'), 'after the send resolves it is "sent"');
  await signOut(auth);
});

test('after the link is applied, reload plus forced token refresh makes email_verified true', async () => {
  const email = 'claim@x.test';
  const cred = await createUserWithEmailAndPassword(auth, email, 'secret123');
  await sendEmailVerification(cred.user);

  const before = await cred.user.getIdTokenResult();
  assert.equal(before.claims.email_verified, false, 'stale token before verification');

  await applyActionCode(auth, await oobCodeFor(email, 'VERIFY_EMAIL'));
  await cred.user.reload();
  await cred.user.getIdToken(true);
  const after = await cred.user.getIdTokenResult();
  assert.equal(after.claims.email_verified, true, 'token now carries email_verified=true for Firestore rules');
  await signOut(auth);
});

test('a used verification link fails on the second use (error is shown as a check failure, not as a role)', async () => {
  const email = 'used@x.test';
  const cred = await createUserWithEmailAndPassword(auth, email, 'secret123');
  await sendEmailVerification(cred.user);
  const code = await oobCodeFor(email, 'VERIFY_EMAIL');
  await applyActionCode(auth, code);
  await assert.rejects(applyActionCode(auth, code));
  await signOut(auth);
});

test('send failure is reported through the tracker with the error code, not as sent', async () => {
  // لا يمكن تحديد سبب فشل حقيقي على Emulator بشكل موثوق، لذلك نتحقق من المنطق فقط:
  // أي خطأ من sendEmailVerification يُسجَّل كفشل مع رمزه، ولا يصبح "sent".
  const tracker = sendTracker();
  tracker.start('uid-x');
  tracker.failed('auth/too-many-requests');
  const msg = verifySendMessage(tracker.get('uid-x'), 'x@x.test');
  assert.ok(!msg.includes('أرسلنا'));
  assert.ok(msg.includes('كثيرة'));
});
