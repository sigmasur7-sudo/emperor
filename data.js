// طبقة البيانات: Firebase Authentication + Cloud Firestore (مع تخزين محلي للعمل بدون إنترنت)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail, sendEmailVerification } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { profileToCreate, singleFlight } from './auth-gate.mjs';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, addDoc, getDoc, query, where, increment, runTransaction } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, ENGINEER_EMAILS, VAPID_KEY, WORKER_URL } from './config.js';

export const configured = !!(firebaseConfig.apiKey && firebaseConfig.projectId && ENGINEER_EMAILS.length);
let app, auth, db;
if (configured) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  try {
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (e) {
    db = initializeFirestore(app, {});
  }
}

export const engEmails = ENGINEER_EMAILS.map(e => String(e || '').trim().toLowerCase()).filter(Boolean);
export const isEngEmail = (email) => !!email && engEmails.includes(String(email).trim().toLowerCase());

export function watchAuth(cb) { return onAuthStateChanged(auth, cb); }
export const login = (email, pw) => signInWithEmailAndPassword(auth, email.trim(), pw);
export const currentUser = () => (auth ? auth.currentUser : null);

// حالة آخر محاولة إرسال لرسالة التحقق: idle | sending | sent | failed (ومعها رمز الخطأ عند الفشل)
let verifySend = { state: 'idle', code: null };
export const verifySendState = () => verifySend;
async function sendVerifyEmail(user) {
  if (!user) { verifySend = { state: 'failed', code: 'no-user' }; return verifySend; }
  verifySend = { state: 'sending', code: null };
  try {
    await sendEmailVerification(user);
    verifySend = { state: 'sent', code: null };
  } catch (e) {
    verifySend = { state: 'failed', code: (e && e.code) || 'unknown' };
  }
  return verifySend;
}

// التسجيل: ينشئ الحساب ويرسل رسالة التحقق فقط. ما نكتب ملف المستخدم إلا بعد التحقق (ensureProfile).
// الاسم يُحفظ محلياً بالإيميل حتى يُستخدم بعد التحقق، لأن الصفحة قد تتحدث بين الخطوتين.
export const register = async (name, email, pw) => {
  const em = email.trim().toLowerCase();
  try { localStorage.setItem('emp_pname_' + em, name.trim()); } catch (e) { /* بدون تخزين */ }
  verifySend = { state: 'sending', code: null };
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), pw);
  await sendVerifyEmail(cred.user);
  return cred;
};
export const logout = () => signOut(auth);
export const resetPw = (email) => sendPasswordResetEmail(auth, email.trim());
export const resendVerification = () => sendVerifyEmail(auth.currentUser);

// نجدد حالة التوثيق من السيرفر ونحدّث الـ ID Token، لأن قواعد Firestore تقرأ email_verified من التوكن.
// يرجّع true إذا صار الحساب موثّقاً.
export async function syncVerification() {
  const u = auth && auth.currentUser;
  if (!u) return false;
  await u.reload();
  if (u.emailVerified) await u.getIdToken(true);
  return u.emailVerified === true;
}

// إذا الحساب موثّق لكن التوكن المخزّن يقول غير ذلك (توكن قديم)، نجدّده قبل أي قراءة مرتبطة بالدعوات أو الصلاحيات
export async function ensureVerifiedClaim(user) {
  if (!user || user.emailVerified !== true) return;
  const r = await user.getIdTokenResult();
  if (r.claims.email_verified !== true) await user.getIdToken(true);
}

// ملف المستخدم: ما يُنشأ إلا إذا الحساب موثّق، والحساب القديم الموجود يُرجَع كما هو.
// الاستدعاءات المتزامنة لنفس الحساب تأخذ نفس العملية (لا تكتب الملف مرتين).
const profileFlight = singleFlight();
export function ensureProfile(user) {
  return profileFlight(user.uid, () => ensureProfileOnce(user));
}
// إذا فشلت أي قراءة نرمي الخطأ ولا نكتب شيئاً، لأن كتابة ملف جديد بدل الموجود تغيّر الدور بالخطأ.
async function ensureProfileOnce(user) {
  const ref = doc(db, 'users', user.uid);
  const s = await getDoc(ref);
  if (s.exists()) return s.data();
  if (user.emailVerified !== true) return null;
  const email = (user.email || '').toLowerCase();
  // دعوة الزائر بالإيميل: إذا المهندس دعا هذا الإيميل وكانت الدعوة فعّالة، يصير زائر تلقائياً
  let inv = null;
  if (email) { const is = await getDoc(doc(db, 'invites', email)); if (is.exists()) inv = is.data(); }
  let pendingName = '';
  try { pendingName = localStorage.getItem('emp_pname_' + email) || ''; } catch (e) { /* بدون تخزين */ }
  const p = profileToCreate({ uid: user.uid, email, emailVerified: true, invite: inv, pendingName, now: Date.now() });
  await setDoc(ref, p);
  return p;
}
export function watchProfile(uid, cb) { return onSnapshot(doc(db, 'users', uid), (s) => cb(s.exists() ? s.data() : null), () => cb(null)); }

