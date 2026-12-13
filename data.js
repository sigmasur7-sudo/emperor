// طبقة البيانات: Firebase Authentication + Cloud Firestore (مع تخزين محلي للعمل بدون إنترنت)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, addDoc, getDoc, query, where, increment, runTransaction } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, ENGINEER_EMAILS, VAPID_KEY } from './config.js';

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
export const register = async (name, email, pw) => {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), pw);
  const em = email.trim().toLowerCase();
  // إذا المهندس دعا هذا الإيميل كزائر، الحساب يصير زائر مباشرة
  let inv = null;
  try { const is = await getDoc(doc(db, 'invites', em)); if (is.exists() && is.data().active !== false && is.data().role === 'viewer') inv = is.data(); } catch (e) { /* بدون إنترنت */ }
  const base = { id: cred.user.uid, name: name.trim(), email: em, at: Date.now() };
  await setDoc(doc(db, 'users', cred.user.uid), inv ? { ...base, name: name.trim() || inv.name || em.split('@')[0], role: 'viewer', invited: true } : { ...base, role: 'pending' });
  return cred;
};
export const logout = () => signOut(auth);
export const resetPw = (email) => sendPasswordResetEmail(auth, email.trim());

export async function ensureProfile(user) {
  const ref = doc(db, 'users', user.uid);
  const s = await getDoc(ref).catch(() => null);
  if (s && s.exists()) return s.data();
  const email = (user.email || '').toLowerCase();
  // دعوة الزائر بالإيميل: إذا المهندس دعا هذا الإيميل وكانت الدعوة فعّالة، يصير زائر تلقائياً
  let inv = null;
  if (email) { try { const is = await getDoc(doc(db, 'invites', email)); if (is.exists() && is.data().active !== false && is.data().role === 'viewer') inv = is.data(); } catch (e) { /* بدون إنترنت */ } }
  const p = inv
    ? { id: user.uid, name: inv.name || email.split('@')[0], email, role: 'viewer', at: Date.now(), invited: true }
    : { id: user.uid, name: email.split('@')[0], email, role: 'pending', at: Date.now() };
  try { await setDoc(ref, p); } catch (e) { /* ممكن ما في إنترنت */ }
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

// الصور تنحفظ مضغوطة داخل Firestore (ما تحتاج خطة Blaze)
export async function addPhoto(dataUrl, uid, building) {
  const r = await addDoc(collection(db, 'photos'), { data: dataUrl, by: uid, building: building || '', at: Date.now() });
  return r.id;
}
export async function getPhoto(id) {
  const s = await getDoc(doc(db, 'photos', id));
  return s.exists() ? s.data().data : null;
}
export const addAudit = entry => addDoc(collection(db, 'audit'), entry);
// حذف ملاحظة: المهندس بس (القواعد تمنع غيره)
export const deleteSnag = id => deleteDoc(doc(db, 'snags', id));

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
