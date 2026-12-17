// بوابة الوصول: قرار الدور وإنشاء الملف الشخصي، بدون أي استيراد من Firebase حتى نقدر نختبرها محلياً.
// القاعدة: لا يُمنح أي دور (خصوصاً المهندس) قبل تأكيد الإيميل، إلا الحسابات القديمة للفورمن والزائر
// لأن قواعد Firestore لا تشترط التوثيق لهم، فلا نكسر وصولهم الحالي.

// يرجّع الحالة: verify | eng | fore | viewer | blocked | pending
export function accessFor({ emailVerified, isEng, profile }) {
  const eng = isEng === true;
  if (emailVerified !== true) {
    const legacy = !eng && !!profile && (profile.role === 'fore' || profile.role === 'viewer');
    if (!legacy) return { state: 'verify' };
  }
  if (eng) return { state: 'eng' };
  const r = profile ? profile.role : null;
  if (r === 'fore') return { state: 'fore' };
  if (r === 'viewer') {
    const off = profile.active === false || profile.removed === true;
    return { state: off ? 'blocked' : 'viewer' };
  }
  if (r === 'blocked') return { state: 'blocked' };
  return { state: 'pending' };
}

// يرجّع الملف الذي يُكتب لأول مرة، أو null إذا الحساب غير موثّق (ما نكتب شي قبل التحقق).
export function profileToCreate({ uid, email, emailVerified, invite, pendingName, now }) {
  if (emailVerified !== true) return null;
  const em = String(email || '').toLowerCase();
  const fallback = em.split('@')[0] || '';
  const name = String(pendingName || '').trim() || fallback;
  if (invite && invite.active !== false && invite.role === 'viewer') {
    return { id: uid, name: String(invite.name || '').trim() || name, email: em, role: 'viewer', at: now, invited: true };
  }
  return { id: uid, name, email: em, role: 'pending', at: now };
}

// نص شاشة التحقق حسب نتيجة آخر إرسال. "idle" تعني أن الصفحة أُعيد تحميلها ولا نعرف هل أُرسلت رسالة قبل ذلك.
export function verifySendMessage(send, email) {
  const who = email || '';
  const st = send && send.state;
  if (st === 'sending') return 'جاري إرسال رسالة التحقق إلى ' + who;
  if (st === 'sent') return 'أرسلنا رسالة تحقق إلى ' + who + '. افتح الرابط في الرسالة ثم اضغط "تحققت من بريدي".';
  if (st === 'failed') return sendFailureMessage(send.code);
  return 'افتح رابط التحقق الذي وصلك على ' + who + '. إذا ما وصلتك رسالة، اضغط "أعد إرسال الرسالة".';
}

// رسالة فشل الإرسال. لا نخمّن السبب، ونعرض رمز Firebase كما هو عند الحالات غير المعروفة.
export function sendFailureMessage(code) {
  if (code === 'auth/too-many-requests') return 'طلبت رسائل تحقق كثيرة في وقت قصير. انتظر شوي ثم اضغط "أعد إرسال الرسالة".';
  if (code === 'auth/network-request-failed') return 'ما قدرنا نرسل الرسالة بسبب الاتصال بالإنترنت. تأكد من الاتصال ثم اضغط "أعد إرسال الرسالة".';
  if (code === 'no-user') return 'ما في حساب مفتوح. سجّل الدخول مرة ثانية.';
  return 'ما انرسلت رسالة التحقق. اضغط "أعد إرسال الرسالة". (رمز الخطأ: ' + (code || 'غير معروف') + ')';
}

// رسالة فشل فحص الحالة (قبل معرفة هل الحساب موثّق أم لا)
export function checkFailureMessage(code) {
  if (code === 'auth/network-request-failed') return 'ما قدرنا نفحص حالة التحقق بسبب الاتصال بالإنترنت. تأكد من الاتصال ثم حاول مرة ثانية.';
  if (code === 'auth/user-token-expired') return 'انتهت جلسة الدخول. سجّل الدخول مرة ثانية.';
  return 'تعذّر فحص حالة التحقق. حاول مرة ثانية. (رمز الخطأ: ' + (code || 'غير معروف') + ')';
}

