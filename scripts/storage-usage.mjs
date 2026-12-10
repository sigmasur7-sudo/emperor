// قراءة فقط: يعد الصور في مجموعة photos ويجمع حجمها، ويطبع النتيجة بسجل التشغيل. ما يكتب ولا يحذف شي.
import admin from 'firebase-admin';

const sa = JSON.parse(process.env.FIREBASE_SA || '{}');
if (!sa.project_id) { console.error('FIREBASE_SA غير مضبوط'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();

const MB = 1024 * 1024;
const snap = await db.collection('photos').select('data').get();
let total = 0, big = 0, count = 0;
for (const d of snap.docs) {
  const len = String((d.data() || {}).data || '').length;
  total += len; count++;
  if (len > 500000) big++;
}
const notes = (await db.collection('snags').select().get()).size;
console.log(`عدد الصور: ${count}`);
console.log(`الحجم الكلي تقريبا: ${(total / MB).toFixed(1)} ميغابايت`);
console.log(`متوسط الصورة: ${count ? Math.round(total / count / 1024) : 0} كيلوبايت`);
console.log(`صور أكبر من 500 كيلوبايت: ${big}`);
console.log(`عدد الملاحظات: ${notes}`);
console.log(`الحد المجاني للتخزين: 1024 ميغابايت`);
console.log(`نسبة المستخدم من الحد المجاني: ${((total / (1024 * MB)) * 100).toFixed(1)}%`);
process.exit(0);
