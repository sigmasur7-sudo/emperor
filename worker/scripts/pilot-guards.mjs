// حراسات السكربتات الاختبارية. وحدة نقية: لا شبكة فيها، ولا تقرأ البيئة، ولا تكتب ملفات.
// كل دالة تعيد { ok, reason } ولا تعرض أي توكن أو قيمة سر في السبب.

// عناوين الإنتاج المعروفة: لا يُسمح بها أبداً، حتى لو أُضيفت إلى قائمة السماح بالخطأ.
export const PRODUCTION_HOSTS = Object.freeze(['emperor-files.albaqir35.workers.dev']);
export const PRODUCTION_PROJECT_ID = 'emperor-72de6';

// قائمة السماح للعناوين التجريبية المعتمدة. فارغة عمداً: لا يُسمح بأي اتصال حتى يُضاف عنوان تجريبي معتمد.
export const ALLOWED_TEST_URLS = Object.freeze([]);

// نمط اسم Worker تجريبي فقط، مثل emperor-files-test أو emperor-files-test-2
const TEST_HOST_RE = /^emperor-files-test(-[a-z0-9]{1,20})?\.[a-z0-9-]+\.workers\.dev$/;
// نمط مشروع Firebase تجريبي فقط
const TEST_PROJECT_RE = /^emperor-[a-z0-9-]*-test(-[a-z0-9]{1,20})?$/;

export function validateTestUrl(rawUrl, allowlist = ALLOWED_TEST_URLS) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return { ok: false, reason: 'WORKER_URL غير محدد' };
  let u;
  try { u = new URL(rawUrl); } catch { return { ok: false, reason: 'WORKER_URL ليس عنواناً صالحاً' }; }
  if (PRODUCTION_HOSTS.includes(u.hostname)) {
    return { ok: false, reason: 'هذا عنوان الإنتاج، والسكربت مخصص للبيئة التجريبية فقط' };
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'يجب أن يكون العنوان https' };
  if (u.username || u.password) return { ok: false, reason: 'العنوان يحتوي بيانات دخول' };
  if (u.pathname !== '/' || u.search || u.hash) return { ok: false, reason: 'يجب أن يكون العنوان جذر الموقع فقط بلا مسار' };
  if (!TEST_HOST_RE.test(u.hostname)) return { ok: false, reason: 'اسم المضيف ليس اسم Worker تجريبياً معتمداً' };
  if (!Array.isArray(allowlist) || allowlist.length === 0) {
    return { ok: false, reason: 'لم يُعتمد أي عنوان تجريبي بعد في قائمة السماح' };
  }
  if (!allowlist.includes(u.origin)) return { ok: false, reason: 'العنوان غير موجود في قائمة السماح المعتمدة' };
  return { ok: true, reason: '' };
}

export function validateTestProject(projectId) {
  if (typeof projectId !== 'string' || projectId.length === 0) return { ok: false, reason: 'TEST_PROJECT_ID غير محدد' };
  if (projectId === PRODUCTION_PROJECT_ID) return { ok: false, reason: 'هذا مشروع الإنتاج، ممنوع استخدامه في السكربت' };
  if (!TEST_PROJECT_RE.test(projectId)) return { ok: false, reason: 'اسم المشروع لا يطابق نمط المشروعات التجريبية' };
  return { ok: true, reason: '' };
}

// فك الجزء الأوسط من JWT محلياً دون أي اتصال. لا يُعاد التوكن نفسه.
export function decodeJwtPayload(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))) return null;
  const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  try {
    return JSON.parse(Buffer.from(b64 + '='.repeat((4 - (b64.length % 4)) % 4), 'base64').toString('utf8'));
  } catch { return null; }
}

// التوكن يجب أن يخص مشروع Firebase التجريبي المحدد. وإن طُلب توكن منتهٍ، يجب أن يكون انتهاؤه في الماضي فعلاً.
export function validateTokenForProject(token, projectId, { expired = false, nowSeconds = Math.floor(Date.now() / 1000) } = {}) {
  const p = decodeJwtPayload(token);
  if (!p) return { ok: false, reason: 'التوكن ليس بصيغة JWT صالحة' };
  if (p.aud !== projectId || p.iss !== `https://securetoken.google.com/${projectId}`) {
    return { ok: false, reason: 'التوكن لا يخص مشروع الاختبار المحدد' };
  }
  if (expired) {
    if (typeof p.exp !== 'number' || p.exp >= nowSeconds) return { ok: false, reason: 'التوكن المنتهي ليس منتهياً فعلاً' };
  } else if (typeof p.exp !== 'number' || p.exp <= nowSeconds) {
    return { ok: false, reason: 'التوكن منتهٍ، ويجب أن يكون صالحاً لهذا الاختبار' };
  }
  return { ok: true, reason: '' };
}