function toMap(snap) { const o = {}; snap.forEach((d) => { o[d.id] = d.data(); }); return o; }
export function watchCol(name, cb, err, filter) {
  const ref = filter ? query(collection(db, name), where(filter[0], filter[1], filter[2])) : collection(db, name);
  return onSnapshot(ref, { includeMetadataChanges: true }, (snap) => cb(toMap(snap), snap.metadata.fromCache), err);
}

export const setApt = (id, data) => setDoc(doc(db, 'apts', id), data);
export const setSnag = (id, data) => setDoc(doc(db, 'snags', id), data);
export const addSub = (id, data) => setDoc(doc(db, 'subs', id), data);
export const reviewSub = (id, rv) => updateDoc(doc(db, 'subs', id), { rv });
// رموز الأجهزة للإشعارات (المهندس بس)
export const saveToken = (token, data) => setDoc(doc(db, 'fcmTokens', token), data);
// حزمة الإشعارات تُحمَّل عند الحاجة فقط (المهندس)، حتى لا تبطئ فتح التطبيق للبقية
const loadMsg = () => import('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js');
export async function webPushToken(reg) {
  const m = await loadMsg();
  if (!(await m.isSupported())) return null;
  return m.getToken(m.getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
}
export async function onWebPush(cb) { const m = await loadMsg(); if (await m.isSupported()) m.onMessage(m.getMessaging(app), cb); }
export const setRole = (uid, role) => updateDoc(doc(db, 'users', uid), { role });
export const updateUser = (uid, data) => updateDoc(doc(db, 'users', uid), data);
// قائمة بنود الشقة (الأقسام والفقرات): وثيقة واحدة يكتبها المهندس فقط
export const watchChecklist = (cb, err) => onSnapshot(doc(db, 'checklist', 'main'), (s) => cb(s.exists() ? s.data() : null), err);
export const setChecklist = (data) => setDoc(doc(db, 'checklist', 'main'), data);
// حفظ القالب بإصدار: لا يُكتب إلا إذا كان الإصدار الحالي في السيرفر هو نفسه اللي بدأ منه المهندس
// إذا تغيّر أثناء التعديل، يرفض الحفظ ويرجّع خطأ 'template-conflict'
export const saveTemplate = (expectedVer, data) => runTransaction(db, async (tx) => {
  const ref = doc(db, 'checklist', 'main');
  const snap = await tx.get(ref);
  const cur = snap.exists() ? Number(snap.data().version || 0) : 0;
  if (cur !== Number(expectedVer || 0)) { const e = new Error('template-conflict'); e.code = 'template-conflict'; throw e; }
  tx.set(ref, { ...data, version: cur + 1 });
  return cur + 1;
});
// صلاحيات المستخدم: البنايات والصلاحيات والحالة والفترة
export const setScope = (uid, data) => updateDoc(doc(db, 'users', uid), data);

// الفيديو يبقى في Firestore كما هو (لا تغيير في طريقة تخزينه)
export async function addPhoto(dataUrl, uid, building) {
  const r = await addDoc(collection(db, 'photos'), { data: dataUrl, by: uid, building: building || '', at: Date.now() });
  return r.id;
}

// ===== صور R2 عبر Worker =====
// التوكن الحالي لمستخدم Firebase (يُجدَّد تلقائياً من Firebase)
async function idToken() {
  const u = auth && auth.currentUser;
  if (!u) throw new Error('no-auth');
  return u.getIdToken();
}
// يرفع الأصل (orig) والنسخة المعروضة (display) مرة واحدة. requestId يضمن أن إعادة المحاولة لا تكرر الصورة.
// الأخطاء: forbidden = ما عنده صلاحية هذا المبنى أو الرفع، والباقي يُعاد محاولته.
export async function uploadPhotoR2(origBlob, dispBlob, meta) {
  const fd = new FormData();
  fd.append('meta', JSON.stringify(meta));
  fd.append('orig', origBlob, 'orig');
  fd.append('display', dispBlob, 'display');
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(WORKER_URL + '/api/photos', { method: 'POST', headers: { Authorization: 'Bearer ' + await idToken() }, body: fd });
      if (r.status === 201 || r.status === 200) return r.json();
      // اسم المرحلة من Worker (إن وُجد) ورمز الحالة، للتشخيص فقط
      const body = await r.json().catch(() => ({}));
      const info = { stage: typeof body.stage === 'string' ? body.stage : '', status: r.status };
      if (r.status === 403) throw Object.assign(new Error('forbidden'), { final: true, ...info });
      if (r.status >= 400 && r.status < 500) throw Object.assign(new Error('upload-' + r.status), { final: true, ...info });
      lastErr = Object.assign(new Error('upload-' + r.status), info);
    } catch (e) {
      if (e.final || e.message === 'no-auth') throw e;
      // خطأ شبكة أو اتصال (لا توجد استجابة من الخادم)
      lastErr = Object.assign(new Error('network'), { stage: 'network', status: 0 });
    }
    await new Promise(res => setTimeout(res, 800 * (i + 1)));
  }
  throw lastErr;
}
// يجلب صورة R2 بالتوكن ويعيدها كرابط blob محلي (الرابط العام غير متاح)
export async function getPhotoR2(id, variant = 'display') {
  const r = await fetch(`${WORKER_URL}/api/photos/${encodeURIComponent(id)}?v=${variant}`, { headers: { Authorization: 'Bearer ' + await idToken() } });
  if (!r.ok) throw new Error('photo-' + r.status);
  return URL.createObjectURL(await r.blob());
}
// الصور القديمة (Base64 داخل Firestore) تُعاد كما هي دون تغيير.
// الصور الجديدة (kind = r2) تُجلب من Worker.
export async function getPhoto(id) {
  const s = await getDoc(doc(db, 'photos', id));
  if (!s.exists()) return null;
  const d = s.data();
  if (d.kind === 'r2') return getPhotoR2(id, 'display');
  return d.data;
}
export const addAudit = entry => addDoc(collection(db, 'audit'), entry);
// حذف ملاحظة: المهندس بس (القواعد تمنع غيره)
export const deleteSnag = id => deleteDoc(doc(db, 'snags', id));
// حذف صورة عبر Worker (المهندس فقط). النتيجة: deleted | gone (غير موجودة) | in_use (مستخدمة في مكان آخر، لم تُحذف)
export async function deletePhoto(id) {
  const r = await fetch(`${WORKER_URL}/api/photos/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + await idToken() } });
  if (r.status === 200) return 'deleted';
  if (r.status === 404) return 'gone';
  if (r.status === 409) return 'in_use';
  throw new Error('delete ' + r.status);
}

// ===== الزوار (Viewer) =====
// دعوات الزوار: المفتاح الإيميل بأحرف صغيرة
export function watchInvites(cb, err) { return onSnapshot(collection(db, 'invites'), (snap) => cb(toMap(snap)), err); }
export function setInvite(email, data) { const e = email.toLowerCase(); return setDoc(doc(db, 'invites', e), { ...data, email: e, role: 'viewer' }, { merge: true }); }
export function deleteInvite(email) { return deleteDoc(doc(db, 'invites', email.toLowerCase())); }

// سجل المشاهدة: id = uid + '|' + apt + '|' + item (تكرار المشاهدة يحدّث نفس الوثيقة)
export function viewId(uid, apt, it) { return uid + '|' + apt + '|' + it; }
export function watchViews(cb, err) { return onSnapshot(collection(db, 'views'), (snap) => cb(toMap(snap)), err); }
export function watchMyViews(uid, cb, err) { return onSnapshot(query(collection(db, 'views'), where('uid', '==', uid)), (snap) => cb(toMap(snap)), err); }
// أول مشاهدة تنشئ الوثيقة، والمشاهدات التالية ترفع العداد وتحدّث آخر وقت فقط
export async function recordView(v) {
  const ref = doc(db, 'views', viewId(v.uid, v.apt, v.it));
  try {
    await updateDoc(ref, { count: increment(1), last: v.last });
  } catch (e) {
    await setDoc(ref, { ...v, count: 1 });
  }
}
