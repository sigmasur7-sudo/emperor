// إشعارات المهندس: تشتغل من GitHub Actions كل 15 دقيقة، وترسل للأجهزة المسجلة بمجموعة fcmTokens.
// أول تشغيل يسجل الحالة الحالية بدون إرسال، حتى ما ينرسل كل شي قديم دفعة وحدة.
import admin from 'firebase-admin';
import { dataOf } from './notify-payload.mjs';

const TOTAL = 62;                 // عدد بنود الفحص لكل شقة (نفس ITEMS بـapp.js)
const MAX_PER_RUN = 10;           // حد الإرسال بكل تشغيل حتى ما يصير سبام
const DAY = 86400000;

const sa = JSON.parse(process.env.FIREBASE_SA || '{}');
if (!sa.project_id) { console.error('FIREBASE_SA غير مضبوط'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const messaging = admin.messaging();
const now = Date.now();

const [aptsS, snagsS, subsS, tokS, stateS] = await Promise.all([
  db.collection('apts').get(),
  db.collection('snags').get(),
  db.collection('subs').get(),
  db.collection('fcmTokens').get(),
  db.collection('notifyState').doc('main').get(),
]);
const apts = Object.fromEntries(aptsS.docs.map(d => [d.id, d.data()]));
const snags = snagsS.docs.map(d => ({ id: d.id, ...d.data() }));
const subs = subsS.docs.map(d => ({ id: d.id, ...d.data() }));
const tokens = tokS.docs.map(d => d.id);
const firstRun = !stateS.exists;
const prevSent = new Set(firstRun ? [] : (stateS.data().sent || []));

// ---------- الأحداث الحالية ----------
const openByApt = new Map();
for (const s of snags) if (s.status !== 'closed') openByApt.set(s.apt, (openByApt.get(s.apt) || 0) + 1);

const events = [];
for (const [id, a] of Object.entries(apts)) {
  const done = Object.values(a.res || {}).filter(Boolean).length;
  if (!a.approved && done >= TOTAL && !openByApt.get(id)) {
    events.push({ key: 'ready:' + id, title: 'شقة جاهزة للاعتماد', body: `الشقة ${id} فحصها كامل وكل الملاحظات مغلقة`, ref: { type: 'apt', apt: id } });
  }
}
for (const s of snags) {
  if (s.status === 'open') {
    const txt = s.text ? ' — ' + String(s.text).slice(0, 80) : '';
    events.push({ key: 'snag:' + s.id, title: 'ملاحظة جديدة', body: `الشقة ${s.apt}${txt}`, ref: { type: 'snag', apt: s.apt, it: s.it, sn: s.id } });
  }
  if (s.pri && s.status !== 'closed' && s.due) {
    const due = typeof s.due === 'number' ? s.due : Date.parse(s.due);
    if (due && due < now) events.push({ key: `pri:${s.id}:late`, title: 'ملاحظة أولوية متأخرة', body: `الشقة ${s.apt}`, ref: { type: 'snag', apt: s.apt, it: s.it, sn: s.id } });
    else if (due && due - now < DAY) events.push({ key: `pri:${s.id}:soon`, title: 'ملاحظة أولوية قريبة الموعد', body: `الشقة ${s.apt}`, ref: { type: 'snag', apt: s.apt, it: s.it, sn: s.id } });
  }
}
for (const s of subs) {
  if (!s.rv) events.push({ key: 'sub:' + s.id, title: 'إرسال من الفورمن ينتظر المراجعة', body: `الشقة ${s.apt}`, ref: { type: 'sub', apt: s.apt, it: '', sn: '' } });
}

const currentKeys = new Set(events.map(e => e.key));
const stateRef = db.collection('notifyState').doc('main');

if (firstRun) {
  await stateRef.set({ sent: [...currentKeys], seededAt: now });
  console.log(`أول تشغيل: سُجلت ${currentKeys.size} حالة بدون إرسال`);
  process.exit(0);
}

// ---------- الإرسال ----------
async function sendAll(list, e) {
  const dead = [];
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500);
    const r = await messaging.sendEachForMulticast({
      tokens: chunk,
      notification: { title: e.title, body: e.body },
      // البيانات تكفي لفتح الشاشة الصحيحة. ما نضيف رابط هنا حتى لا يفتح المتصفح نافذة ثانية
      data: dataOf(e.ref),
      android: { priority: 'high' },
      webpush: { headers: { Urgency: 'high' } },
    });
    r.responses.forEach((x, j) => {
      const code = x.error && x.error.code;
      if (!x.success && (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token')) dead.push(chunk[j]);
    });
  }
  for (const t of dead) await db.collection('fcmTokens').doc(t).delete().catch(() => {});
  return dead.length;
}

const fresh = events.filter(e => !prevSent.has(e.key));
const sentNow = [];
if (tokens.length) {
  for (const e of fresh.slice(0, MAX_PER_RUN)) {
    await sendAll(tokens, e);
    sentNow.push(e.key);
  }
} else if (fresh.length) {
  console.log('ما في أجهزة مسجلة، الإشعارات تنتظر');
}

const sent = new Set([...prevSent].filter(k => currentKeys.has(k)));
for (const k of sentNow) sent.add(k);
await stateRef.set({ sent: [...sent], updatedAt: now });
console.log(`أُرسل ${sentNow.length} من ${fresh.length} حالة جديدة إلى ${tokens.length} جهاز`);