// الحالة الطبيعية بعد الفحص: البريد لم يُوثَّق بعد، والتطبيق لا يعرف هل الرابط منتهٍ أو مستخدم
export const verifyPendingMessage = 'البريد ما زال غير موثّق. افتح الرابط في رسالة التحقق ثم اضغط "تحققت من بريدي". إذا لم يعمل الرابط، اضغط "أعد إرسال الرسالة" للحصول على رابط جديد.';

// يعيد دالة: كل استدعاء يسجّل رقماً جديداً، والدالة المرجعة ترجع true فقط للاستدعاء الأحدث.
// يمنع تطبيق نتيجة تحميل قديم فوق نتيجة أحدث (مثلاً لما يضغط المستخدم تحقق ويفتح التطبيق بنفس الوقت).
export function latestGuard() {
  let n = 0;
  return () => { const id = ++n; return () => id === n; };
}

// يمنع تكرار نفس العملية أثناء تنفيذها: الاستدعاءات المتزامنة بنفس المفتاح تأخذ نفس الوعد
export function singleFlight() {
  const inflight = new Map();
  return (key, fn) => {
    if (inflight.has(key)) return inflight.get(key);
    const p = Promise.resolve().then(fn).finally(() => { inflight.delete(key); });
    inflight.set(key, p);
    return p;
  };
}

// حالة آخر إرسال لرسالة التحقق، مرتبطة بـ uid الحساب الذي أُرسلت له.
// إذا الحالة تخص حساباً آخر (مثلاً بعد تسجيل فاشل ثم دخول بحساب ثانٍ) ترجع "idle"، فلا تظهر رسالة إرسال وهمية.
export function sendTracker() {
  let s = { state: 'idle', code: null, uid: null };
  return {
    get(uid) {
      if (!uid || s.uid !== uid) return { state: 'idle', code: null };
      return { state: s.state, code: s.code };
    },
    start(uid) { s = { state: 'sending', code: null, uid: uid || null }; },
    sent() { s = { ...s, state: 'sent', code: null }; },
    failed(code) { s = { ...s, state: 'failed', code: code || 'unknown' }; },
    reset() { s = { state: 'idle', code: null, uid: null }; },
  };
}

// قرار كتابة الملف الشخصي: الملف الموجود يبقى كما هو دائماً، وغير الموثّق لا يُنشأ له ملف
export function profileDecision({ exists, emailVerified }) {
  if (exists) return 'existing';
  if (emailVerified !== true) return 'wait';
  return 'create';
}

// منطق إنشاء الملف داخل معاملة (transaction). القراءة داخل المعاملة هي المرجع، فلا تُكتب فوق ملف
// موجود، حتى لو كان الجهاز قد رأى الملف غائباً قبل لحظات (مثلاً لو فعّل المهندس الحساب من جهاز آخر).
export async function ensureInTransaction({ read, readInvite, write, uid, email, emailVerified, pendingName, now }) {
  const cur = await read();
  const d = profileDecision({ exists: cur.exists, emailVerified });
  if (d === 'existing') return { action: 'existing', profile: cur.data };
  if (d === 'wait') return { action: 'wait', profile: null };
  const inv = await readInvite();
  const p = profileToCreate({ uid, email, emailVerified: true, invite: inv, pendingName, now });
  write(p);
  return { action: 'created', profile: p };
}

// سياسة خطأ الاستماع للملف الشخصي: إذا لم يُعرف الدور بعد نعرض شاشة إعادة المحاولة،
// وإذا كان الدور معروفاً نُبقيه كما هو (لا نحوّل الحساب إلى pending بسبب خطأ شبكة).
export function profileErrorAction(role) {
  if (role === null || role === undefined || role === 'loadError') return 'loadError';
  return 'keep';
}

// مستمع الملف الشخصي. "subscribe" تُحقن (onSnapshot في التطبيق، ودالة وهمية في الاختبار).
// - لقطة غياب من الكاش فقط: تُتجاهل (قد يكون الاتصال مقطوعاً)
// - خطأ الاستماع: يُبلَّغ إلى onError فقط، ولا يُعامل كأن الملف غير موجود
export function profileListener({ subscribe, ref, cb, onError }) {
  return subscribe(ref, (s) => {
    if (!s.exists() && s.metadata.fromCache) return;
    cb(s.exists() ? s.data() : null);
  }, (err) => {
    if (onError) onError(err);
  });
}
