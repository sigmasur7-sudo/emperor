// اختبارات محلية لحراس السكربت التجريبي. لا شبكة فيها ولا تستدعي أي خدمة.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTestUrl, validateTestProject, validateTokenForProject, decodeJwtPayload } from '../scripts/pilot-guards.mjs';

const TEST_URL = 'https://emperor-files-test.example-acct.workers.dev';
const PROD_URL = 'https://emperor-files.albaqir35.workers.dev';
const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tok = (payload) => `${b64u({ alg: 'RS256', kid: 'k' })}.${b64u(payload)}.sig`;
const NOW = 1_800_000_000;

test('عنوان الإنتاج مرفوض حتى لو وُضع في قائمة السماح', () => {
  assert.equal(validateTestUrl(PROD_URL, [PROD_URL]).ok, false);
  assert.equal(validateTestUrl(PROD_URL, [new URL(PROD_URL).origin]).ok, false);
});

test('قائمة السماح الفارغة ترفض كل عنوان', () => {
  const r = validateTestUrl(TEST_URL, []);
  assert.equal(r.ok, false);
  assert.match(r.reason, /لم يُعتمد/);
});

test('عنوان تجريبي معتمد يُقبل', () => {
  assert.equal(validateTestUrl(TEST_URL, [TEST_URL]).ok, true);
});

test('عنوان تجريبي غير موجود في القائمة يُرفض', () => {
  assert.equal(validateTestUrl(TEST_URL, ['https://emperor-files-test-2.example-acct.workers.dev']).ok, false);
});

test('اسم Worker غير تجريبي يُرفض', () => {
  assert.equal(validateTestUrl('https://emperor-files.example-acct.workers.dev', ['https://emperor-files.example-acct.workers.dev']).ok, false);
  assert.equal(validateTestUrl('https://evil.example.com', ['https://evil.example.com']).ok, false);
});

test('http ومسار ومستخدم ضمن العنوان مرفوضة', () => {
  assert.equal(validateTestUrl('http://emperor-files-test.x.workers.dev', ['http://emperor-files-test.x.workers.dev']).ok, false);
  assert.equal(validateTestUrl(TEST_URL + '/api', [TEST_URL + '/api']).ok, false);
  assert.equal(validateTestUrl('https://u:p@emperor-files-test.x.workers.dev', ['https://u:p@emperor-files-test.x.workers.dev']).ok, false);
});

test('القيم الفارغة أو غير الصالحة ترفض', () => {
  assert.equal(validateTestUrl(undefined, [TEST_URL]).ok, false);
  assert.equal(validateTestUrl('ليس عنواناً', [TEST_URL]).ok, false);
});

test('مشروع الإنتاج مرفوض، والمشروع التجريبي يُقبل', () => {
  assert.equal(validateTestProject('emperor-72de6').ok, false);
  assert.equal(validateTestProject('emperor-restore-test').ok, true);
  assert.equal(validateTestProject('emperor-worker-test-2').ok, true);
  assert.equal(validateTestProject('emperor-prod').ok, false);
  assert.equal(validateTestProject('').ok, false);
});

test('توكن يخص مشروع الإنتاج يُرفض لمشروع تجريبي', () => {
  const t = tok({ aud: 'emperor-72de6', iss: 'https://securetoken.google.com/emperor-72de6', exp: NOW + 600 });
  assert.equal(validateTokenForProject(t, 'emperor-restore-test', { nowSeconds: NOW }).ok, false);
});

test('توكن تجريبي صالح يُقبل', () => {
  const t = tok({ aud: 'emperor-restore-test', iss: 'https://securetoken.google.com/emperor-restore-test', exp: NOW + 600 });
  assert.equal(validateTokenForProject(t, 'emperor-restore-test', { nowSeconds: NOW }).ok, true);
});

test('التوكن المنتهي يُقبل فقط إن كان منتهياً فعلاً', () => {
  const past = tok({ aud: 'emperor-restore-test', iss: 'https://securetoken.google.com/emperor-restore-test', exp: NOW - 60 });
  const future = tok({ aud: 'emperor-restore-test', iss: 'https://securetoken.google.com/emperor-restore-test', exp: NOW + 60 });
  assert.equal(validateTokenForProject(past, 'emperor-restore-test', { expired: true, nowSeconds: NOW }).ok, true);
  assert.equal(validateTokenForProject(future, 'emperor-restore-test', { expired: true, nowSeconds: NOW }).ok, false);
});

test('توكن بصيغة خاطئة يُرفض دون أن يُعاد في السبب', () => {
  const r = validateTokenForProject('a.b.c', 'emperor-restore-test', { nowSeconds: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason.includes('a.b.c'), false);
});

test('فك الترميز لا يقبل محارف غريبة', () => {
  assert.equal(decodeJwtPayload('x.y!z.w'), null);
});
