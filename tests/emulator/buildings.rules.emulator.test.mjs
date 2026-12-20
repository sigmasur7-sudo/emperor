// اختبارات تصنيف البنايات buildings/{code} على محرك Emulator حقيقي (لا فحص نصي).
// لم تُنفَّذ بعد في هذه البيئة: تحتاج Emulator على جهاز المطوّر (انظر README).
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField } from 'firebase/firestore';

const RULES = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
const ENG_EMAIL = 'sigmasur7@gmail.com';
const FUTURE = 9999999999999;
const PAST = 1;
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
const eng = () => ctx('eng1', { email: ENG_EMAIL, email_verified: true });
const engUnverified = () => ctx('eng2', { email: ENG_EMAIL, email_verified: false });
const outsider = () => ctx('out1', { email: 'out@x.test', email_verified: true });
const seed = (path, data) => env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), ...path), data));
const bld = (c, code = 'C2') => doc(c, 'buildings', code);

// مستخدمون بأدوار حقيقية في وثيقة users
const seedRoles = async () => {
  await seed(['users', 'fore1'], { id: 'fore1', role: 'fore', active: true, from: 0, until: FUTURE, buildings: ['C2'], email: 'f@x.test', name: 'f' });
  await seed(['users', 'fore-off'], { id: 'fore-off', role: 'fore', active: false, from: 0, until: FUTURE, buildings: ['C2'], email: 'fo@x.test', name: 'fo' });
  await seed(['users', 'fore-expired'], { id: 'fore-expired', role: 'fore', active: true, from: 0, until: PAST, buildings: ['C2'], email: 'fe@x.test', name: 'fe' });
  await seed(['users', 'view1'], { id: 'view1', role: 'viewer', active: true, email: 'v@x.test', name: 'v' });
  await seed(['users', 'view-removed'], { id: 'view-removed', role: 'viewer', active: true, removed: true, email: 'vr@x.test', name: 'vr' });
};
const fore = () => ctx('fore1', { email: 'f@x.test', email_verified: true });
const foreOff = () => ctx('fore-off', { email: 'fo@x.test', email_verified: true });
const foreExpired = () => ctx('fore-expired', { email: 'fe@x.test', email_verified: true });
const viewer = () => ctx('view1', { email: 'v@x.test', email_verified: true });
const viewerRemoved = () => ctx('view-removed', { email: 'vr@x.test', email_verified: true });

// ---------- القيم المعتمدة والإنشاء ----------

test('engineer can create classification structures', async () => {
  await assertSucceeds(setDoc(bld(eng()), { section: 'structures' }));
});

test('engineer can create classification finish', async () => {
  await assertSucceeds(setDoc(bld(eng()), { section: 'finish' }));
});

test('engineer can create an explicit unclassified state (section null)', async () => {
  await assertSucceeds(setDoc(bld(eng()), { section: null }));
});

test('value both is rejected', async () => {
  await assertFails(setDoc(bld(eng()), { section: 'both' }));
});

test('wrong casing is rejected', async () => {
  await assertFails(setDoc(bld(eng()), { section: 'Structures' }));
});

test('missing section field is rejected', async () => {
  await assertFails(setDoc(bld(eng()), {}));
});

test('extra field is rejected', async () => {
  await assertFails(setDoc(bld(eng()), { section: 'finish', note: 'x' }));
});

test('non-string section such as a number is rejected', async () => {
  await assertFails(setDoc(bld(eng()), { section: 1 }));
});

test('building code outside C<number> pattern is rejected', async () => {
  await assertFails(setDoc(bld(eng(), 'X1'), { section: 'finish' }));
});

test('unverified engineer cannot create classification', async () => {
  await assertFails(setDoc(bld(engUnverified()), { section: 'finish' }));
});

// ---------- التغيير والإلغاء بالتحديث دون حذف الوثيقة ----------

test('engineer changes section by updating the same document', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertSucceeds(updateDoc(bld(eng()), { section: 'finish' }));
  const snap = await getDoc(bld(eng()));
  assert.equal(snap.data().section, 'finish');
});

test('engineer marks a building unclassified by setting null, keeping the document', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  await assertSucceeds(updateDoc(bld(eng()), { section: null }));
  const snap = await getDoc(bld(eng()));
  assert.equal(snap.exists(), true);
  assert.equal(snap.data().section, null);
});

test('update cannot add an invalid value', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertFails(updateDoc(bld(eng()), { section: 'both' }));
});

