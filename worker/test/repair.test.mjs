// اختبارات محلية لإصلاح أسطر "private_key" الفعلية داخل FIREBASE_SA.
// مفتاح وهمي بالكامل، لا يُستخدم أي سر حقيقي.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { repairPrivateKeyNewlines } from '../src/index.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const EMAIL = 'svc@emperor-72de6.iam.gserviceaccount.com';
// الصيغة الصحيحة: \n مكتوبة كحرفين داخل النص
const good = JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: privateKey }, null, 2);
// الصيغة التالفة: الأسطر داخل private_key صارت أسطراً حقيقية
const broken = good.replace(/\\n/g, '\n');

test('أسطر حقيقية داخل private_key تصبح قابلة للقراءة', () => {
  assert.throws(() => JSON.parse(broken), SyntaxError);
  const sa = JSON.parse(repairPrivateKeyNewlines(broken));
  assert.equal(sa.private_key, privateKey);
  assert.equal(sa.client_email, EMAIL);
});

test('الأسطر الفاصلة بين الحقول تبقى كما هي: الإصلاح يعيد النص الصحيح بالضبط', () => {
  assert.equal(repairPrivateKeyNewlines(broken), good);
});

test('النص الصحيح أصلاً لا يتغير', () => {
  assert.equal(repairPrivateKeyNewlines(good), good);
});

test('CRLF داخل private_key يُعالج أيضاً', () => {
  const crlf = broken.replace(/\n/g, '\r\n');
  const sa = JSON.parse(repairPrivateKeyNewlines(crlf));
  assert.equal(sa.private_key, privateKey);
});

test('شرطة مائلة متبوعة بسطر حقيقي داخل private_key لا تُفلت من الإصلاح', () => {
  // نص يحتوي "\" ثم سطراً حقيقياً؛ يجب ألا يتوقف التعبير النمطي عند الشرطة
  const raw = '{\n  "private_key": "ab\\\ncd",\n  "client_email": "x"\n}';
  const fixed = repairPrivateKeyNewlines(raw);
  // الشرطة المائلة الأصلية تبقى حرفاً، والسطر الحقيقي يصبح \n كحرفين
  assert.equal(JSON.parse(fixed).private_key, 'ab\\ncd');
});

test('نص بلا private_key يُعاد كما هو', () => {
  const raw = '{\n  "client_email": "x"\n}';
  assert.equal(repairPrivateKeyNewlines(raw), raw);
});

test('JSON تالف لأسباب أخرى يبقى مرفوضاً ولا يُخمَّن إصلاحه', () => {
  const trunc = broken.slice(0, -5);
  assert.throws(() => JSON.parse(repairPrivateKeyNewlines(trunc)), SyntaxError);
});

test('القيم غير النصية والفارغة تُعاد دون خطأ', () => {
  assert.equal(repairPrivateKeyNewlines(undefined), undefined);
  assert.equal(repairPrivateKeyNewlines(''), '');
});

test('الكود المنشور لا يحتوي مسار التشخيص ولا تسجيل محتوى السر', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/index.js', import.meta.url)), 'utf8');
  assert.equal(src.includes('/api/diag'), false);
  assert.equal(src.includes('secret_diag'), false);
  assert.equal(src.includes('locateParseError'), false);
  assert.equal(src.includes('secretDiag'), false);
  // لا يوجد أي console.log يمرر متغير السر أو الخام
  for (const line of src.split('\n').filter(l => l.includes('console.log'))) {
    assert.equal(/FIREBASE_SA|private_key|raw\b/.test(line), false, line);
  }
});
