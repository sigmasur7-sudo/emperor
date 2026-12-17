// اختبارات قراءة فقط ضد Worker تجريبي معتمد. لا يعمل على الإنتاج مطلقاً.
// الطلبات كلها من نوع GET، ولا يُرسل أي body. لا يقرأ صوراً، ولا يكتب سجلات، ولا يحذف شيئاً.
// التوكنات تُقرأ من متغيرات البيئة فقط، ولا تُطبع ولا تُحفظ. التقرير لا يحتوي توكنات ولا عناوين موقّعة.
//
// الاستخدام (محلياً، بعد اعتماد عنوان تجريبي في ALLOWED_TEST_URLS داخل pilot-guards.mjs):
//   ENVIRONMENT=test TEST_ONLY=yes WORKER_URL=https://<test-worker>.workers.dev \
//   TEST_PROJECT_ID=<test-firebase-project> TOK_ENG=... TOK_EXPIRED=... \
//   node scripts/pilot-test.mjs
//
// Fail-closed: أي إعداد ناقص أو غير تجريبي يوقف السكربت برمز 2 قبل أي طلب.

import { writeFileSync } from 'node:fs';
import {
  ALLOWED_TEST_URLS, validateTestUrl, validateTestProject, validateTokenForProject,
} from './pilot-guards.mjs';

const E = process.env;
const PROBE_ID = 'p_readonly_probe'; // معرّف غير موجود؛ الغرض التحقق من 404 ومن رفض التوكنات

function fail(msg) {
  console.error('CONFIG ERROR (لم يُرسل أي طلب): ' + msg);
  process.exit(2);
}

// ---------- حراسة الإعداد (قبل أي شبكة) ----------
if (E.ENVIRONMENT !== 'test') {
  fail('هذا السكربت للبيئة التجريبية فقط. يجب ضبط ENVIRONMENT=test');
}
if (E.TEST_ONLY !== 'yes') fail('يجب ضبط TEST_ONLY=yes لتأكيد أن كل التوكنات تخص حسابات تجريبية');

const urlCheck = validateTestUrl(E.WORKER_URL, ALLOWED_TEST_URLS);
if (!urlCheck.ok) fail(urlCheck.reason);
const WORKER = new URL(E.WORKER_URL).origin;

const projCheck = validateTestProject(E.TEST_PROJECT_ID);
if (!projCheck.ok) fail(projCheck.reason);
const PROJECT = E.TEST_PROJECT_ID;

if (!E.TOK_ENG || !E.TOK_EXPIRED) fail('TOK_ENG و TOK_EXPIRED مطلوبان');
if (E.TOK_ENG === E.TOK_EXPIRED) fail('التوكنان متطابقان');

const engCheck = validateTokenForProject(E.TOK_ENG, PROJECT, { expired: false });
if (!engCheck.ok) fail('TOK_ENG: ' + engCheck.reason);
const expCheck = validateTokenForProject(E.TOK_EXPIRED, PROJECT, { expired: true });
if (!expCheck.ok) fail('TOK_EXPIRED: ' + expCheck.reason);

// ---------- أدوات ----------
const results = [];
const check = (group, name, ok, detail = '') => results.push({ group, name, ok: !!ok, detail: String(detail) });

async function get(path, { token, origin } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (origin) headers.Origin = origin;
  let r;
  try {
    // الطريقة مثبتة على GET فقط، ولا يُمرَّر body
    r = await fetch(WORKER + path, { method: 'GET', headers, redirect: 'manual' });
  } catch (err) {
    console.error(`NETWORK ERROR على GET ${path}: ${err.cause?.code || err.message}. توقف التشغيل.`);
    process.exit(3);
  }
  await r.arrayBuffer().catch(() => {}); // الجسم يُتجاهل ولا يُخزَّن
  return r;
}

// ---------- A. الوصول والتوثيق ----------
const A = 'A. الوصول والتوثيق';
check(A, 'health يعيد 200', (await get('/api/health')).status === 200);
check(A, 'بلا توكن -> 401', (await get(`/api/photos/${PROBE_ID}`)).status === 401);
check(A, 'توكن بصيغة خاطئة -> 401', (await get(`/api/photos/${PROBE_ID}`, { token: 'a.b.c' })).status === 401);
check(A, 'توكن منتهٍ -> 401', (await get(`/api/photos/${PROBE_ID}`, { token: E.TOK_EXPIRED })).status === 401);

// ---------- B. قراءة بتوكن تجريبي صالح (لا تقرأ محتوى صورة) ----------
const B = 'B. قراءة بتوكن تجريبي';
check(B, 'معرّف غير موجود بتوكن صالح -> 404', (await get(`/api/photos/${PROBE_ID}`, { token: E.TOK_ENG })).status === 404);

// ---------- C. CORS ----------
const C = 'C. CORS';
const foreign = await get('/api/health', { origin: 'https://evil.example' });
check(C, 'أصل غريب لا يُسمح له', !foreign.headers.get('access-control-allow-origin'));

// ---------- التقرير ----------
const passed = results.filter(r => r.ok).length;
const failed = results.filter(r => !r.ok).length;
const lines = [
  '# تقرير الاختبار التجريبي للقراءة فقط',
  '',
  `التاريخ: ${new Date().toISOString()}`,
  `تم تشغيل ${results.length} اختبار: ${passed} ناجح، ${failed} فاشل`,
  '',
  '| المجموعة | الاختبار | النتيجة | التفاصيل |',
  '|---|---|---|---|',
  ...results.map(r => `| ${r.group} | ${r.name} | ${r.ok ? 'ناجح' : 'فاشل'} | ${r.detail} |`),
  '',
  'جميع الطلبات من نوع GET. لم يُرفع أي ملف، ولم يُحذف أو يُعدَّل أي سجل.',
];
writeFileSync('pilot-readonly-report.md', lines.join('\n') + '\n');
console.log(lines.join('\n'));
process.exit(failed === 0 ? 0 : 1);