test('update cannot add an extra field', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertFails(updateDoc(bld(eng()), { section: 'finish', owner: 'x' }));
});

// ---------- لا حذف لوثيقة البناية ----------

test('engineer cannot delete a building classification document', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  await assertFails(deleteDoc(bld(eng())));
});

test('no role can delete a building classification document', async () => {
  await seedRoles();
  await seed(['buildings', 'C2'], { section: 'finish' });
  await assertFails(deleteDoc(bld(fore())));
  await assertFails(deleteDoc(bld(viewer())));
});

// ---------- القراءة حسب الدور ----------

test('active in-period foreman can read classification', async () => {
  await seedRoles();
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertSucceeds(getDoc(bld(fore())));
});

test('deactivated foreman cannot read classification', async () => {
  await seedRoles();
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertFails(getDoc(bld(foreOff())));
});

test('foreman outside validity period cannot read classification', async () => {
  await seedRoles();
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertFails(getDoc(bld(foreExpired())));
});

test('foreman cannot write classification', async () => {
  await seedRoles();
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertFails(setDoc(bld(fore()), { section: 'finish' }));
  await assertFails(updateDoc(bld(fore()), { section: 'finish' }));
});

test('active viewer can read classification but not write it', async () => {
  await seedRoles();
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertSucceeds(getDoc(bld(viewer())));
  await assertFails(setDoc(bld(viewer()), { section: 'finish' }));
});

test('removed viewer cannot read classification', async () => {
  await seedRoles();
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertFails(getDoc(bld(viewerRemoved())));
});

test('user with no profile cannot read classification', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertFails(getDoc(bld(outsider())));
});

test('unverified engineer cannot read classification', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  await assertFails(getDoc(bld(engUnverified())));
});

// ---------- عدم التأثير على المجموعات الأخرى ----------

test('regression: in-scope foreman can still read apts in scope', async () => {
  await seedRoles();
  await seed(['apts', 'C2-3-1'], { building: 'C2', floor: 3 });
  await assertSucceeds(getDoc(doc(fore(), 'apts', 'C2-3-1')));
});

test('regression: foreman still cannot read apts outside scope', async () => {
  await seedRoles();
  await seed(['apts', 'C4-3-1'], { building: 'C4', floor: 3 });
  await assertFails(getDoc(doc(fore(), 'apts', 'C4-3-1')));
});

test('regression: foreman still cannot write apts', async () => {
  await seedRoles();
  await seed(['apts', 'C2-3-1'], { building: 'C2', floor: 3 });
  await assertFails(updateDoc(doc(fore(), 'apts', 'C2-3-1'), { floor: 4 }));
});

// ---------- حالات الفورمن: active وfrom وuntil ----------
// كل حالة تزرع فورمناً ببيانات محددة، وتتحقق من قراءة buildings.

const FORE_NOW_OK = { from: 0, until: FUTURE, active: true };
const seedForeWith = async (id, overrides) => {
  const base = { id, role: 'fore', email: `${id}@x.test`, name: id, buildings: ['C2'] };
  const data = { ...base, ...overrides };
  // المفاتيح التي تُعطى قيمة undefined تُحذف من الوثيقة
  for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
  await seed(['users', id], data);
  return ctx(id, { email: `${id}@x.test`, email_verified: true });
};
const readBld = async (client) => getDoc(bld(client));

test('foreman window: active and in-period with valid numbers is allowed', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-ok', FORE_NOW_OK);
  await assertSucceeds(readBld(c));
});

test('foreman window: active as string "true" is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-str-active', { ...FORE_NOW_OK, active: 'true' });
  await assertFails(readBld(c));
});

test('foreman window: active as number 1 is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-num-active', { ...FORE_NOW_OK, active: 1 });
  await assertFails(readBld(c));
});

test('foreman window: missing active is rejected (not defaulted to true)', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-no-active', { from: 0, until: FUTURE, active: undefined });
  await assertFails(readBld(c));
});

test('foreman window: active false is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-inactive', { ...FORE_NOW_OK, active: false });
  await assertFails(readBld(c));
});

test('foreman window: missing from is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-no-from', { until: FUTURE, active: true, from: undefined });
  await assertFails(readBld(c));
});

test('foreman window: missing until is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-no-until', { from: 0, active: true, until: undefined });
  await assertFails(readBld(c));
});

test('foreman window: from as string is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-str-from', { ...FORE_NOW_OK, from: '0' });
  await assertFails(readBld(c));
});

