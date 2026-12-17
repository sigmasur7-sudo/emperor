// اختبارات قواعد Firestore على محرك Emulator حقيقي (لا فحص نصي).
// لم تُنفَّذ بعد في هذه البيئة: تحتاج Emulator على جهاز المطوّر (انظر README).
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, collection, getDocs } from 'firebase/firestore';

const RULES = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
const ENG_EMAIL = 'sigmasur7@gmail.com';
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'emperor-rules-test', // مشروع اختباري فقط، لا علاقة له بالإنتاج
    firestore: { rules: RULES, host: '127.0.0.1', port: 8080 },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
const unverified = (uid) => ctx(uid, { email: `${uid}@x.test`, email_verified: false });
const verified = (uid, email = `${uid}@x.test`) => ctx(uid, { email, email_verified: true });
const engVerified = () => ctx('eng1', { email: ENG_EMAIL, email_verified: true });
const engUnverified = () => ctx('eng2', { email: ENG_EMAIL, email_verified: false });
const seed = (path, data) => env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), ...path), data));

// ---------- 5) المستخدم غير الموثّق: يقرأ ملفه، ولا يقرأ غيره ----------

test('unverified user can read own profile even when it does not exist yet', async () => {
  await assertSucceeds(getDoc(doc(unverified('u1'), 'users', 'u1')));
});

test('unverified user can read own existing profile', async () => {
  await seed(['users', 'u1'], { id: 'u1', role: 'pending', email: 'u1@x.test', name: 'u1', at: 1 });
  await assertSucceeds(getDoc(doc(unverified('u1'), 'users', 'u1')));
});

test('unverified user cannot read another user profile', async () => {
  await seed(['users', 'u9'], { id: 'u9', role: 'fore' });
  await assertFails(getDoc(doc(unverified('u1'), 'users', 'u9')));
});

// فجوة معروفة: القواعد الحالية تسمح للمالك بإنشاء ملف pending دون التحقق من البريد.
// الاختبار يثبت السلوك الحالي. إذا أُضيف شرط التحقق إلى القواعد يجب أن يصبح هذا الاختبار assertFails.
test('KNOWN GAP: unverified owner can create a pending profile directly (rules do not check verification)', async () => {
  await assertSucceeds(setDoc(doc(unverified('u2'), 'users', 'u2'), { id: 'u2', role: 'pending', email: 'u2@x.test', name: 'u2', at: 1 }));
});

// ---------- الدعوات ----------

test('invite: unverified user cannot create a viewer profile even with an active invite', async () => {
  await seed(['invites', 'v@x.test'], { email: 'v@x.test', role: 'viewer', active: true, name: 'V' });
  await assertFails(setDoc(doc(unverified('v'), 'users', 'v'), { id: 'v', role: 'viewer', email: 'v@x.test', name: 'V', at: 1, invited: true }));
});

test('invite: verified user with active invite creates viewer profile', async () => {
  await seed(['invites', 'v2@x.test'], { email: 'v2@x.test', role: 'viewer', active: true, name: 'V2' });
  await assertSucceeds(setDoc(doc(verified('v2', 'v2@x.test'), 'users', 'v2'), { id: 'v2', role: 'viewer', email: 'v2@x.test', name: 'V2', at: 1, invited: true }));
});

test('invite: unverified user cannot read the invite document', async () => {
  await seed(['invites', 'i@x.test'], { email: 'i@x.test', role: 'viewer', active: true });
  await assertFails(getDoc(doc(unverified('i'), 'invites', 'i@x.test')));
});

test('invite: verified user can read only the invite for own email', async () => {
  await seed(['invites', 'own@x.test'], { email: 'own@x.test', role: 'viewer', active: true });
  await seed(['invites', 'other@x.test'], { email: 'other@x.test', role: 'viewer', active: true });
  await assertSucceeds(getDoc(doc(verified('own', 'own@x.test'), 'invites', 'own@x.test')));
  await assertFails(getDoc(doc(verified('own', 'own@x.test'), 'invites', 'other@x.test')));
});

// ---------- 4) صلاحيات المهندس ----------

test('engineer must be verified: unverified engineer email cannot change a role', async () => {
  await seed(['users', 'u3'], { id: 'u3', role: 'pending', email: 'u3@x.test', name: 'u3', at: 1 });
  await assertFails(updateDoc(doc(engUnverified(), 'users', 'u3'), { role: 'fore' }));
});

test('verified engineer can approve a pending profile', async () => {
  await seed(['users', 'u4'], { id: 'u4', role: 'pending', email: 'u4@x.test', name: 'u4', at: 1 });
  await assertSucceeds(updateDoc(doc(engVerified(), 'users', 'u4'), { role: 'fore' }));
});

test('unverified engineer email cannot list all users', async () => {
  await seed(['users', 'u5'], { id: 'u5', role: 'pending' });
  await assertFails(getDocs(collection(engUnverified(), 'users')));
});

// ---------- الفورمن والمشرف: نطاق البنايات ----------

test('foreman in scope reads an apartment of an assigned building only', async () => {
  await seed(['users', 'f1'], { id: 'f1', role: 'fore', active: true, buildings: ['C2'], from: 0, until: 9999999999999, perms: {} });
  await seed(['apts', 'C2-1-1'], { building: 'C2', floor: 1, apt: 1 });
  await seed(['apts', 'C4-1-1'], { building: 'C4', floor: 1, apt: 1 });
  const f = ctx('f1', { email: 'f1@x.test', email_verified: true });
  await assertSucceeds(getDoc(doc(f, 'apts', 'C2-1-1')));
  await assertFails(getDoc(doc(f, 'apts', 'C4-1-1')));
});

test('foreman created but unverified is still allowed by rules (rules do not gate foremen on verification)', async () => {
  // هذا يوافق قرار المنتج: الفورمن القديم غير الموثّق يبقى بصلاحياته
  await seed(['users', 'f2'], { id: 'f2', role: 'fore', active: true, buildings: ['C2'], from: 0, until: 9999999999999, perms: {} });
  await seed(['apts', 'C2-2-2'], { building: 'C2', floor: 2, apt: 2 });
  await assertSucceeds(getDoc(doc(unverified('f2'), 'apts', 'C2-2-2')));
});