test('foreman window: until as string is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-str-until', { ...FORE_NOW_OK, until: String(FUTURE) });
  await assertFails(readBld(c));
});

test('foreman window: until as null is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-null-until', { ...FORE_NOW_OK, until: null });
  await assertFails(readBld(c));
});

test('foreman window: from not before until is rejected (empty or reversed window)', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const same = await seedForeWith('fw-same', { from: 5, until: 5, active: true });
  await assertFails(readBld(same));
  const reversed = await seedForeWith('fw-rev', { from: FUTURE, until: 5, active: true });
  await assertFails(readBld(reversed));
});

test('foreman window: period not yet started is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-future', { from: FUTURE - 1, until: FUTURE, active: true });
  await assertFails(readBld(c));
});

test('foreman window: period already ended is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  const c = await seedForeWith('fw-ended', { from: 0, until: PAST, active: true });
  await assertFails(readBld(c));
});

// ---------- نافذة مفتوحة: فورمن بلا from وuntil ----------

test('foreman with active true and no from/until can read buildings (open window, like fOk)', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  const c = await seedForeWith('fw-open', { from: undefined, until: undefined, active: true });
  await assertSucceeds(readBld(c));
});

test('foreman with no from/until and active missing is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  const c = await seedForeWith('fw-open-no-active', { from: undefined, until: undefined, active: undefined });
  await assertFails(readBld(c));
});

test('foreman with no from/until and active false is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  const c = await seedForeWith('fw-open-inactive', { from: undefined, until: undefined, active: false });
  await assertFails(readBld(c));
});

test('foreman with no from/until and active as string "true" is rejected', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  const c = await seedForeWith('fw-open-str', { from: undefined, until: undefined, active: 'true' });
  await assertFails(readBld(c));
});

test('foreman with only from present (until missing) is rejected even when active true', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  const c = await seedForeWith('fw-only-from', { from: 0, until: undefined, active: true });
  await assertFails(readBld(c));
});

test('foreman with only until present (from missing) is rejected even when active true', async () => {
  await seed(['buildings', 'C2'], { section: 'structures' });
  const c = await seedForeWith('fw-only-until', { from: undefined, until: FUTURE, active: true });
  await assertFails(readBld(c));
});

// ---------- section: مطلوب في التحديث، والحذف ممنوع ----------

test('update that removes the section field is rejected (section is required)', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  await assertFails(updateDoc(bld(eng()), { section: deleteField() }));
});

test('null section is accepted on update and keeps the document', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  await assertSucceeds(updateDoc(bld(eng()), { section: null }));
  assert.equal((await getDoc(bld(eng()))).exists(), true);
});

test('deleting a building document is rejected even for engineer', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  await assertFails(deleteDoc(bld(eng())));
});

// ---------- حالات section: القيم المعتمدة فقط ----------

test('section accepts structures, finish and null only', async () => {
  await assertSucceeds(setDoc(bld(eng(), 'C2'), { section: 'structures' }));
  await assertSucceeds(setDoc(bld(eng(), 'C4'), { section: 'finish' }));
  await assertSucceeds(setDoc(bld(eng(), 'C6'), { section: null }));
});

test('section rejects empty string, booleans, arrays, maps and padded values', async () => {
  for (const bad of ['', true, false, ['finish'], { a: 1 }, 'finish ', ' finish', 'FINISH', 'structure']) {
    await assertFails(setDoc(bld(eng(), 'C2'), { section: bad }));
  }
});

test('section rejects numbers including zero', async () => {
  await assertFails(setDoc(bld(eng(), 'C2'), { section: 0 }));
  await assertFails(setDoc(bld(eng(), 'C2'), { section: 1 }));
});

test('empty document (no section field) is rejected', async () => {
  await assertFails(setDoc(bld(eng(), 'C2'), {}));
});

test('update to null keeps the document and rejects other fields with it', async () => {
  await seed(['buildings', 'C2'], { section: 'finish' });
  await assertFails(updateDoc(bld(eng()), { section: null, extra: 1 }));
});

// ---------- تجميد سلوك checklist (لم يُعدَّل) ----------

test('regression freeze: checklist read still uses isFore (not the stricter buildings rule)', async () => {
  // هذا الاختبار يثبت أن checklist لم يتغيّر. فورمن غير مفعّل يقرؤه كما كان قبل التعديل.
  await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'checklist', 'main'), { sections: [] }));
  const c = await seedForeWith('fw-check', { from: 0, until: PAST, active: false });
  await assertSucceeds(getDoc(doc(c, 'checklist', 'main')));
});
