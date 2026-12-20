import * as D from './data.js';
import { accessFor, verifySendMessage, checkFailureMessage, verifyPendingMessage, latestGuard, profileErrorAction } from './auth-gate.mjs';
import { normalizeSection, groupBuildings, sectionProgress } from './sections.mjs';

/* ---------- المواصفات ---------- */
const B = ['C2', 'C4', 'C6'], FL = 16, AP = 4; // الطوابق من 0 إلى 15، كل طابق 4 شقق
const SECTIONS = [
  { ar: 'غرفة الميكانيك', en: 'Mechanical Room', items: [['سخان ماء', 'Water Heater'], ['قفل ماء رئيسي', 'Main Water Valve'], ['قفل ماء RO', 'RO Water Valve']] },
  { ar: 'الصالة', en: 'Living Room', items: [['فان كويل تبريد', 'Fan Coil Unit'], ['كرل دفع هواء', 'Supply Air Grille'], ['كرل سحب هواء', 'Return Air Grille'], ['ثرموستات تحكم', 'Thermostat']] },
  { ar: 'المطبخ', en: 'Kitchen', items: [['4 أقفال زاوية', 'Angle Valves'], ['خلاط مغسلة المطبخ', 'Kitchen Sink Mixer'], ['خرطوم ساحبة المطبخ', 'Kitchen Hood Flexible Duct'], ['نقطة كهرباء لساحبة المطبخ', 'Kitchen Hood Power Point']] },
  { ar: 'غرفة الغسيل', en: 'Laundry Room', items: [['قفل زاوية لغسالة الملابس', 'Washing Machine Angle Valve'], ['نقطة تصريف جدارية لغسالة الملابس', 'Washing Machine Wall Drain']] },
  { ar: 'غرفة النوم الماستر', en: 'Master Bedroom', items: [['وحدة تبريد سبلت', 'Split AC Unit'], ['قفل سبلت', 'Split AC Valves']] },
  { ar: 'غرفة النوم رقم 1', en: 'Bedroom 1', items: [['وحدة تبريد سبلت', 'Split AC Unit'], ['قفل سبلت', 'Split AC Valves']] },
  { ar: 'غرفة النوم رقم 2', en: 'Bedroom 2', items: [['وحدة تبريد سبلت', 'Split AC Unit'], ['قفل سبلت', 'Split AC Valves']] },
  { ar: 'حمام الضيوف', en: 'Guest Bathroom', items: pairsOf('bath') },
  { ar: 'حمام الماستر', en: 'Master Bathroom', items: pairsOf('master') },
  { ar: 'حمام العائلة', en: 'Family Bathroom', items: pairsOf('master') }
];
function pairsOf(kind) {
  const ar = ['كرسي غربي', 'غطاء كرسي غربي', 'كبسة سيفون', 'شطاف كرسي', 'حامل كلينكس', 'مرآة', 'مغسلة', 'سيليكون المغسلة', 'قفل زاوية للمغسلة', 'صابونة', 'ساحبة هواء'];
  const en = ['WC', 'WC Seat Cover', 'Flush Button', 'Hand Bidet Spray', 'Toilet Paper Holder', 'Mirror', 'Wash Basin', 'Basin Silicone', 'Basin Angle Valve', 'Soap Holder', 'Exhaust Fan'];
  const ar2 = ar.concat(['شور علوي', 'شور يدوي', 'واجهة خلاط', 'مخرج ماء سفلي للخلاط', 'قاطع شور زجاجي']);
  const en2 = en.concat(['Overhead Shower', 'Hand Shower', 'Shower Mixer Trim', 'Lower Water Outlet', 'Shower Glass Partition']);
  const A = kind === 'bath' ? ar : ar2, E = kind === 'bath' ? en : en2;
  return A.map((x, i) => [x, E[i]]);
}
// القائمة الافتراضية: نفس معرّفات البنود القديمة (i0..i61) حتى تبقى بيانات الشقق مرتبطة
const DEFAULT_CK = (() => { let gi = 0; return { sections: SECTIONS.map((s, si) => ({ id: 's' + si, ar: s.ar, en: s.en || '', hidden: false, items: s.items.map(([ar, en]) => ({ id: 'i' + (gi++), ar, en, hidden: false })) })) }; })();
// القائمة الفعلية تُبنى من الإعدادات المحفوظة (Firestore) أو من الافتراضية
let CK = DEFAULT_CK, ITEMS = [], IT = {}, SECS = [], TOTAL = 0;
function applyChecklist(cfg) {
  CK = cfg && Array.isArray(cfg.sections) ? cfg : DEFAULT_CK;
  ITEMS = []; IT = {}; SECS = [];
  for (const s of CK.sections) {
    const secOn = !s.hidden, list = [];
    for (const x of (s.items || [])) {
      const rec = { id: x.id, sec: -1, ar: x.ar, en: x.en || '', hidden: !!x.hidden || !secOn, room: { ar: s.ar, en: s.en || '' } };
      IT[x.id] = rec;
      if (!rec.hidden) list.push(rec);
    }
    if (!secOn) continue;
    const si = SECS.length;
    SECS.push({ id: s.id, ar: s.ar, en: s.en || '', items: list });
    list.forEach(r => { r.sec = si; ITEMS.push(r); });
  }
  TOTAL = ITEMS.length; // عدد البنود الظاهرة فقط (62 في القائمة الافتراضية)
  return CK;
}
applyChecklist(null);

/* ---------- أدوات ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lbl = id => { const m = /^(C\d)-(\d+)-(\d)$/.exec(id || ''); return m ? m[1] + ' · ط' + m[2] + ' · شقة ' + m[3] : String(id || ''); };
const safeId = s => String(s).replace(/[^A-Za-z0-9_\-]/g, '_').slice(0, 150);
const now = () => Date.now();
const fDate = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fTime = t => new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
const fDT = t => fDate(t) + ' · ' + fTime(t);
const sv = (p, d) => `<svg width="${p}" height="${p}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ic = {
  back: sv(20, '<path d="M9 18l6-6-6-6"/>'), chev: sv(18, '<path d="M15 18l-6-6 6-6"/>'),
  yes: sv(18, '<path d="M5 12l5 5L20 7"/>'), no: sv(18, '<path d="M6 6l12 12M18 6L6 18"/>'),
  home: sv(22, '<path d="M3 11l9-8 9 8v10H3z"/>'), bld: sv(22, '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h6"/>'),
  wrench: sv(22, '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>'),
  inbox: sv(22, '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-7z"/>'),
  users: sv(20, '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.3-5 6.5-5s5.7 1.5 6.5 5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 15c2 .6 3.2 2.2 3.5 5"/>'),
  cam: sv(22, '<path d="M4 7h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  list: sv(22, '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'),
  lock: sv(12, '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  menu: sv(20, '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01"/>'),
  bell: sv(20, '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  flag: sv(20, '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>')
};
const S = { role: null, uid: null, email: '', me: null, invites: {}, views: {}, myViews: {}, apts: {}, snags: {}, subs: {}, users: {}, photos: {}, stale: false, unsubs: [],
  v: { n: 'home', b: 'C4', apt: null, open: 0, filter: 'all', st: 'open', sb: 'all', rt: 'new' }, draft: {}, sheet: null, busy: false, authMode: 'login' };
const app = document.getElementById('app'), sheet = document.getElementById('sheet');
const logo = '<img src="icons/mark.png" alt="شعار Emperor Hills" width="30" height="46">';
function ago(t) { if (!t) return ''; const m = Math.floor((now() - t) / 60000); if (m < 1) return 'Just now'; if (m < 60) return m + ' min ago'; const h = Math.floor(m / 60); if (h < 24) return h + ' h ago'; return Math.floor(h / 24) + ' d ago'; }
function toast(msg, onTap) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = msg; if (onTap) { d.style.pointerEvents = 'auto'; d.onclick = () => { d.remove(); onTap(); }; } document.body.appendChild(d); setTimeout(() => d.remove(), onTap ? 6000 : 2800); }
const clone = o => JSON.parse(JSON.stringify(o || {}));
function fail(e) { console.error(e); const c = e && e.code; toast(c === 'permission-denied' ? 'ما عندك صلاحية لهذا العمل' : c === 'resource-exhausted' ? 'وصلتوا حد الاستخدام اليومي المجاني، جرب باچر' : 'ما انحفظ، تأكد من الإنترنت'); }
const AUTHERR = { 'auth/invalid-credential': 'الإيميل أو الرمز غلط', 'auth/wrong-password': 'الرمز غلط', 'auth/user-not-found': 'ماكو حساب بهذا الإيميل', 'auth/email-already-in-use': 'هذا الإيميل عنده حساب، سجّل دخول', 'auth/weak-password': 'الرمز لازم 6 أحرف أو أكثر', 'auth/invalid-email': 'الإيميل مو صحيح', 'auth/network-request-failed': 'ماكو إنترنت', 'auth/too-many-requests': 'محاولات كثيرة، انتظر شوية' };

/* ---------- الحالة المشتقة ---------- */
// الملاحظات القديمة (بنود من المواصفات السابقة) ما تنعرض
const snagsOf = apt => Object.values(S.snags).filter(s => s.apt === apt && IT[s.it] && !IT[s.it].hidden);
function aptInfo(id) {
  const a = S.apts[id] || {}, res = a.res || {}; let done = 0, failN = 0;
  // البند المكتمل = مطابق ومعتمد من المهندس فقط (res === 'ok'). الصور والملاحظات لا تدخل في النسبة
  for (const x of ITEMS) { const v = res[x.id]; if (v === 'ok') done++; if (v === 'fail') failN++; }
  const open = snagsOf(id).filter(s => s.status !== 'closed').length;
  const its = snagsOf(id), openN = its.filter(s => s.status === 'open').length, fixedN = its.filter(s => s.status === 'fixed').length;
  // جاهزة للاعتماد: كل الفقرات مفحوصة وكل الملاحظات مغلقة بعد إعادة الفحص. الاعتماد النهائي يصير فقط بعد التوقيع
  const ready = !a.approved && done === ITEMS.length && open === 0;
  const status = a.approved ? 'done' : ready ? 'ready' : (openN > 0 || (failN > 0 && fixedN === 0)) ? 'snag' : 'pend';
  return { done, failN, open, res, approved: !!a.approved, sig: a.sig || '', status };
}
function bInfo(b) {
  let done = 0, snag = 0, pend = 0, ready = 0, items = 0;
  for (let f = 0; f < FL; f++) for (let a = 1; a <= AP; a++) { const i = aptInfo(b + '-' + f + '-' + a); items += i.done; const s = i.status; if (s === 'done') done++; else if (s === 'ready') ready++; else if (s === 'snag') snag++; else pend++; }
  return { done, snag, pend, ready, items };
}
const allSubs = () => Object.values(S.subs);
const newSubs = () => allSubs().filter(s => !s.rv);
const mySubs = () => allSubs().filter(s => s.by === S.uid);
const nameOf = uid => (S.users[uid] && S.users[uid].name) || (uid === S.uid && S.me && S.me.name) || 'الفورمن';
const pendingUsers = () => Object.values(S.users).filter(u => u.role === 'pending' && !D.isEngEmail(u.email));
const ST = { done: ['مكتملة', 'c-ok'], ready: ['جاهزة للاعتماد', 'c-ready'], snag: ['بانتظار الإصلاح', 'c-wn'], pend: ['بانتظار الفحص', 'c-pend'] };
const ring = (p, size, track, color, txt, txtColor) => {
  const c = 263.9, d = (Math.min(100, p) / 100 * c).toFixed(1);
  return `<div class="ring" style="width:${size}px;height:${size}px"><svg viewBox="0 0 100 100" width="${size}" height="${size}" style="transform:rotate(-90deg)"><circle cx="50" cy="50" r="42" fill="none" stroke="${track}" stroke-width="10"/><circle cx="50" cy="50" r="42" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${d} ${c}"/></svg><span style="font-size:${Math.round(size * 0.2)}px;color:${txtColor}">${txt}</span></div>`;
};

/* ---------- الهيكل والتنقل ---------- */
function header(o) {
  return `<div class="hd"><div class="hrow">${o.back ? `<button class="ib" data-a="go" data-back="1" data-n="${o.back}" aria-label="رجوع">${ic.back}</button>` : `<div class="logo">${logo}</div>`}<div class="ttl"><h1>${o.title}</h1>${o.sub ? `<span>${o.sub}</span>` : ''}</div>${o.right || ''}</div>${o.extra || ''}</div>`;
}
function nav() {
  const n = S.v.n;
  if (S.role === 'fore') {
    const back = mySubs().filter(s => (s.rv || {}).status === 'back').length;
    return `<nav class="nav"><button class="${n === 'fhome' ? 'on' : ''}" data-a="go" data-n="fhome">${ic.list}مهامي</button><button class="${n === 'blds' || n === 'bldg' || n === 'apt' || n === 'sec' ? 'on' : ''}" data-a="go" data-n="blds">${ic.bld}البنايات</button><button class="${n === 'fsubs' ? 'on' : ''}" data-a="go" data-n="fsubs">${back ? `<span class="badge">${back}</span>` : ''}${ic.cam}إرسالاتي</button></nav>`;
  }
  const nn = newSubs().length;
  return `<nav class="nav"><button class="${n === 'home' ? 'on' : ''}" data-a="go" data-n="home">${ic.home}الرئيسية</button><button class="${n === 'blds' || n === 'bldg' || n === 'apt' || n === 'sec' ? 'on' : ''}" data-a="go" data-n="blds">${ic.bld}البنايات</button><button class="${n === 'snags' ? 'on' : ''}" data-a="go" data-n="snags">${ic.wrench}الملاحظات</button><button class="${n === 'review' ? 'on' : ''}" data-a="go" data-n="review">${nn ? `<span class="badge">${nn}</span>` : ''}${ic.inbox}الفورمن</button></nav>`;
}
const staleNote = () => S.stale ? `<div class="note c-wn">تشتغل بدون إنترنت. التغييرات تنحفظ بالموبايل وتنرسل أول ما يرجع الاتصال.</div>` : '';

/* ---------- شاشات المهندس ---------- */
function prioList(sn, max = 99) {
  const SOON = 48 * 3600 * 1000;
  const info = s => { const late = !!s.due && s.due < now(), soon = !late && !!s.due && s.due - now() < SOON; return { late, soon }; };
  const L = sn.filter(s => s.pri && s.status !== 'closed').sort((a, b) => { const x = info(a), y = info(b); return (y.late - x.late) || ((a.due || 0) - (b.due || 0)); });
  L.length = Math.min(L.length, max);
  if (!L.length) return '<div class="pr-empty"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg><b>ماكو ملاحظات أولوية حالياً</b><span>كل شي تحت السيطرة</span></div>';
  const ST = { open: 'بانتظار الإصلاح', fixed: 'تنتظر فحصك' };
  const sv = p => `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const I = {
    wrench: sv('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>'),
    bld: sv('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h6"/>'),
    floor: sv('<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>'),
    door: sv('<path d="M6 3h10a1 1 0 0 1 1 1v16H5V4a1 1 0 0 1 1-1z"/><path d="M14 12v.01"/>'),
    cal: sv('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>'),
    clock: sv('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    alert: sv('<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>')
  };
  return '<div class="pl">' + L.map(s => {
    const { late, soon } = info(s);
    const tone = late ? 'late' : soon ? 'soon' : 'ok';
    const label = late ? 'متأخرة' : soon ? 'قريبة الاستحقاق' : 'مجدولة';
    const [b, f, a] = String(s.apt).split('-');
    return `<button class="pc ${tone}" data-a="pdet" data-id="${esc(s.id)}">
      <span class="pc-row1"><span class="pc-ico">${I.wrench}</span><span class="pc-title">${esc(IT[s.it] ? IT[s.it].ar : '')}</span><span class="pc-badge ${tone}">${late ? I.alert : ''}${label}</span></span>
      <span class="pc-chips"><span class="pc-chip">${I.bld}${esc(b)}</span><span class="pc-chip">${I.floor}F${esc(f)}</span><span class="pc-chip">${I.door}Apt. ${esc(a)}</span></span>
      <span class="pc-foot"><span class="pc-dt">${I.cal}${esc(fDate(s.due || 0))}</span><span class="pc-sep"></span><span class="pc-dt${late ? ' late' : ''}">${I.clock}${esc(fTime(s.due || 0))}</span></span>
    </button>`;
  }).join('') + '</div>';
}
function checkReminders() {
  if (S.role !== 'eng') return;
  let seen = []; try { seen = JSON.parse(localStorage.getItem('emp_rem') || '[]'); } catch (e) {}
  let changed = false;
  for (const s of Object.values(S.snags)) {
    if (!s.pri || s.status === 'closed' || !s.remind || seen.includes(s.id) || s.remind > now()) continue;
    seen.push(s.id); changed = true;
    const body = lbl(s.apt) + ' · ' + (IT[s.it] ? IT[s.it].ar : '');
    toast('تذكير: ملاحظة أولوية · ' + body);
    if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
      navigator.serviceWorker.ready.then(reg => reg.showNotification('EMPEROR · ملاحظة أولوية', { body, icon: 'icons/icon-192.png', tag: s.id })).catch(() => {});
    }
  }
  if (changed) { try { localStorage.setItem('emp_rem', JSON.stringify(seen.slice(-300))); } catch (e) {} }
}
function recentActs(n = 5) {
  const ev = [];
  for (const s of Object.values(S.snags)) if (IT[s.it]) {
    const t = s.status === 'closed' ? 'أُغلقت ملاحظة' : s.status === 'fixed' ? 'تم إصلاح ملاحظة' : 'سُجّلت ملاحظة';
    ev.push({ at: s.closedAt || s.fixedAt || s.at, t, d: lbl(s.apt) + ' · ' + IT[s.it].ar });
  }
  for (const a of Object.values(S.apts)) if (a.approved && a.approvedAt) ev.push({ at: a.approvedAt, t: 'اعتماد استلام نهائي', d: lbl(a.id) });
  return ev.sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, n);
}
function vBlds() {
  const bs = B.map(b => [b, bInfo(b)]);
  return header({ title: 'البنايات', sub: 'اختر بناية لعرض طوابقها وشققها', back: S.role === 'fore' ? 'fhome' : 'home' }) +
  `<div class="wrap">${staleNote()}${unclassNote()}${bs.map(([b, i]) => { const p = Math.round(i.items / (FL * AP * TOTAL) * 100); return `<button class="bcard" data-a="bldg" data-b="${b}"><span class="bcode">${b}</span><span class="grow" style="display:flex;flex-direction:column;gap:6px"><span class="row" style="justify-content:space-between"><b>البناية ${b}</b>${secBadge(b)}<span class="mute">${FL} طابق · ${FL * AP} شقة</span></span><span class="bar"><i style="width:${p}%;background:var(--acc)"></i><i style="width:${i.snag / 64 * 100}%;background:var(--wn)"></i></span><span class="mute" style="font-size:12px">مكتملة ${i.done} من 64 · بانتظار الإصلاح ${i.snag} · بانتظار الفحص ${i.pend}</span></span>${ic.chev}</button>`; }).join('')}</div>`;
}

/* ---------- تصنيف البنايات: Structures أو Finish فقط، والبناية تتبع قسماً واحداً ---------- */
const SEC_INFO = {
  structures: { title: 'Structures', ar: 'الأعمال الإنشائية', sub: 'الهيكل الإنشائي', ico: '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21h16"/><path d="M8 21V4h9"/><path d="M8 8h9"/><path d="M14 4v4"/><path d="M11 8l-3 6h6z"/><path d="M14 12l2 3"/></svg>' },
  finish: { title: 'Finish', ar: 'أعمال التشطيبات', sub: 'التشطيبات النهائية', ico: '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="3" width="13" height="5" rx="2.5"/><path d="M17 5.5h2.5"/><path d="M10.5 8v4"/><path d="M10.5 12v9"/></svg>' }
};
const secOf = code => (S.bsec && S.bsec[code]) || null;
const bsecCodes = sec => B.filter(b => secOf(b) === sec);
const unclassifiedCodes = () => groupBuildings(B, secOf).unclassified;
const secStats = sec => sectionProgress(bsecCodes(sec), bInfo, { floors: FL, apts: AP, checklistTotal: TOTAL });
const secOpenSnags = codes => Object.values(S.snags).filter(s => IT[s.it] && s.status === 'open' && codes.includes(String(s.apt || '').split('-')[0])).length;
const secBadge = b => { const sec = secOf(b); return sec ? `<span class="chip">${SEC_INFO[sec].title}</span>` : '<span class="chip c-wn">غير مصنفة</span>'; };
const unclassNote = () => {
  if (S.bsecErr) return '<div class="note c-wn"><span class="grow"><b>تعذّر تحميل تصنيف البنايات حالياً</b></span></div>';
  const un = unclassifiedCodes();
  return un.length ? `<div class="note c-wn"><span class="grow"><b>بنايات غير مصنفة: ${un.join('، ')}</b><br><small>لا تظهر في Structures ولا Finish حتى يُحدَّد قسمها من صفحة البناية.</small></span></div>` : '';
};
const secControl = b => {
  if (S.role !== 'eng') return '';
  const cur = secOf(b);
  const opt = (v, label) => `<button class="${cur === v ? 'on' : ''}" data-a="sctl" data-b="${b}" data-s="${v === null ? 'null' : v}">${label}</button>`;
  return `<section class="bsec-ctl" aria-label="تصنيف البناية"><div class="h2 sm"><h2>تصنيف البناية</h2><span class="mute">${cur ? SEC_INFO[cur].title : 'غير مصنفة'}</span></div><div class="seg" role="group" aria-label="اختر القسم">${opt('structures', 'Structures')}${opt('finish', 'Finish')}${opt(null, 'إلغاء التصنيف')}</div><p class="mute" style="font-size:12px;margin:8px 2px 0">إلغاء التصنيف لا يحذف أي بيانات للبناية، ويعيدها إلى "غير مصنفة".</p></section>`;
};
function setSec(b, s) {
  if (S.role !== 'eng') return;
  const prev = secOf(b);
  S.bsec = { ...(S.bsec || {}), [b]: s };
  render();
  D.setBuildingSection(b, s).then(() => toast('تم حفظ تصنيف البناية')).catch(e => { S.bsec = { ...S.bsec, [b]: prev }; render(); fail(e); });
}
function homeSections() {
  const card = sec => {
    const st = secStats(sec), m = SEC_INFO[sec], p = st.pct;
    return `<button class="sec-card" data-a="go" data-n="${sec === 'structures' ? 'secS' : 'secF'}" aria-label="${m.title} - ${m.ar}"><span class="sec-ico">${m.ico}</span><b class="sec-title">${m.title}</b><span class="sec-desc">${m.ar}<br><small>(${m.sub})</small></span><span class="sec-foot"><span class="sec-pct">${p === null ? '—' : p + '%'}</span><span class="bar sec-bar"><i style="width:${p || 0}%"></i></span></span></button>`;
  };
  const sum = sec => { const st = secStats(sec), p = st.pct; return `<div class="sec-sum-row"><span>${SEC_INFO[sec].title}</span><span class="bar"><i style="width:${p || 0}%;background:var(--acc)"></i></span><b>${p === null ? '—' : p + '%'}</b></div>`; };
  const empty = !B.some(b => secOf(b));
  return `<div class="sec-grid">${card('structures')}${card('finish')}</div>`
    + (empty && S.bsecReady ? '<div class="note"><span class="grow"><b>لا توجد بنايات مصنفة بعد</b><br><small>افتح البناية من صفحة البنايات وحدّد قسمها.</small></span></div>' : '')
    + `<section class="sec-sum" aria-label="ملخص الأقسام"><div class="h2 sm"><h2>ملخص الأقسام</h2></div>${sum('structures')}${sum('finish')}</section>`;
}
function vSecList(sec) {
  const m = SEC_INFO[sec], codes = bsecCodes(sec), st = secStats(sec), p = st.pct;
  const rows = codes.map(b => {
    const i = bInfo(b), pb = Math.round(i.items / (FL * AP * TOTAL) * 100);
    return `<button class="bcard" data-a="bldg" data-b="${b}"><span class="bcode">${b}</span><span class="grow" style="display:flex;flex-direction:column;gap:6px"><span class="row" style="justify-content:space-between"><b>البناية ${b}</b><span class="mute">${pb}%</span></span><span class="bar"><i style="width:${pb}%;background:var(--acc)"></i></span><span class="mute" style="font-size:12px">مكتملة ${i.done} · جاهزة ${i.ready} · بانتظار الفحص ${i.pend} · بانتظار الإصلاح ${i.snag}</span></span></button>`;
  }).join('');
  const summary = `<section class="sec-sum"><div class="row" style="justify-content:space-between"><b>نسبة إنجاز ${m.title}</b><b>${p === null ? '—' : p + '%'}</b></div><div class="bar" style="margin-top:8px"><i style="width:${p || 0}%;background:var(--acc)"></i></div><div class="mute" style="font-size:13px;margin-top:10px">البنايات: ${st.buildings} · الشقق: ${st.apartments} · مكتملة: ${st.done} · جاهزة للاعتماد: ${st.ready} · بانتظار الفحص: ${st.waitingInspection} · بانتظار الإصلاح: ${st.waitingRepair} · ملاحظات مفتوحة: ${secOpenSnags(codes)}</div></section>`;
  const body = codes.length ? rows : `<div class="empty">لا توجد بنايات مصنفة تحت ${m.title} بعد. افتح البناية من صفحة البنايات وحدّد قسمها.</div>`;
  return header({ title: m.title, sub: m.ar, back: 'home' }) + `<div class="wrap">${staleNote()}${unclassNote()}${summary}<div class="sec-list">${body}</div></div>`;
}

function vHome() {
  const t = { done: 0, snag: 0, pend: 0, ready: 0, items: 0 };
  B.forEach(b => { const i = bInfo(b); t.done += i.done; t.snag += i.snag; t.pend += i.pend; t.ready += i.ready; t.items += i.items; });
  const all = FL * AP * B.length, pct = Math.round(t.items / (all * TOTAL) * 100);
  const sn = Object.values(S.snags).filter(s => IT[s.it]);
  const so = sn.filter(s => s.status === 'open').length, sf = sn.filter(s => s.status === 'fixed').length, sc = sn.filter(s => s.status === 'closed').length;
  const prioN = sn.filter(s => s.pri && s.status !== 'closed').length;
  const nn = newSubs().length, pu = pendingUsers().length;
  const bs = B.map(b => [b, bInfo(b)]);
  const sv = (p, d) => `<svg width="${p}" height="${p}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    check: sv(22, '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>'),
    wrench: sv(22, '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>'),
    search: sv(22, '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="11" cy="11" r="3"/><path d="M13.3 13.3L16 16"/>'),
    help: sv(24, '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7"/><path d="M12 17h.01"/>')
  };
  const alerts = (pu ? `<button class="note c-p dash-alert" data-a="go" data-n="users"><span class="grow"><b>${pu} حساب بانتظار موافقتك</b></span>${ic.chev}</button>` : '')
    + (nn ? `<button class="note c-wn dash-alert" data-a="go" data-n="review"><span class="grow"><b>${nn} تحديث جديد من الفورمن</b></span>${ic.chev}</button>` : '');
  const art = `<svg class="hero2-art" viewBox="0 0 120 100" aria-hidden="true"><rect x="4" y="40" width="26" height="60" rx="2" fill="#fff"/><rect x="34" y="18" width="30" height="82" rx="2" fill="#fff"/><rect x="68" y="50" width="22" height="50" rx="2" fill="#fff"/><rect x="94" y="30" width="22" height="70" rx="2" fill="#fff"/></svg>`;
  const who = esc((S.me && S.me.name) || 'المهندس');
  const personIco = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>';
  const WVL = 'M0,0.23 C0.008,0.215 0.023,0.167 0.046,0.139 C0.069,0.111 0.1,0.061 0.138,0.06 C0.176,0.059 0.23,0.098 0.276,0.132 C0.322,0.166 0.368,0.227 0.414,0.265 C0.46,0.303 0.514,0.336 0.552,0.358 C0.591,0.38 0.607,0.398 0.645,0.395 C0.683,0.392 0.742,0.361 0.78,0.339 C0.818,0.317 0.844,0.301 0.875,0.265 C0.906,0.229 0.946,0.151 0.967,0.122 C0.988,0.093 0.994,0.096 1,0.091';
  const WV = WVL + ' L1,1 L0,1 Z';
  const top = `<header class="hd2"><svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><clipPath id="hd2-wave" clipPathUnits="objectBoundingBox"><path d="${WV}"/></clipPath></defs></svg><div class="hd2-row"><button class="hd2-ib" data-a="menu" aria-label="الحساب">${personIco}</button><span class="hd2-div"></span><div class="hd2-greet"><h1>مرحباً، ${who}</h1><p>Welcome to Emperor Hills</p></div><button class="hd2-ib hd2-bell" data-a="go" data-n="review" aria-label="التنبيهات">${ic.bell}${nn ? `<span class="hd2-badge">${nn}</span>` : ''}</button></div><div class="hd2-art"><img src="assets/hero-band.jpg" alt="مباني مجمع Emperor Hills"><svg class="hd2-line" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><path d="${WVL}"/></svg></div></header>`;
  const qa = [
    { l: 'الفريق', ico: ic.users, n: pu, a: 'data-a="go" data-n="users" data-tip="الحسابات: وافق على حسابات الفورمن أو أوقفها"' },
    { l: 'الأولوية', ico: ic.flag, n: prioN, a: 'data-a="go" data-n="prio" data-tip="ملاحظات الأولوية"' }
  ].map(q => `<button class="qa" ${q.a} aria-label="${q.l}"><span class="qa-ico">${q.ico}</span><span class="qa-l">${q.l}</span>${q.n ? `<span class="badge">${q.n}</span>` : ''}</button>`).join('');
  return `<div class="wrap dash">${staleNote()}${top}<div class="qa-row">${qa}</div>${alerts}
  <section class="hero2 ov" aria-label="نسبة الإنجاز العام للمشروع">
    <div class="ov-top">
      <div class="ov-title">
        <span class="ov-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 13l2 2 4-4"/></svg></span>
        <div><h2>نسبة الإنجاز العام للمشروع</h2><p>${S.aptsReady ? `${t.done} من ${all} شقة مكتملة` : 'جاري تحميل البيانات…'}</p></div>
      </div>
      <div class="ov-pct"><b>${S.aptsReady ? Math.min(100, Math.max(0, pct)) + '%' : '…'}</b></div>
    </div>
    <div class="ov-bar" role="progressbar" aria-label="نسبة الإنجاز العام" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.max(0, pct))}"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>
    <div class="ov-foot">
      <span class="ov-st"><span class="ov-ck"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>المكتملة: <b>${S.aptsReady ? t.done : '…'}</b></span>
      <span class="ov-st"><span class="ov-lay"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg></span>المتبقية: <b>${S.aptsReady ? Math.max(0, all - t.done) : '…'}</b></span>
    </div>
  </section>
  <div class="tiles big">
    <div class="tile s-pend"><span class="tic">${I.search}</span><b>${t.pend}</b><span>بانتظار الفحص</span></div>
    <div class="tile s-snag"><span class="tic">${I.wrench}</span><b>${t.snag}</b><span>بانتظار الإصلاح</span></div>
    <div class="tile s-done"><span class="tic">${I.check}</span><b>${t.done}</b><span>مكتملة</span></div>
  </div>
  ${unclassNote()}${homeSections()}
  </div>`;
}
function vBldg() {
  const b = S.v.b, i = bInfo(b), f = S.v.filter, fore = S.role === 'fore';
  const sv = (p, d) => `<svg width="${p}" height="${p}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    check: sv(18, '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>'),
    wrench: sv(18, '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>'),
    search: sv(18, '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
    layers: sv(14, '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>'),
    bld: sv(22, '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h6"/>'),
    back: sv(20, '<path d="M15 18l-6-6 6-6"/>')
  };
  const arUp = sv(14, '<path d="M12 19V5M6 11l6-6 6 6"/>'), arDn = sv(14, '<path d="M12 5v14M6 13l6 6 6-6"/>');
  let fo = S.v.fo;
  if (!fo) { try { fo = localStorage.getItem('emp_floor_order'); } catch (e) { fo = null; } }
  fo = fo === 'asc' ? 'asc' : 'desc';
  S.v.fo = fo;
  const fArr = Array.from({ length: FL }, (_, k) => k);
  const fOrder = fo === 'asc' ? fArr : fArr.slice().reverse();
  const floorHead = `<div class="flr-head"><h2>الطوابق</h2><div class="flr-seg" role="group" aria-label="ترتيب الطوابق"><button class="${fo === 'asc' ? 'on' : ''}" data-a="floorOrder" data-o="asc" aria-pressed="${fo === 'asc'}">${arUp}تصاعدي</button><button class="${fo === 'desc' ? 'on' : ''}" data-a="floorOrder" data-o="desc" aria-pressed="${fo === 'desc'}">${arDn}تنازلي</button></div></div>`;
  let floors = '';
  for (const fl of fOrder) {
    let dn = 0;
    for (let a = 1; a <= AP; a++) if (aptInfo(b + '-' + fl + '-' + a).status === 'done') dn++;
    floors += `<button class="flr-card" data-a="flr" data-fl="${fl}" aria-label="الطابق ${fl} - ${dn} من ${AP} شقق مكتملة"><span class="flr-n">${I.layers}<b>الطابق ${fl}</b></span><span class="flr-p"><span class="bfl-bar"><i style="width:${Math.round(dn / AP * 100)}%"></i></span>${dn} / ${AP} مكتملة</span>${I.back.replace('<path d="M15 18l-6-6 6-6"/>', '<path d="M9 6l6 6-6 6"/>')}</button>`;
  }
  const art = `<svg class="bhead-art" viewBox="0 0 400 160" preserveAspectRatio="xMaxYMax slice" aria-hidden="true"><rect x="250" y="30" width="60" height="140" fill="#fff"/><rect x="315" y="60" width="50" height="110" fill="#fff"/><rect x="180" y="70" width="48" height="100" fill="#fff"/><rect x="368" y="90" width="40" height="80" fill="#fff"/></svg>`;
  return `<div class="bld-stick"><div class="bhead">${art}<div class="bhead-row"><span class="bhead-ico">${I.bld}</span><div class="bhead-txt"><h1>البناية ${b}</h1><span>${FL} طوابق · ${FL * AP} شقة</span></div><button class="bhead-back" data-a="go" data-back="1" data-n="blds" aria-label="رجوع">${I.back}</button></div></div></div>
  <div class="bwrap bld-wrap">${staleNote()}${secControl(b)}
    <div class="bp-row"><button class="btn pri grow" data-a="bpchoose" data-b="${b}">إصدار تقرير PDF للبناية</button></div>
    ${floorHead}
    <div class="flr-list">${floors}</div>
  </div>`;
}

/* صفحة الطابق: شققه فقط، بتصميم بطاقات */
function vFloor() {
  const b = S.v.b, fl = S.v.fl != null ? Number(S.v.fl) : Number(String(S.v.apt || '').split('-')[1] || 0);
  const f = S.v.filter || 'all', ord = S.v.aord === 'desc' ? 'desc' : 'asc', q = (S.v.aq || '').trim();
  const sv = (p, d) => `<svg width="${p}" height="${p}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const back = sv(20, '<path d="M15 18l-6-6 6-6"/>'), layers = sv(18, '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>');
  const arUp = sv(14, '<path d="M12 19V5M6 11l6-6 6 6"/>'), arDn = sv(14, '<path d="M12 5v14M6 13l6 6 6-6"/>'), srch = sv(16, '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>');
  const list = [];
  let dn = 0, itemsDone = 0;
  for (let a = 1; a <= AP; a++) {
    const id = b + '-' + fl + '-' + a, inf = aptInfo(id);
    if (inf.status === 'done') dn++;
    itemsDone += inf.done;
    list.push({ a, id, s: inf.status, pc: ITEMS.length ? Math.round(inf.done / ITEMS.length * 100) : 0 });
  }
  const total = AP * ITEMS.length, pct = total ? Math.round(itemsDone / total * 100) : 0;
  const chips = [['all', 'الكل', 'c-all']].concat(Object.keys(ST).map(k => [k, ST[k][0], k])).map(([k, l, c]) => `<button class="apc-chip ${c ? 'k-' + c : ''}${f === k ? ' on' : ''}" data-a="filter" data-f="${k}" aria-pressed="${f === k}">${k === 'all' ? '' : '<i></i>'}${l}</button>`).join('');
  const cards = (ord === 'desc' ? list.slice().reverse() : list).map(x => {
    const dim = f !== 'all' && f !== x.s;
    return `<button class="apc s-${x.s}${dim ? ' dim' : ''}" data-a="apt" data-id="${x.id}" data-n="${x.a}" aria-label="الشقة ${x.a} - ${ST[x.s][0]} - ${x.pc}%"${q && !String(x.a).includes(q) ? ' hidden' : ''}>
      <span class="apc-n">${x.a}</span><span class="apc-s">${ST[x.s][0]}</span>
      <span class="apc-bar"><i style="width:${x.pc}%"></i></span><span class="apc-p">${x.pc}%</span></button>`;
  }).join('');
  return `<div class="bld-stick"><div class="bhead"><div class="bhead-row"><span class="bhead-ico">${layers}</span><div class="bhead-txt"><h1>البناية ${b} · الطابق ${fl}</h1><span>${AP} شقق</span></div><button class="bhead-back" data-a="go" data-back="1" data-n="bldg" aria-label="رجوع">${back}</button></div></div></div>
  <div class="bwrap bld-wrap flr-pg">${staleNote()}
    <div class="flr-stats">
      <div class="flr-st"><b>${AP}</b><span>إجمالي الشقق</span></div>
      <div class="flr-st"><b>${dn}</b><span>مكتملة</span></div>
      <div class="flr-st"><b>${pct}%</b><span>نسبة الإنجاز</span></div>
    </div>
    <div class="flr-prog"><div class="flr-prog-h"><span>إنجاز الطابق</span><b>${pct}%</b></div><span class="bfl-bar flr-bar"><i style="width:${pct}%"></i></span></div>
    <div class="apc-chips" role="group" aria-label="تصفية حسب الحالة">${chips}</div>
    <div class="apc-tools">
      <label class="apc-q-wrap">${srch}<input id="apt-q" type="search" inputmode="numeric" placeholder="ابحث برقم الشقة" value="${esc(q)}" aria-label="ابحث برقم الشقة"></label>
      <div class="flr-seg" role="group" aria-label="ترتيب الشقق"><button class="${ord === 'asc' ? 'on' : ''}" data-a="aord" data-o="asc" aria-pressed="${ord === 'asc'}">${arUp}تصاعدي</button><button class="${ord === 'desc' ? 'on' : ''}" data-a="aord" data-o="desc" aria-pressed="${ord === 'desc'}">${arDn}تنازلي</button></div>
    </div>
    <div class="apc-grid">${cards}</div>
  </div>`;
}


function thumbs(ids) { return ids && ids.length ? `<div class="thumbs">${ids.map(x => { const src = S.photos[x] || ''; const vid = src.startsWith('data:video'); return `<button data-a="lb" data-id="${esc(x)}" data-grp="${esc(ids.join(','))}" aria-label="عرض المرفق">${vid ? `<video data-ph="${esc(x)}" muted playsinline preload="metadata"${src ? ` src="${src}"` : ''}></video><span class="play">▶</span>` : `<img data-ph="${esc(x)}" alt="مرفق ملاحظة"${src ? ` src="${src}"` : ''}>`}</button>`; }).join('')}</div>` : ''; }
// الصورة إما Base64 قديمة في Firestore، أو رابط blob محلي لصورة جُلبت من R2 عبر Worker
const okImg = s => typeof s === 'string' && (/^blob:/.test(s) || /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s));
const okVid = s => typeof s === 'string' && /^data:video\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/.test(s);
const okMedia = s => okImg(s) || okVid(s);
function fillMedia(el, d) {
  const vid = d.startsWith('data:video');
  if (vid === (el.tagName === 'VIDEO')) { if (el.getAttribute('src') !== d) el.src = d; return; }
  const n = document.createElement(vid ? 'video' : 'img'); n.dataset.ph = el.dataset.ph;
  if (vid) { n.muted = true; n.playsInline = true; n.preload = 'metadata'; } else n.alt = 'مرفق ملاحظة';
  n.src = d; el.replaceWith(n);
}
function hydrate(root) {
  root.querySelectorAll('[data-ph]').forEach(el => {
    const id = el.dataset.ph;
    if (S.photos[id]) { if (!el.getAttribute('src')) fillMedia(el, S.photos[id]); return; }
    D.getPhoto(id).then(d => { if (okMedia(d)) { S.photos[id] = d; document.querySelectorAll(`[data-ph="${CSS.escape(id)}"]`).forEach(x => fillMedia(x, d)); } }).catch(() => {});
  });
}

function apLbl(id) { const [b, f, a] = String(id).split('-'); return b + '-' + f + '-' + String(a || '').padStart(2, '0'); }
const SEC_P = [
  '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  '<path d="M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3"/><path d="M2 13a2 2 0 0 1 4 0v2h12v-2a2 2 0 0 1 4 0v5H2z"/>',
  '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M8 6h.01M12 6h.01"/>',
  '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="13" r="4"/><path d="M8 6h.01"/>',
  '<path d="M3 18V7M3 14h18v4M21 14v-3a3 3 0 0 0-3-3h-7v6"/><circle cx="7" cy="11" r="1.5"/>',
  '<path d="M4 12h16v3a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4v-3zM6 12V6a2 2 0 0 1 4 0M7 19l-1 2M17 19l1 2"/>'
];
const SEC_KIND = [0, 1, 2, 3, 4, 4, 4, 5, 5, 5];
const secIco = (si, size = 20) => sv(size, SEC_P[SEC_KIND[si]]);
const apArt = `<svg class="bhead-art" viewBox="0 0 400 160" preserveAspectRatio="xMaxYMax slice" aria-hidden="true"><rect x="250" y="30" width="60" height="140" fill="#fff"/><rect x="315" y="60" width="50" height="110" fill="#fff"/><rect x="180" y="70" width="48" height="100" fill="#fff"/><rect x="368" y="90" width="40" height="80" fill="#fff"/></svg>`;
const chevL = sv(20, '<path d="M15 18l-6-6 6-6"/>');
function aptReqs(id) {
  const inf = aptInfo(id), sn = snagsOf(id), out = [];
  if (TOTAL - inf.done > 0) out.push(`بقي ${TOTAL - inf.done} بند غير مكتمل`);
  if (inf.failN > 0) out.push(`${inf.failN} بند غير مطابق`);
  const openN = sn.filter(s => s.status === 'open').length, fixN = sn.filter(s => s.status === 'fixed').length;
  if (openN > 0) out.push(`${openN} ملاحظة بانتظار الإصلاح`);
  if (fixN > 0) out.push(`${fixN} ملاحظة بانتظار إغلاق المهندس بعد إعادة الفحص`);
  return out;
}
function apFoot(id, inf, can, reqs) {
  if (inf.approved) return `<div class="foot apfoot"><div class="row"><button class="btn ok grow" disabled>تم الاستلام النهائي ✓</button><button class="btn" data-a="pdf" data-type="SUMMARY">تقرير مختصر</button><button class="btn" data-a="pdf" data-type="DETAILED">تقرير تفصيلي</button></div><button class="btn bad" data-a="unapprove">إلغاء الاعتماد</button></div>`;
  if (can) return `<div class="foot apfoot"><button class="btn pri grow" data-a="approve">اعتماد الاستلام النهائي</button></div>`;
  return `<div class="reqs"><b>لا يمكن الاعتماد بعد. المتبقي:</b><ul>${reqs.map(r => `<li>${r}</li>`).join('')}</ul></div>`;
}
const refOf = id => 'EH-' + apLbl(id).replace(/-/g, '') + '-' + Date.now().toString(36).toUpperCase();
function lockedFor(a, d) {
  const apt = (a === 'eok' || a === 'efail') ? S.v.apt : ((S.snags[d.id] || {}).apt);
  const x = S.apts[apt];
  if (x && x.approved) { toast('الشقة معتمدة. ألغِ الاعتماد أولاً لتعديل النتائج'); return true; }
  return false;
}
const LOCK_ACT = /^(eok|efail|sfix|sopen|sclose|sdel)$/;
function myName() { return (S.me && S.me.name) || ''; }
function uName(uid) { if (!uid) return '—'; if (uid === S.uid) return myName() || '—'; return (S.users[uid] && S.users[uid].name) || '—'; }
function buildSnap(id, meta) {
  const a = S.apts[id] || {}, inf = aptInfo(id), [b, f, ap] = String(id).split('-');
  const sn = snagsOf(id).slice().sort((x, y) => (x.at || 0) - (y.at || 0));
  const okN = ITEMS.filter(x => inf.res[x.id] === 'ok').length;
  const stats = { total: TOTAL, ok: okN, failedBefore: new Set(sn.map(s => s.it)).size, notes: sn.length, closed: sn.filter(s => s.status === 'closed').length, open: sn.filter(s => s.status !== 'closed').length, pct: Math.round(okN / TOTAL * 100) };
  const sections = SECS.map(sec => ({ ar: sec.ar, en: sec.en || '', items: sec.items.map(x => ({ ar: x.ar, en: x.en, res: inf.res[x.id] || '', notes: sn.filter(s => s.it === x.id).length })) }));
  const notes = sn.map(s => ({ id: s.id, it: s.it, itAr: IT[s.it] ? IT[s.it].ar : s.it, text: s.text || '', photos: s.photos || [], status: s.status, pri: !!s.pri, at: s.at || 0, byName: uName(s.by), fixedAt: s.fixedAt || 0, fixedByName: s.fixedByName || '', closedAt: s.closedAt || 0, closedByName: s.closedByName || '' }));
  return JSON.parse(JSON.stringify({ v: 1, project: 'EMPEROR HILLS', id, building: b, floor: f, apt: ap, inspectedAt: a.at || 0, approvedAt: meta ? meta.at : (a.approvedAt || 0), engineer: meta ? meta.by : (a.approvedByName || ''), engineerEmail: meta ? meta.email : (a.approvedByEmail || ''), ref: meta ? meta.ref : (a.approvalRef || ''), sig: meta ? meta.sig : (a.sig || ''), frozen: !!meta, stats, sections, notes }));
}
async function loadPhotoMap(notes) {
  const map = {}, ids = [...new Set(notes.flatMap(n => n.photos || []))];
  for (const x of ids) { try { let d = S.photos[x] || await D.getPhoto(x); if (okImg(d) && d.startsWith('blob:')) d = await blobUrlToDataUrl(d); if (okImg(d)) map[x] = d; } catch (e) {} }
  return map;
}
function headerBlocks(snap, type) {
  const st = snap.stats, d = t => (t ? fDT(t) : '—');
  const label = type === 'DETAILED' ? 'تقرير تفصيلي · DETAILED' : 'تقرير مختصر · SUMMARY';
  return [
    `<div class="rp-top">${logo}<div class="rp-title"><h1>FINAL INSPECTION &amp; HANDOVER REPORT</h1><h2>محضر الاستلام النهائي</h2></div><div class="rp-badge">${label}</div></div>`,
    `<div class="rp-sec"><h3>1. بيانات المشروع والشقة</h3><table class="rp-t"><tr><th>المشروع</th><td class="en">${esc(snap.project)}</td><th>البناية</th><td>${esc(snap.building)}</td></tr><tr><th>الطابق</th><td>${esc(snap.floor)}</td><th>الشقة</th><td>${esc(snap.apt)}</td></tr><tr><th>المهندس المسؤول</th><td>${esc(snap.engineer)}</td><th>تاريخ آخر فحص</th><td>${d(snap.inspectedAt)}</td></tr><tr><th>تاريخ الاعتماد النهائي</th><td>${d(snap.approvedAt)}</td><th>الرقم المرجعي</th><td class="en">${esc(snap.ref || '—')}</td></tr></table></div>`,
    `<div class="rp-sec"><h3>2. ملخص إحصائيات الفحص</h3><table class="rp-t"><tr><th>إجمالي بنود الفحص</th><td>${st.total}</td><th>البنود المطابقة</th><td>${st.ok}</td></tr><tr><th>بنود غير مطابقة قبل الإصلاح</th><td>${st.failedBefore}</td><th>إجمالي الملاحظات</th><td>${st.notes}</td></tr><tr><th>الملاحظات المغلقة</th><td>${st.closed}</td><th>الملاحظات المفتوحة</th><td>${st.open}</td></tr><tr><th>نسبة اكتمال الفحص</th><td colspan="3">${st.pct}%</td></tr></table></div>`
  ];
}
function approvalBlock(snap) {
  const d = t => (t ? fDT(t) : '—');
  return `<div class="rp-sec"><h3>${'اعتماد الاستلام النهائي / Final Approval'}</h3><table class="rp-t"><tr><th>المهندس المعتمد</th><td>${esc(snap.engineer)}</td><th>الإيميل</th><td class="en">${esc(snap.engineerEmail)}</td></tr><tr><th>تاريخ ووقت الاعتماد</th><td colspan="3">${d(snap.approvedAt)}</td></tr></table>${snap.sig ? `<div class="rp-sigbox"><img class="rp-sig" src="${snap.sig}" alt="توقيع المهندس"><span>التوقيع الإلكتروني للمهندس</span></div>` : ''}<p class="rp-ack">أقرّ أنا المهندس المذكور أعلاه باكتمال فحص الشقة، وإغلاق جميع الملاحظات المسجلة، وأن الشقة مستلمة استلاماً نهائياً.</p></div>`;
}
function infoBlock(snap, type) {
  const d = t => (t ? fDT(t) : '—');
  return `<div class="rp-sec"><h3>معلومات التقرير / Report Information</h3><table class="rp-t"><tr><th>الرقم المرجعي</th><td class="en">${esc(snap.ref || '—')}</td><th>تاريخ ووقت الإصدار</th><td>${d(Date.now())}</td></tr><tr><th>نوع التقرير</th><td>${type === 'DETAILED' ? 'DETAILED · تفصيلي' : 'SUMMARY · مختصر'}</td><th>مصدر التقرير</th><td>تطبيق المهندس — EMPEROR HILLS</td></tr><tr><th>حالة النسخة</th><td colspan="3">${snap.frozen ? 'نسخة ثابتة من لحظة الاعتماد' : 'من البيانات الحالية (لا توجد نسخة مجمدة لهذا الاعتماد)'}</td></tr></table></div>`;
}
function summaryBlocks(snap) {
  const blocks = headerBlocks(snap, 'SUMMARY');
  const rows = snap.sections.map(sec => {
    const okN = sec.items.filter(x => x.res === 'ok').length, n = sec.items.length, pct = n ? Math.round(okN / n * 100) : 0;
    const notesN = sec.items.reduce((t, x) => t + x.notes, 0);
    return `<tr><td>${esc(sec.ar)}</td><td>${okN} / ${n}</td><td>${pct}%</td><td>${okN === n ? 'مكتمل ✓' : 'غير مكتمل'}</td><td>${notesN}</td></tr>`;
  }).join('');
  blocks.push(`<div class="rp-sec"><h3>3. حالة الأقسام ونسبة الإنجاز</h3><table class="rp-t"><tr><th>القسم</th><th>البنود المطابقة</th><th>النسبة</th><th>الحالة</th><th>الملاحظات</th></tr>${rows}</table></div>`);
  blocks.push(`<div class="rp-sec"><h3>4. ملخص الملاحظات</h3><table class="rp-t"><tr><th>إجمالي الملاحظات</th><td>${snap.stats.notes}</td><th>المغلقة</th><td>${snap.stats.closed}</td><th>المفتوحة</th><td>${snap.stats.open}</td></tr></table></div>`);
  blocks.push(approvalBlock(snap));
  blocks.push(infoBlock(snap, 'SUMMARY'));
  return blocks;
}
function detailedBlocks(snap, photos) {
  const blocks = headerBlocks(snap, 'DETAILED');
  const d = t => (t ? fDT(t) : '—');
  const imgs = ids => (ids || []).map(x => photos[x] ? `<img src="${photos[x]}" alt="صورة العيب">` : '<span class="mute">مرفق غير متوفر للعرض</span>').join('');
  const stLbl = s => s === 'closed' ? 'مغلقة' : s === 'fixed' ? 'تم الإصلاح · بانتظار الإغلاق' : 'بانتظار الإصلاح';
  blocks.push('<div class="rp-sec"><h3>3. تفاصيل فحص الأقسام / Inspection Details</h3></div>');
  snap.sections.forEach(sec => blocks.push(`<div class="rp-sec"><table class="rp-t"><tr><th colspan="4">${esc(sec.ar)}</th></tr><tr><th style="width:34px">#</th><th>البند</th><th style="width:100px">النتيجة</th><th style="width:70px">ملاحظات</th></tr>${sec.items.map((x, k) => `<tr><td>${k + 1}</td><td>${esc(x.ar)}<br><span class="en">${esc(x.en)}</span></td><td>${x.res === 'ok' ? 'مطابق ✓' : x.res === 'fail' ? 'غير مطابق ✗' : '—'}</td><td>${x.notes}</td></tr>`).join('')}</table></div>`));
  blocks.push('<div class="rp-sec"><h3>4. سجل الملاحظات والإصلاحات / Notes &amp; Repairs</h3></div>');
  if (!snap.notes.length) blocks.push('<div class="rp-sec"><p>ما فيه ملاحظات مسجلة على هذه الشقة.</p></div>');
  snap.notes.forEach((n, i) => blocks.push(`<div class="rp-sec rp-note"><table class="rp-t"><tr><th colspan="4">ملاحظة ${i + 1} · ${esc(n.itAr)}${n.pri ? ' · أولوية' : ''} · ${stLbl(n.status)}</th></tr><tr><th>وصف العيب</th><td colspan="3">${esc(n.text)}</td></tr><tr><th>مسجّلها</th><td>${esc(n.byName)}</td><th>تاريخ التسجيل</th><td>${d(n.at)}</td></tr><tr><th>تفاصيل الإصلاح وإعادة الفحص</th><td colspan="3">${n.fixedAt ? 'تم الإصلاح بتاريخ ' + d(n.fixedAt) + ' بواسطة ' + esc(n.fixedByName || '—') : 'بانتظار الإصلاح'}</td></tr><tr><th>أعاد الفحص واعتمد الإغلاق</th><td>${n.closedAt ? esc(n.closedByName || '—') : '—'}</td><th>تاريخ الإغلاق</th><td>${n.closedAt ? d(n.closedAt) : '—'}</td></tr><tr><th>صور قبل الإصلاح</th><td colspan="3"><div class="rp-imgs">${imgs(n.photos) || '—'}</div></td></tr><tr><th>صور بعد الإصلاح</th><td colspan="3">غير مسجلة في التطبيق</td></tr></table></div>`));
  blocks.push(approvalBlock(snap));
  blocks.push(infoBlock(snap, 'DETAILED'));
  return blocks;
}
const REPORT_CSS = `.blk{margin-bottom:0}.rp-top{display:flex;align-items:center;gap:14px;border-bottom:3px solid #3B2667;padding-bottom:10px;margin-bottom:12px}.rp-top img{width:64px;height:64px;object-fit:contain}.rp-title{flex:1}.rp-title h1{font-size:15px;margin:0;color:#3B2667;direction:ltr;text-align:left}.rp-title h2{font-size:17px;margin:2px 0 0;color:#1E1B26}.rp-badge{font-size:11px;background:#EEE8F8;color:#3B2667;border-radius:999px;padding:4px 10px;font-weight:700}.rp-sec{margin-bottom:10px}.rp-sec h3{font-size:13px;color:#3B2667;margin:10px 0 6px;border-inline-start:4px solid #3B2667;padding-inline-start:8px}.rp-t{width:100%;border-collapse:collapse;font-size:11px}.rp-t th,.rp-t td{border:1px solid #E3E0EA;padding:5px 6px;text-align:right;vertical-align:top;word-break:break-word}.rp-t th{background:#F4F1FA;color:#3B2667}.rp-t tr:first-child th[colspan]{background:#EEE8F8}.en{direction:ltr;text-align:left;display:inline-block}.rp-imgs{display:flex;flex-wrap:wrap;gap:6px}.rp-imgs img{width:180px;max-width:100%;height:auto;border-radius:6px;border:1px solid #E3E0EA}.rp-sigbox{margin-top:10px;display:flex;flex-direction:column;align-items:flex-start;gap:4px}.rp-sig{height:90px;border:1px solid #E3E0EA;border-radius:8px;padding:4px;background:#fff}.rp-sigbox span{font-size:10px;color:#7C7689}.rp-ack{font-size:11px;margin:10px 0 0;line-height:1.8;background:#F6F5FA;border-radius:8px;padding:8px 10px}.mute{color:#7C7689}`;
const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
async function deliverPdf(doc, name) {
  const P = window.Capacitor && window.Capacitor.Plugins;
  if (P && P.Filesystem && P.Share) {
    const b64 = doc.output('datauristring').split('base64,')[1];
    const r = await P.Filesystem.writeFile({ path: name, data: b64, directory: 'CACHE', recursive: true });
    await P.Share.share({ title: name, files: [r.uri], dialogTitle: 'حفظ التقرير' });
    return;
  }
  doc.save(name);
}
async function genPdf(id, type) {
  const full = type === 'DETAILED';
  let host = null;
  toast('جاري تجهيز التقرير…');
  try {
    if (!window.html2canvas) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js');
    if (!window.jspdf) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
    const snap = (S.apts[id] || {}).reportSnap || buildSnap(id, null);
    const photos = full ? await loadPhotoMap(snap.notes) : {};
    const blocks = full ? detailedBlocks(snap, photos) : summaryBlocks(snap);
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;z-index:-1;pointer-events:none;width:794px;background:#fff;direction:rtl;padding:24px;font-family:"IBM Plex Sans Arabic",system-ui,sans-serif;color:#1E1B26;font-size:12px';
    host.innerHTML = `<style>${REPORT_CSS}</style>` + blocks.map(b => `<div class="blk">${b}</div>`).join('');
    document.body.appendChild(host);
    const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const M = 12, W = 210 - 2 * M, PH = 297, FOOT = 14; let y = M;
    for (const el of host.querySelectorAll('.blk')) {
      const cv = await window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, width: 794, windowWidth: 794 });
      const h = cv.height / (cv.width / W);
      if (y + h > PH - FOOT && y > M) { doc.addPage(); y = M; }
      doc.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', M, y, W, h);
      y += h + 4;
    }
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120); doc.text(`${snap.ref || id}  ·  Page ${i} of ${n}`, 105, PH - 6, { align: 'center' }); }
    await deliverPdf(doc, `${snap.ref || id}-${type.toLowerCase()}.pdf`);
  } catch (e) { console.error(e); toast('ما انصدر التقرير. تأكد من الإنترنت وجرب ثاني'); }
  finally { if (host) host.remove(); }
}
/* ---------- تقرير PDF لكل بناية ---------- */
// يقرأ البيانات المحفوظة الآن فقط، ولا يكتب شيئاً في المشروع. الفقرات المخفية لا تدخل التقرير
const BP_CSS = `.bp{font-family:"IBM Plex Sans Arabic",system-ui,sans-serif;direction:rtl;color:#1E1B26;font-size:11px;line-height:1.45;width:794px;padding:0 4px;box-sizing:border-box}
.bp-band{background:#3B2667;color:#fff;border-radius:12px;padding:12px 14px;display:flex;align-items:center;gap:12px}
.bp-band svg,.bp-band img{width:30px;height:46px}
.bp-band h1{font-size:18px;margin:0;font-weight:800}
.bp-band span{font-size:11px;opacity:.85}
.bp h2{font-size:13px;color:#3B2667;margin:10px 0 5px;font-weight:800}
.bp table{width:100%;border-collapse:collapse;page-break-inside:avoid}
.bp th{background:#EFE9FA;color:#3B2667;font-size:10.5px;padding:5px 6px;text-align:right;border:1px solid #DCD3EE}
.bp td{padding:4px 6px;border:1px solid #E7E1F3;text-align:right;vertical-align:top}
.bp .c{text-align:center}
.bp .done{color:#1F7A4D;font-weight:700}
.bp .fail{color:#B42318;font-weight:700}
.bp .pend{color:#6B6680}
.bp .nt{font-size:10px;color:#5B4A7E;padding-right:12px}
.bp .kpi{display:flex;gap:8px;margin-top:10px}
.bp .kpi div{flex:1;background:#F6F2FC;border-radius:10px;padding:8px;text-align:center}
.bp .kpi b{display:block;font-size:17px;color:#3B2667}
.bp .apt{margin-top:10px;border:1px solid #DCD3EE;border-radius:10px;overflow:hidden}
.bp .apt-h{background:#F6F2FC;padding:6px 10px;font-weight:800;color:#3B2667;display:flex;justify-content:space-between}
.bp .apt-h span{font-weight:700}`;
const BP_STAT = { done: ['مكتملة', 'done'], fail: ['غير مكتملة', 'fail'], pend: ['لم يتم الفحص', 'pend'] };
const BP_SNAG = { open: 'مفتوحة', fixed: 'تم إصلاحها (بانتظار الفحص)', closed: 'مغلقة' };
// كل بيانات البناية المعروضة في التقرير، من الحالة المحفوظة الآن فقط
function bReportData(b) {
  const hidden = Object.values(IT).filter(x => x.hidden).length;
  const apts = [];
  for (let f = 0; f < FL; f++) for (let a = 1; a <= AP; a++) {
    const id = b + '-' + f + '-' + a, res = (S.apts[id] || {}).res || {}, inf = aptInfo(id);
    const notesBy = {};
    snagsOf(id).forEach(n => { (notesBy[n.it] = notesBy[n.it] || []).push(n); });
    apts.push({
      id, fl: f, a, status: inf.status, doneItems: inf.done, pc: ITEMS.length ? Math.round(inf.done / ITEMS.length * 100) : 0,
      openNotes: snagsOf(id).filter(n => n.status !== 'closed').length,
      sections: SECS.map(sec => ({ ar: sec.ar, items: sec.items.map(x => {
        const v = res[x.id];
        return { ar: x.ar, en: x.en || '', st: v === 'ok' ? 'done' : v === 'fail' ? 'fail' : 'pend', notes: notesBy[x.id] || [] };
      }) }))
    });
  }
  return { b, apts, hidden, total: AP * FL * ITEMS.length, done: apts.reduce((n, x) => n + x.doneItems, 0) };
}
const bpEsc = esc;
function bpBlocks(d) {
  const stamp = new Date().toLocaleString('ar-IQ');
  const pc = d.total ? Math.round(d.done / d.total * 100) : 0;
  const doneApts = d.apts.filter(x => x.status === 'done').length;
  const blocks = [];
  blocks.push(`<div class="bp"><div class="bp-band">${logo}<div><h1>تقرير البناية ${bpEsc(d.b)}</h1><span>EMPEROR Hills · صدر بتاريخ ${bpEsc(stamp)}</span></div></div>
    <div class="kpi"><div><b>${FL}</b>طابق</div><div><b>${FL * AP}</b>شقة</div><div><b>${pc}%</b>نسبة الإنجاز العامة</div><div><b>${doneApts}</b>شقة مكتملة</div></div>
    ${d.hidden ? `<p class="nt">فقرات مخفية من القالب: ${d.hidden}. لا تُحتسب في التقرير ولا في النسب، وبياناتها التاريخية محفوظة.</p>` : ''}</div>`);
  // إحصائيات الطوابق
  let fr = '';
  for (let f = 0; f < FL; f++) {
    const list = d.apts.filter(x => x.fl === f);
    const dn = list.filter(x => x.status === 'done').length, avg = Math.round(list.reduce((n, x) => n + x.pc, 0) / Math.max(1, list.length));
    fr += `<tr><td class="c">الطابق ${f}</td><td class="c">${dn} / ${AP}</td><td class="c">${avg}%</td></tr>`;
  }
  blocks.push(`<div class="bp"><h2>إحصائيات الطوابق</h2><table><tr><th class="c">الطابق</th><th class="c">الشقق المكتملة</th><th class="c">متوسط الإنجاز</th></tr>${fr}</table></div>`);
  // قائمة الشقق مع النسب (16 صفاً لكل صفحة)
  for (let i = 0; i < d.apts.length; i += 16) {
    const rows = d.apts.slice(i, i + 16).map(x => `<tr><td>${bpEsc(lbl(x.id))}</td><td class="c">${bpEsc(ST[x.status][0])}</td><td class="c">${x.pc}%</td><td class="c">${x.openNotes}</td></tr>`).join('');
    blocks.push(`<div class="bp">${i === 0 ? '<h2>قائمة الشقق ونسب الإنجاز</h2>' : ''}<table><tr><th>الشقة</th><th class="c">الحالة</th><th class="c">نسبة الإنجاز</th><th class="c">ملاحظات مفتوحة</th></tr>${rows}</table></div>`);
  }
  // تفاصيل كل شقة: الأقسام والفقرات والحالة والملاحظات (5 أقسام في كل كتلة)
  for (const x of d.apts) {
    for (let k = 0; k < x.sections.length; k += 5) {
      const part = x.sections.slice(k, k + 5);
      const head = k === 0 ? `<div class="apt-h"><span>${bpEsc(lbl(x.id))}</span><span>${x.pc}% · ${bpEsc(ST[x.status][0])}</span></div>` : '';
      const secs = part.map(sec => {
        const rows = sec.items.map(it => {
          const st = BP_STAT[it.st];
          const nts = it.notes.map(n => `<div class="nt">• ${bpEsc(n.text || '')} — ${BP_SNAG[n.status] || ''}</div>`).join('');
          return `<tr><td>${bpEsc(it.ar)}${it.en ? `<br><span class="nt">${bpEsc(it.en)}</span>` : ''}${nts}</td><td class="c ${st[1]}">${st[0]}</td></tr>`;
        }).join('');
        return `<tr><td colspan="2" style="background:#FAF8FE;font-weight:800;color:#3B2667">${bpEsc(sec.ar)}</td></tr>${rows}`;
      }).join('');
      blocks.push(`<div class="bp"><div class="apt">${head}<table><tr><th>الفقرة</th><th class="c" style="width:110px">الحالة</th></tr>${secs}</table></div></div>`);
    }
  }
  return blocks;
}
/* ---------- التقرير التنفيذي (مختصر) ---------- */
const BX_CSS = `.bx{font-family:"IBM Plex Sans Arabic",system-ui,sans-serif;direction:rtl;color:#1E1B26;font-size:12px;line-height:1.6;width:794px;box-sizing:border-box;padding:0 6px}
.bx-band{background:linear-gradient(135deg,#3B2667,#5A3E9A);color:#fff;border-radius:14px;padding:16px 18px;display:flex;align-items:center;gap:14px}
.bx-band svg,.bx-band img{width:30px;height:46px;flex:0 0 30px}
.bx-band h1{font-size:19px;margin:0;font-weight:800}
.bx-band .en{font-family:Arial,sans-serif;direction:ltr;font-size:12px;opacity:.92;margin-top:2px}
.bx h2{font-size:14px;color:#3B2667;margin:14px 0 6px;font-weight:800;border-bottom:2px solid #E4DDF2;padding-bottom:4px}
.bx .row{display:flex;gap:12px;align-items:center}
.bx .card{background:#F6F2FC;border-radius:14px;padding:10px}
.bx .kpi3{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;flex:1}
.bx .kpi3 div{background:#fff;border:1px solid #E4DDF2;border-radius:12px;padding:10px 6px;text-align:center}
.bx .kpi3 b{display:block;font-size:20px;color:#3B2667}
.bx .kpi3 span{font-size:11.5px;color:#6B6680}
.bx .fl{display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid #EFEAF7}
.bx .fl-n{width:110px;font-weight:700}
.bx .bar{flex:1;height:10px;background:#ECE6FA;border-radius:8px;overflow:hidden}
.bx .bar i{display:block;height:100%;background:#3B2667;border-radius:8px}
.bx .bar i.full{background:#1F7A4D}
.bx .fl-p{width:120px;text-align:left;direction:ltr;font-weight:800;color:#3B2667}
.bx .floor-h{background:#3B2667;color:#fff;border-radius:10px;padding:7px 12px;font-weight:800;margin-top:12px;display:flex;justify-content:space-between}
.bx .apt{border:1px solid #E4DDF2;border-radius:12px;padding:8px 10px;margin:6px 0}
.bx .apt-h{display:flex;justify-content:space-between;font-weight:800;color:#3B2667}
.bx ul{margin:6px 0 0;padding:0;list-style:none;columns:2;column-gap:16px}
.bx li{display:flex;gap:7px;align-items:flex-start;padding:2px 0;break-inside:avoid;font-size:12px}
.bx li i{width:8px;height:8px;border-radius:50%;margin-top:7px;flex:0 0 8px}
.bx li .f{background:#B42318}
.bx li .p{background:#C9790A}
.bx li small{color:#6B6680;font-size:11px}
.bx table{width:100%;border-collapse:collapse;font-size:11.5px}
.bx th{background:#3B2667;color:#fff;padding:6px;text-align:right}
.bx td{padding:6px;border-bottom:1px solid #EFEAF7;vertical-align:top;text-align:right}
.bx .done-box{background:#DDF3E7;color:#1F7A4D;border-radius:14px;padding:18px;font-weight:800;text-align:center;font-size:15px;margin-top:10px}
.bx .mute{color:#6B6680;font-size:11.5px}`;
const BP_STAT2 = { fail: ['غير مكتملة', 'f'], pend: ['لم يتم الفحص', 'p'] };
const BP_SNAG2 = { open: 'مفتوحة', fixed: 'بانتظار الفحص', closed: 'مغلقة' };
const BP_BAR = pc => `<div class="bar"><i class="${pc >= 100 ? 'full' : ''}" style="width:${Math.min(100, pc)}%"></i></div>`;
function bpStatusLabel(st) { return st === 'done' ? ['مكتمل', 'ok'] : st === 'ready' ? ['جاهز للاعتماد', 'ok'] : st === 'snag' ? ['بانتظار الإصلاح', 'prog'] : ['بانتظار الفحص', 'no']; }
function bpRing(pc) {
  const r = 50, C = 2 * Math.PI * r, dash = C * Math.min(100, pc) / 100;
  return `<svg viewBox="0 0 120 120" width="124" height="124"><circle cx="60" cy="60" r="${r}" fill="none" stroke="#E4DDF2" stroke-width="12"/><circle cx="60" cy="60" r="${r}" fill="none" stroke="#3B2667" stroke-width="12" stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 60 60)"/><text x="60" y="58" text-anchor="middle" font-size="22" font-weight="800" fill="#3B2667">${pc}%</text><text x="60" y="76" text-anchor="middle" font-size="9" fill="#6B6680">Completion</text></svg>`;
}
// تقرير تنفيذي: صفحة ملخص، أشرطة الطوابق، الأعمال غير المنجزة حسب الطابق ثم الشقة، جدول الملاحظات
function bxBlocks(d) {
  const pc = d.total ? Math.round(d.done / d.total * 100) : 0;
  const notDone = d.total - d.done;
  const en = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) + ' · ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const blocks = [];
  blocks.push(`<div class="bx"><div class="bx-band">${logo}<div><h1>مجمّع EMPEROR HILLS · البناية ${bpEsc(d.b)}</h1><div class="en">EMPEROR HILLS · Building ${bpEsc(d.b)} · Executive Progress Report · ${bpEsc(en)}</div></div></div>
    <h2>ملخص الإنجاز · Progress Summary</h2>
    <div class="row"><div class="card">${bpRing(pc)}</div><div class="kpi3">
      <div><b>${d.total}</b><span>إجمالي الفقرات</span></div>
      <div><b style="color:#1F7A4D">${d.done}</b><span>منجزة</span></div>
      <div><b style="color:#B42318">${notDone}</b><span>غير منجزة</span></div></div></div>
    ${d.hidden ? `<p class="mute">فقرات مخفية من القالب (${d.hidden}) غير محسوبة في النسب.</p>` : ''}
    <h2>ملخص الطوابق · Floors</h2>`);
  let fl = '';
  for (let f = 0; f < FL; f++) {
    const list = d.apts.filter(x => x.fl === f);
    const doneF = list.reduce((n, x) => n + x.doneItems, 0), tot = AP * ITEMS.length;
    const p = tot ? Math.round(doneF / tot * 100) : 0;
    const apDone = list.filter(x => ITEMS.length && x.doneItems === ITEMS.length).length;
    fl += `<div class="fl"><span class="fl-n">Floor ${f}</span>${BP_BAR(p)}<span class="fl-p">${p}%</span><span class="mute">${apDone}/${AP} apts</span></div>`;
  }
  blocks.push(`<div class="bx">${fl}</div>`);
  // الأعمال غير المنجزة
  blocks.push(`<div class="bx"><h2>الأعمال غير المنجزة · Outstanding Works</h2></div>`);
  if (!ITEMS.length) {
    blocks.push(`<div class="bx"><div class="done-box">لا توجد فقرات نشطة في القالب · No active checklist items</div></div>`);
  } else if (notDone === 0) {
    blocks.push(`<div class="bx"><div class="done-box">جميع الأعمال مكتملة · All works completed</div></div>`);
  } else {
    for (let f = 0; f < FL; f++) {
      const late = d.apts.filter(x => x.fl === f && x.doneItems < ITEMS.length);
      if (!late.length) continue;
      blocks.push(`<div class="bx"><div class="floor-h"><span>الطابق ${f} · Floor ${f}</span><span>${late.length} شقة بأعمال متبقية</span></div></div>`);
      for (let k = 0; k < late.length; k += 3) {
        const html = late.slice(k, k + 3).map(x => {
          const left = [];
          for (const sec of x.sections) for (const it of sec.items) if (it.st !== 'done') left.push({ ar: it.ar, st: it.st });
          return `<div class="apt"><div class="apt-h"><span>شقة ${x.a} · Apt ${x.a}</span><span>${x.pc}%</span></div>
            <ul>${left.map(it => { const sx = BP_STAT2[it.st]; return `<li><i class="${sx[1]}"></i><span>${bpEsc(it.ar)} <small>(${sx[0]})</small></span></li>`; }).join('')}</ul></div>`;
        }).join('');
        blocks.push(`<div class="bx">${html}</div>`);
      }
    }
  }
  // الملاحظات والمتابعة
  const notes = [];
  for (const x of d.apts) for (const sec of x.sections) for (const it of sec.items) for (const n of it.notes) if (n.status !== 'closed') notes.push({ f: x.fl, a: x.a, it: it.ar, t: n.text || '', st: BP_SNAG2[n.status] || '' });
  blocks.push(`<div class="bx"><h2>الملاحظات والمتابعة · Follow-up Notes (${notes.length})</h2></div>`);
  if (!notes.length) {
    blocks.push(`<div class="bx"><p class="mute">لا توجد ملاحظات مفتوحة · No open notes</p></div>`);
  } else {
    for (let k = 0; k < notes.length; k += 14) {
      const rows = notes.slice(k, k + 14).map(n => `<tr><td>${n.f}</td><td>${n.a}</td><td>${bpEsc(n.it)}</td><td>${bpEsc(n.t)}</td><td>${bpEsc(n.st)}</td></tr>`).join('');
      blocks.push(`<div class="bx"><table><tr><th style="width:52px">الطابق</th><th style="width:52px">الشقة</th><th>الفقرة</th><th>نص الملاحظة</th><th style="width:110px">الحالة</th></tr>${rows}</table></div>`);
    }
  }
  return blocks;
}
function bpHeaderHtml(b, stamp) {
  return `<div class="bp"><div class="bp-band">${logo}<div><h1>مجمّع EMPEROR Hills · البناية ${bpEsc(b)}</h1><span>صدر بتاريخ ${bpEsc(stamp)}</span></div></div></div>`;
}
async function shareOrSave(doc, name) {
  const P = window.Capacitor && window.Capacitor.Plugins;
  if (P && P.Filesystem && P.Share) return deliverPdf(doc, name);
  try {
    const file = new File([doc.output('blob')], name, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  doc.save(name);
}
// رسالة فشل واضحة: تذكر المرحلة التي فشلت وسببها
// نافذة اختيار نوع التقرير
function openBpChoice(b) {
  openSheet(`<h3>تقرير البناية ${bpEsc(b)}</h3><span class="mute">اختر نوع التقرير</span>
    <div class="row"><button class="btn pri grow" data-a="bpdf" data-b="${bpEsc(b)}" data-m="short">تقرير تنفيذي (مختصر)</button><button class="btn grow" data-a="bpdf" data-b="${bpEsc(b)}" data-m="full">تقرير تفصيلي</button></div>
    <span class="mute">التنفيذي: ملخص الإنجاز والطوابق والأعمال غير المنجزة والملاحظات، مناسب للإدارة والواتساب.</span>`);
}
function bpdfError(stage, e) {
  if (e && e.type === 'error' && stage === 'تحميل مكتبة PDF') return 'تعذّر تحميل مكتبة PDF. تأكد من اتصال الإنترنت وجرّب مرة ثانية.';
  const why = (e && e.message) ? e.message : 'خطأ غير معروف';
  return 'ما انصدر التقرير في مرحلة «' + stage + '»: ' + why;
}
async function buildingPdf(b, mode = 'full') {
  let host = null, stage = 'بدء';
  mode = mode === 'short' ? 'short' : 'full';
  toast('جاري تجهيز تقرير البناية…');
  try {
    stage = 'تحميل مكتبة PDF';
    if (!window.html2canvas) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js');
    if (!window.jspdf) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
    stage = 'قراءة بيانات البناية';
    const d = bReportData(b), stamp = new Date().toLocaleString('ar-IQ');
    console.info('[bpdf] building', b, 'apartments', d.apts.length, 'items', ITEMS.length);
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;z-index:-1;pointer-events:none;width:794px;background:#fff;direction:rtl;padding:12px;font-family:"IBM Plex Sans Arabic",system-ui,sans-serif;color:#1E1B26;font-size:11px';
    document.body.appendChild(host);
    host.innerHTML = `<style>${BP_CSS}${BX_CSS}</style>`;
    const cap = async html => { const el = document.createElement('div'); el.innerHTML = html; host.appendChild(el); try { return await window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, width: 794, windowWidth: 794 }); } finally { el.remove(); } };
    stage = 'رسم الترويسة';
    const hdr = await cap(bpHeaderHtml(b, stamp));
    const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const M = 10, W = 190, PH = 297, FOOT = 10, hH = hdr.height / (hdr.width / W);
    const top = M + hH + 3;
    const drawHdr = () => doc.addImage(hdr.toDataURL('image/jpeg', 0.92), 'JPEG', M, M, W, hH);
    drawHdr();
    let y = top;
    const blocks = mode === 'short' ? bxBlocks(d) : bpBlocks(d);
    for (let bi = 0; bi < blocks.length; bi++) {
      stage = 'رسم الصفحة ' + (bi + 1) + ' من ' + blocks.length;
      const cv = await cap(blocks[bi]);
      let h = cv.height / (cv.width / W), w = W;
      const avail = PH - FOOT - top;
      if (h > avail) { const k = avail / h; w = W * k; h = avail; }
      if (y + h > PH - FOOT && y > top) { doc.addPage(); drawHdr(); y = top; }
      doc.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', M + (W - w) / 2, y, w, h);
      y += h + 3;
    }
    stage = 'تجهيز ملف PDF';
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120); doc.text(`EMPEROR · Building ${b} · Page ${i} of ${n}`, 105, PH - 5, { align: 'center' }); }
    const dt = new Date(), name = `EMPEROR-${b}-${mode === 'short' ? 'EXEC' : 'FULL'}-${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, '0')}${String(dt.getDate()).padStart(2, '0')}-${String(dt.getHours()).padStart(2, '0')}${String(dt.getMinutes()).padStart(2, '0')}.pdf`;
    S.bpdf = { doc, name, b, mode };
    const blob = doc.output('blob');
    if (!blob || !blob.size) throw new Error('الملف طلع فارغ');
    const url = URL.createObjectURL(blob);
    toast('تم إنشاء التقرير: ' + name);
    console.info('[bpdf] ok', name, blob.size, 'bytes', n, 'pages');
    openSheet(`<h3>معاينة تقرير البناية ${bpEsc(b)}</h3><iframe src="${url}" title="معاينة التقرير" style="width:100%;height:58vh;border:0;border-radius:14px;background:#fff"></iframe>
      <div class="row"><button class="btn pri grow" data-a="bpdfsave">حفظ / مشاركة PDF</button><button class="btn" data-a="bpdf" data-b="${bpEsc(b)}" data-m="${mode}">إعادة الإصدار</button></div>
      <div class="row"><button class="btn grow" data-a="close">إغلاق</button></div>`);
  } catch (e) { console.error('[bpdf] failed at', stage, e); toast(bpdfError(stage, e)); }
  finally { if (host) host.remove(); }
}
function pdfAsk(id) {
  S.pdfId = id;
  openSheet(`<h3>هل تريد إصدار تقرير PDF؟</h3><span class="mute">تم حفظ الاعتماد والتوقيع. النسخة المعتمدة ثابتة ولا تتغير حتى لو تغيّرت البيانات لاحقاً.</span><div class="row acts"><button class="btn pri grow" data-a="pdfs" data-type="SUMMARY">مختصر</button><button class="btn pri grow" data-a="pdfs" data-type="DETAILED">تفصيلي مع الصور</button></div><div class="row acts"><button class="btn" data-a="close">لا</button></div>`);
}
function vApt() {
  const id = S.v.apt, inf = aptInfo(id);
  const sn = snagsOf(id).filter(s => s.status !== 'closed');
  const pend = newSubs().filter(s => s.apt === id).length;
  const okN = Object.values(inf.res).filter(v => v === 'ok').length;
  const left = TOTAL - inf.done, pct = Math.round(inf.done / TOTAL * 100);
  const [b, f] = String(id).split('-');
  const cards = SECS.map((sec, si) => {
    const dn = sec.items.filter(x => inf.res[x.id]).length, n = sec.items.length, ok = sec.items.filter(x => inf.res[x.id] === 'ok').length;
    const secSn = sn.filter(s => sec.items.some(x => x.id === s.it)).length;
    const st = secSn ? ['ملاحظة', 'c-wn'] : ok === n ? ['مكتمل', 'c-ok'] : dn ? ['قيد الفحص', 'c-p'] : ['لم يبدأ', 'c-pend'];
    const sp = Math.round(dn / n * 100), bc = st[1] === 'c-ok' ? 'var(--ok)' : st[1] === 'c-wn' ? 'var(--wn)' : 'var(--acc)';
    return `<div class="sc-wrap"><button class="sc" data-a="sec" data-si="${si}"><span class="sc-num">${si + 1}</span><span class="sc-txt"><b>${esc(sec.ar)}</b><span class="chip ${st[1]}">${st[0]}</span></span><span class="sc-prog"><span class="sc-cnt">${dn} / ${n}</span><span class="bar"><i style="width:${sp}%;background:${bc}"></i></span></span><span class="sc-ico">${secIco(si, 18)}</span>${chevL}</button>${S.role === 'eng' ? `<button class="ck-more" data-a="ckMenu" data-s="${esc(sec.id)}" aria-label="خيارات القسم">⋮</button>` : ''}</div>`;
  }).join('');
  const reqs = inf.approved ? [] : aptReqs(id), can = reqs.length === 0;
  return `<div class="bld-stick"><div class="bhead">${apArt}<div class="bhead-row"><span class="bhead-ico">${sv(22, '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h6"/>')}</span><div class="bhead-txt"><h1>الشقة ${apLbl(id)}</h1><span>البناية ${b} · الطابق ${f}</span></div><button class="bhead-back" data-a="go" data-back="1" data-n="flr" aria-label="رجوع">${chevL}</button></div></div></div>
  <div class="bwrap" style="padding-bottom:${can || inf.approved ? 190 : 24}px">${staleNote()}
    ${pend ? `<button class="note c-p" data-a="go" data-n="review"><span class="grow">${pend} تحديث من الفورمن على هذي الشقة بانتظارك</span>${ic.chev}</button>` : ''}
    <div class="apcard">${ring(pct, 84, '#ECE6FA', '#6B4AA8', pct + '%', 'var(--acc)')}<div class="ap-txt"><b>نسبة إنجاز الشقة</b><span>${inf.done} / ${TOTAL} بند مكتمل</span></div></div>
    <div class="bstats">
      <div class="bst s-done"><span class="bst-top"><b>${okN}</b><span class="bst-ico">${sv(18, '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>')}</span></span><span>مكتمل</span></div>
      <div class="bst s-snag"><span class="bst-top"><b>${sn.length}</b><span class="bst-ico">${sv(18, '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>')}</span></span><span>ملاحظات</span></div>
      <div class="bst s-pend"><span class="bst-top"><b>${left}</b><span class="bst-ico">${sv(18, '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>')}</span></span><span>بانتظار الفحص</span></div>
    </div>
    <div class="h2"><h2>أقسام الشقة (${SECS.length})</h2></div>
    <div class="sclist">${cards}</div>${S.role === 'eng' ? `<div class="ck-tools"><button class="btn pri grow" data-a="ckAddSec">+ إضافة قسم</button><button class="btn grow" data-a="ckHidden">العناصر المخفية</button></div>` : ''}
    ${!can && !inf.approved ? apFoot(id, inf, can, reqs) : ''}
  </div>
  ${can || inf.approved ? apFoot(id, inf, can, reqs) : ''}`;
}
function vSec() {
  const id = S.v.apt, inf = aptInfo(id), si = Math.min(S.v.sec || 0, Math.max(0, SECS.length - 1)), sec = SECS[si], n = SECS.length;
  if (!sec) return header({ title: 'لا توجد أقسام', back: 'apt' }) + '<div class="wrap"><div class="empty">ما في أقسام بهذي الشقة. أضف قسم من صفحة الشقة.</div></div>';
  const ex = S.v.ex || {};
  const sn = snagsOf(id).filter(s => s.status !== 'closed');
  const dn = sec.items.filter(x => inf.res[x.id] === 'ok').length, pct = Math.round(dn / sec.items.length * 100);
  const [b, f] = String(id).split('-');
  const aptNo = apLbl(id).split('-')[1].replace(/^\d/, '') && String(id.split('-')[2] || '').padStart(2, '0');
  const chevR = sv(18, '<path d="M9 18l6-6-6-6"/>');
  const dots = SECS.map((_, k) => `<i class="${k === si ? 'on' : ''}"></i>`).join('');
  const rows = sec.items.map((x, k) => {
    const v = inf.res[x.id], its = sn.filter(s => s.it === x.id);
    const hasN = its.length > 0, folded = hasN && ex[id + '|' + x.id] !== true;
    const anyOpen = its.some(s => s.status === 'open');
    const cnt = its.length === 1 ? '1 ملاحظة' : `${its.length} ملاحظات`;
    const tog = hasN ? ` data-a="ctog" data-it="${x.id}"` : (S.role === 'viewer' ? ` data-a="vview" data-it="${x.id}"` : '');
    const seen = S.role === 'viewer' ? viewSeen(id, x.id) : null;
    const vbadge = seen === null ? '' : `<span class="chip ${seen ? 'c-p' : 'c-wn'} vbadge">${seen ? 'تمت المشاهدة' : 'لم يشاهد'}</span>`;
    const notes = its.map(s => `<div class="note c-wn col"><span>${esc(s.text)} <span class="chip ${s.status === 'fixed' ? 'c-p' : 'c-wn'}">${s.status === 'fixed' ? 'تصلّحت · تنتظر فحصك' : 'بانتظار الإصلاح'}</span></span>${thumbs(s.photos)}</div>`).join('');
    return `<div class="ic${v === 'ok' ? ' is-ok' : v === 'fail' ? ' is-fail' : ''}">
      <div class="ic-top"><span class="ic-num">${k + 1}</span><div class="ic-txt"${tog}><b>${esc(x.ar)}</b><span>${esc(x.en)}</span>${vbadge}</div>${S.role === 'eng' ? `<button class="ck-more ck-sm" data-a="ckItemMenu" data-i="${x.id}" aria-label="خيارات الفقرة">⋮</button>` : ''}
        <div class="ic-yn"><button class="yn y ${v === 'ok' ? 'on' : ''}" data-a="eok" data-it="${x.id}" aria-label="مطابق">${ic.yes}</button><button class="yn n ${v === 'fail' ? 'on' : ''}" data-a="efail" data-it="${x.id}" aria-label="غير مطابق">${ic.no}</button></div></div>
      ${folded ? `<div class="ic-sum" data-a="ctog" data-it="${x.id}"><span class="chip c-wn">${cnt}</span><span class="chip ${anyOpen ? 'c-wn' : 'c-p'}">${anyOpen ? 'بانتظار الإصلاح' : 'تنتظر فحصك'}</span><span class="ic-more">عرض التفاصيل ‹</span></div>` : notes}
      ${hasN && !folded ? `<div class="ic-sum ic-fold" data-a="ctog" data-it="${x.id}"><span class="ic-more">طيّ البطاقة ›</span></div>` : ''}
      ${folded ? '' : `<div class="ic-act"><button class="btn sm" data-a="efail" data-it="${x.id}">إضافة ملاحظة${ic.list}</button></div>`}
    </div>`;
  }).join('');
  return `<div class="sec-stick">
      <div class="sec-top"><button class="bhead-back" data-a="go" data-back="1" data-n="apt" aria-label="رجوع">${chevL}</button><span class="bhead-ico">${secIco(si, 20)}</span><div class="bhead-txt"><h1>${esc(sec.ar)}</h1><span>${b} › الطابق ${f} › الشقة ${aptNo}</span></div>${S.role === 'eng' ? `<button class="ck-more" data-a="ckMenu" data-s="${esc(sec.id)}" aria-label="خيارات القسم">⋮</button>` : ''}</div>
      <div class="sec-pg"><span class="bar"><i style="width:${pct}%"></i></span><b class="sec-cnt">${dn} / ${sec.items.length}</b><b class="sec-pct">${pct}%</b></div>
    </div>
  <div class="sec-wrap">${staleNote()}${rows}${S.role === 'eng' ? `<div class="ck-tools"><button class="btn ok grow" data-a="secApproveAll">اعتماد جميع الفقرات ✓</button><button class="btn pri grow" data-a="ckAddItemOpen" data-s="${esc(sec.id)}">+ إضافة فقرة جديدة</button></div>` : ''}</div>
  <div class="secnav"><button class="btn pri" data-a="secnav" data-d="1" ${si === n - 1 ? 'disabled' : ''}>${chevR}القسم التالي</button><div class="secdots"><span>${si + 1} من ${n}</span><span class="dots">${dots}</span></div><button class="btn secprev" data-a="secnav" data-d="-1" ${si === 0 ? 'disabled' : ''}>القسم السابق${chevL}</button></div>`;
}

/* ---------- التقارير الزمنية (الرئيسية) ---------- */
const PER = { day: 'اليوم', week: 'الأسبوع', month: 'الشهر' };
const PER_SUB = { day: 'تقرير يومي', week: 'تقرير أسبوعي', month: 'تقرير شهري' };
const DAY_MS = 86400000;
function periodRange(p) {
  const n = new Date();
  const from = p === 'day' ? new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()
    : p === 'week' ? n.getTime() - 7 * DAY_MS
    : new Date(n.getFullYear(), n.getMonth(), 1).getTime();
  return { from, to: n.getTime() };
}
const inRange = (t, r) => typeof t === 'number' && t >= r.from && t <= r.to;
function periodData(p) {
  const r = periodRange(p);
  const apts = Object.entries(S.apts)
    .filter(([id, a]) => a && a.approved && inRange(a.approvedAt, r))
    .map(([id, a]) => ({ id, at: a.approvedAt, by: a.approvedByName || '', ref: a.approvalRef || '' }))
    .sort((x, y) => x.at - y.at);
  let checked = 0;
  for (const a of Object.values(S.apts)) for (const it in (a.resAt || {})) if (IT[it] && inRange(a.resAt[it], r)) checked++;
  const snags = Object.values(S.snags).filter(s => IT[s.it]);
  return {
    r, apts, checked,
    opened: snags.filter(s => inRange(s.at, r)),
    fixed: snags.filter(s => inRange(s.fixedAt, r)),
    closed: snags.filter(s => inRange(s.closedAt, r)).sort((x, y) => x.closedAt - y.closedAt)
  };
}
function periodBlocks(p) {
  const d = periodData(p);
  const head = `<div class="rp-top"><img src="icons/mark.png" alt=""><div class="rp-title"><h1>EMPEROR HILLS</h1><h2>التقرير الزمني للأعمال · ${PER[p]}</h2></div><span class="rp-badge">${fDate(d.r.from)} — ${fDate(d.r.to)}</span></div>`;
  const sum = `<div class="rp-sec"><h3>1. ملخص الفترة</h3><table class="rp-t"><tr><th>شقق معتمدة</th><td>${d.apts.length}</td><th>بنود مفحوصة</th><td>${d.checked}</td></tr><tr><th>ملاحظات جديدة</th><td>${d.opened.length}</td><th>ملاحظات أُصلحت</th><td>${d.fixed.length}</td></tr><tr><th>ملاحظات أُغلقت</th><td colspan="3">${d.closed.length}</td></tr></table></div>`;
  const apts = `<div class="rp-sec"><h3>2. الشقق المعتمدة</h3>${d.apts.length ? `<table class="rp-t"><tr><th>الشقة</th><th>تاريخ الاعتماد</th><th>المهندس</th><th>الرقم المرجعي</th></tr>${d.apts.slice(0, 200).map(a => `<tr><td>${esc(lbl(a.id))}</td><td>${fDT(a.at)}</td><td>${esc(a.by)}</td><td class="en">${esc(a.ref)}</td></tr>`).join('')}</table>` : '<p>ماكو شقق معتمدة بهذي الفترة</p>'}</div>`;
  const notes = `<div class="rp-sec"><h3>3. الملاحظات المغلقة</h3>${d.closed.length ? `<table class="rp-t"><tr><th>الشقة</th><th>البند</th><th>تاريخ الإغلاق</th><th>أغلقها</th></tr>${d.closed.slice(0, 200).map(s => `<tr><td>${esc(lbl(s.apt))}</td><td>${esc((IT[s.it] && IT[s.it].ar) || '')}</td><td>${fDT(s.closedAt)}</td><td>${esc(s.closedByName || '')}</td></tr>`).join('')}</table>` : '<p>ماكو ملاحظات مغلقة بهذي الفترة</p>'}</div>`;
  return [head, sum, apts, notes];
}
// يصغّر الرئيسية تلقائياً لتظهر كاملة دون سحب (بدون أي تغيير في الوظائف)
function fitHome() {
  const el = document.querySelector('.dash');
  if (!el) return;
  el.style.zoom = '';
  const need = el.scrollHeight, avail = window.innerHeight;
  if (need > avail) el.style.zoom = String(Math.max(0.6, avail / need).toFixed(3));
}
window.addEventListener('resize', () => requestAnimationFrame(fitHome));
function homeReports() {
  const p = S.v.rp || 'day', d = periodData(p);
  const cal = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>';
  const bars = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M5 20V12M12 20V5M19 20v-7"/></svg>';
  const pdf = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';
  const tile = k => `<button class="hr-tile${p === k ? ' on' : ''}" data-a="rper" data-p="${k}" aria-pressed="${p === k}"><span class="hr-tile-ico">${cal}</span><b>${PER[k]}</b><span>${PER_SUB[k]}</span></button>`;
  const stat = (n, l) => `<div><b>${n}</b><span>${l}</span></div>`;
  return `<section class="hr-card" aria-label="التقارير والإنجازات">
    <div class="hr-head"><span class="hr-ico">${bars}</span><h2>التقارير والإنجازات</h2></div>
    <div class="hr-body">
      <div class="hr-tiles">${tile('day')}${tile('week')}${tile('month')}</div>
      <div class="hr-sum">${stat(d.apts.length, 'شقق معتمدة')}${stat(d.checked, 'بنود مفحوصة')}${stat(d.closed.length, 'ملاحظات مغلقة')}${stat(d.fixed.length, 'ملاحظات أُصلحت')}</div>
      <button class="hr-go" data-a="rview">${pdf}<span>عرض التقارير وإصدار PDF</span>${ic.chev}</button>
    </div>
  </section>`;
}
function previewPeriod() {
  const p = S.v.rp || 'day';
  openSheet(`<style>${REPORT_CSS}</style><h3>معاينة التقرير</h3><span class="mute">${PER[p]} · ${PER_SUB[p]}</span>${periodBlocks(p).map(b => `<div class="blk">${b}</div>`).join('')}<div class="row acts"><button class="btn pri grow" data-a="rpdf">إصدار PDF</button><button class="btn" data-a="close">إغلاق</button></div>`, 'rp-sheet');
}
async function periodPdf() {
  const p = S.v.rp || 'day', d = periodData(p);
  toast('جاري تجهيز التقرير…');
  let host = null;
  try {
    if (!window.html2canvas) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js');
    if (!window.jspdf) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;z-index:-1;pointer-events:none;width:794px;background:#fff;direction:rtl;padding:24px;font-family:"IBM Plex Sans Arabic",system-ui,sans-serif;color:#1E1B26;font-size:12px';
    host.innerHTML = `<style>${REPORT_CSS}</style>` + periodBlocks(p).map(b => `<div class="blk">${b}</div>`).join('');
    document.body.appendChild(host);
    const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const M = 12, W = 210 - 2 * M, PH = 297, FOOT = 14; let y = M;
    for (const el of host.querySelectorAll('.blk')) {
      const cv = await window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, width: 794, windowWidth: 794 });
      const h = cv.height / (cv.width / W);
      if (y + h > PH - FOOT && y > M) { doc.addPage(); y = M; }
      doc.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', M, y, W, h);
      y += h + 4;
    }
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120); doc.text(`EMPEROR · ${PER[p]} · Page ${i} of ${n}`, 105, PH - 6, { align: 'center' }); }
    const t = new Date(d.r.to), ymd = `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`;
    await deliverPdf(doc, `EMPEROR-${p}-${ymd}.pdf`);
  } catch (e) { console.error(e); toast('ما انصدر التقرير. تأكد من الإنترنت وجرب ثاني'); }
  finally { if (host) host.remove(); }
}

function vPrio() {
  const sn = Object.values(S.snags).filter(s => IT[s.it] && s.pri && s.status !== 'closed');
  return header({ title: 'ملاحظات الأولوية', sub: `${sn.length} مفتوحة · C2 · C4 · C6`, back: 'home' }) + `<div class="wrap">${prioList(sn)}</div>`;
}
function vPdet() {
  const s = S.snags[S.v.pd];
  if (!s) return header({ title: 'ملاحظة الأولوية', back: 'prio' }) + '<div class="wrap"><div class="empty">الملاحظة ما عادت موجودة</div></div>';
  const late = !!s.due && s.due < now();
  const st = s.status === 'closed' ? 'مغلقة' : s.status === 'fixed' ? 'تنتظر فحصك' : 'بانتظار الإصلاح';
  const id = esc(s.id);
  const acts = S.role !== 'eng' ? '' : s.status === 'open'
    ? `<button class="btn pri grow" data-a="sfix" data-id="${id}">تم الإصلاح</button>`
    : s.status === 'fixed'
      ? `<button class="btn pri grow" data-a="sclose" data-id="${id}">مطابق · إغلاق الملاحظة</button><button class="btn" data-a="sopen" data-id="${id}">إعادة فتح</button>`
      : `<button class="btn" data-a="sopen" data-id="${id}">إعادة فتح</button>`;
  return header({ title: esc(IT[s.it] ? IT[s.it].ar : 'ملاحظة'), sub: esc(lbl(s.apt)) + ' · ' + esc(apLbl(s.apt)), back: 'prio' })
    + `<div class="wrap"><div class="card col" style="gap:10px"><span class="chip ${late ? 'c-bad' : 'c-wn'}" style="align-self:flex-start">${late ? 'متأخرة' : 'أولوية'} · ${st}</span><span>${esc(s.text)}</span>${thumbs(s.photos)}`
    + `<span class="mute">مسجلها: ${esc(nameOf(s.by))} · ${fDT(s.at)}</span><span class="mute">الموعد النهائي: ${s.due ? fDT(s.due) : '—'}</span>${s.remind ? `<span class="mute">التذكير: ${fDT(s.remind)}</span>` : ''}${s.closedAt ? `<span class="mute">أُغلقت: ${fDT(s.closedAt)}</span>` : ''}</div>`
    + ((acts || S.role === 'eng') ? `<div class="row acts" style="margin-top:12px">${acts}${S.role === 'eng' ? `<button class="btn bad" data-a="sdel" data-id="${id}">حذف الملاحظة</button>` : ''}</div>` : '') + '</div>';
}
function vSnags() {
  const st = S.v.st, sb = S.v.sb;
  const inB = Object.values(S.snags).filter(s => IT[s.it] && (sb === 'all' || String(s.apt).startsWith(sb + '-'))).sort((a, b) => (b.at || 0) - (a.at || 0));
  const list = inB.filter(s => s.status === st);
  const SL = { open: 'بانتظار الإصلاح', fixed: 'تنتظر فحصك', closed: 'مغلقة' };
  const SC = { open: 'c-wn', fixed: 'c-p', closed: 'c-ok' };
  const where = id => { const [b, f, a] = String(id).split('-'); return `البناية ${b} · الطابق ${f} · الشقة ${a}`; };
  const row = s => {
    const on = S.v.np === s.id;
    const acts = s.status === 'open' ? `<button class="btn" data-a="sfix" data-id="${esc(s.id)}">تم الإصلاح · حوّلها لإعادة الفحص</button>`
      : s.status === 'fixed' ? `<div class="row"><button class="btn ok grow" data-a="sclose" data-id="${esc(s.id)}">فحصتها · إغلاق</button><button class="btn bad" data-a="sopen" data-id="${esc(s.id)}">ما تصلّحت</button></div>`
      : `<span class="chip c-ok" style="align-self:flex-start">مغلقة ${ago(s.closedAt)}</span>`;
    return `<div class="card srow${on ? ' sopen' : ''}">
      <div class="row"><div class="grow" style="min-width:0"><b style="font-size:14px">${esc(where(s.apt))}</b><span class="mute" style="display:block;font-size:12px">${esc(IT[s.it].ar)}</span></div>${s.pri ? '<span class="chip c-bad">أولوية</span>' : ''}<span class="chip ${SC[s.status]}">${SL[s.status]}</span><button class="btn sp" data-a="sprev" data-id="${esc(s.id)}">${on ? 'إغلاق' : 'معاينة'}</button></div>
      ${on ? `<div class="sdet"><span style="font-size:14px">${esc(s.text)}</span>${thumbs(s.photos)}<span class="mute" style="font-size:12px">سجّلها: ${esc(s.src === 'fore' ? 'الفورمن ' + nameOf(s.by) : nameOf(s.by))} · ${esc(fDT(s.at || 0))}${s.pri ? '<span class="chip c-bad" style="align-self:flex-start">الموعد النهائي: ' + esc(fDT(s.due || 0)) + '</span>' : ''}</span>${acts}${S.role === 'eng' ? `<button class="btn bad" data-a="sdel" data-id="${esc(s.id)}">حذف الملاحظة</button>` : ''}<button class="lnk" data-a="apt" data-id="${esc(s.apt)}">فتح الشقة</button></div>` : ''}
    </div>`;
  };
  return header({ title: 'متابعة الملاحظات', sub: 'من الملاحظة لحد الإصلاح والإغلاق', back: 'home' }) +
  `<div class="wrap"><div class="seg">${[['all', 'الكل'], ...B.map(x => [x, x])].map(([k, l]) => `<button class="${sb === k ? 'on' : ''}" data-a="sb" data-b="${k}">${l}</button>`).join('')}</div>
  <div class="tiles">${[['open', 'بانتظار الإصلاح', 'var(--wn)'], ['fixed', 'تنتظر فحصك', 'var(--acc)'], ['closed', 'مغلقة', 'var(--ok)']].map(([k, l, c]) => `<button class="tile ${st === k ? 'sel' : ''}" data-a="snagtab" data-st="${k}"><b style="color:${c}">${inB.filter(s => s.status === k).length}</b><span>${l}</span></button>`).join('')}</div>
  ${list.length ? list.map(row).join('') : `<div class="empty">ماكو ملاحظات بهذي الحالة</div>`}</div>`;
}

function groupSubs(list) {
  const g = {};
  for (const s of list) { const k = s.v === 'ok' ? ['ok', s.by, s.apt, s.rv ? s.rv.status : ''].join('|') : s.id; (g[k] = g[k] || []).push(s); }
  return Object.values(g).sort((a, b) => (b[0].at || 0) - (a[0].at || 0));
}
// أزرار القرار: للمهندس فقط. الفورمن ما يشوفها أبداً.
function rvDecide(keys, apt) {
  return `<div class="rv-decide"><button class="rv-act rv-ok" data-a="rok" data-keys="${esc(keys)}">✓ اعتماد</button><button class="rv-act rv-edit" data-a="apt" data-id="${esc(apt)}">✎ تعديل</button><button class="rv-act rv-bad" data-a="rback" data-keys="${esc(keys)}">✕ إرجاع</button></div>`;
}
function rvBig(ids) {
  if (!ids || !ids.length) return '';
  return `<button class="rv-big" data-a="lb" data-id="${esc(ids[0])}" data-grp="${esc(ids.join(','))}" aria-label="تكبير الصورة"><img data-ph="${esc(ids[0])}" alt="صورة الملاحظة">${ids.length > 1 ? `<span class="rv-cnt">${ids.length} صور</span>` : ''}</button>`;
}
function vReview() {
  const tab = S.v.rt, all = allSubs();
  const list = tab === 'new' ? all.filter(s => !s.rv) : all.filter(s => s.rv).sort((a, b) => (b.rv.at || 0) - (a.rv.at || 0)).slice(0, 80);
  const groups = groupSubs(list);
  return header({ title: 'تحديثات الفورمن', sub: 'تصل مباشرة من تطبيق الفورمن', back: 'home', extra: `<div class="seg"><button class="${tab === 'new' ? 'on' : ''}" data-a="rt" data-t="new">بانتظار الاعتماد ${all.filter(s => !s.rv).length}</button><button class="${tab === 'done' ? 'on' : ''}" data-a="rt" data-t="done">تمت مراجعتها</button></div>` }) +
  `<div class="wrap"><div class="note c-p">${ic.lock} الاعتماد والتعديل والإرجاع من صلاحية المهندس فقط</div>
  ${groups.length ? groups.map(g => { const s = g[0], r = s.rv, ok = s.v === 'ok'; const keys = g.map(x => x.id).join(',');
    return `<div class="card"><div class="row"><b class="grow" style="font-size:15px">${esc(nameOf(s.by))}</b>${r ? `<span class="chip ${r.status === 'ok' ? 'c-ok' : 'c-bad'}">${r.status === 'ok' ? 'تم الاستلام' : 'مرفوضة'}</span>` : `<span class="chip c-wn">جديد</span>`}</div>
    <div class="rv-chips"><button class="chip c-p" data-a="apt" data-id="${esc(s.apt)}">${esc(lbl(s.apt))}</button>${ok ? '' : `<span class="rv-room">📍 ${esc(roomOf(s.it))}</span>`}</div>
    ${ok ? `<span style="font-size:14px">✓ ${g.length} بند مطابق: <span class="mute">${g.map(x => esc(IT[x.it] ? IT[x.it].ar : '')).join('، ')}</span></span>` : `<div class="rv-loc" data-a="rdet" data-keys="${esc(keys)}"><b class="rv-it">${esc(IT[s.it] ? IT[s.it].ar : '')}</b>${s.text ? `<span class="rv-txt">${esc(s.text)}</span>` : ''}${rvBig(s.photos)}<span class="rv-more">عرض التفاصيل والصور</span></div>`}
    ${!r && S.role === 'eng' ? rvDecide(keys, s.apt) : ''}
    <span class="mute" style="font-size:11px">${ago(s.at)}${r && r.note ? ' · ملاحظة المهندس: ' + esc(r.note) : ''}</span></div>`; }).join('') : `<div class="empty">${tab === 'new' ? 'ماكو تحديثات جديدة' : 'لسه ماكو مراجعات'}</div>`}</div>`;
}

const roomOf = it => (IT[it] ? IT[it].room.ar : '');
const roomEnOf = it => (IT[it] ? IT[it].room.en : '');
function vRevDet() {
  const keys = (S.v.rk || '').split(',').filter(Boolean), subs = keys.map(k => S.subs[k]).filter(Boolean);
  if (!subs.length) return header({ title: 'تفاصيل الفقرة', back: 'review' }) + '<div class="wrap"><div class="empty">ما لقينا هذي الفقرة. يمكن انحذفت أو تحدّثت.</div></div>';
  const s0 = subs[0], r = s0.rv, apt = s0.apt, ids = keys.join(',');
  const statusChip = r ? `<span class="chip ${r.status === 'ok' ? 'c-ok' : 'c-bad'}">${r.status === 'ok' ? 'تم الاستلام' : 'مرفوضة'}</span>` : '<span class="chip c-wn">بانتظار قرارك</span>';
  const items = subs.map(s => {
    const it = IT[s.it] || {}, photos = s.photos || [], grp = photos.join(',');
    return `<div class="card rvd-item"><div class="rv-room big">📍 ${esc(roomOf(s.it))}</div><span class="mute">${esc(roomEnOf(s.it))}</span><b class="rvd-it">${esc(it.ar || '')}</b><span class="mute">${esc(it.en || '')}</span>${s.v === 'ok' ? '<span class="chip c-ok" style="align-self:flex-start">✓ مطابق</span>' : `<div class="rvd-txt">${esc(s.text || 'بدون وصف')}</div>`}${photos.length ? `<div class="rvd-photos">${photos.map(x => `<button class="rvd-ph" data-a="lb" data-id="${esc(x)}" data-grp="${esc(grp)}" aria-label="تكبير الصورة"><img data-ph="${esc(x)}" alt="صورة الملاحظة"></button>`).join('')}</div><span class="mute">اضغط الصورة للتكبير، واسحب للتنقل بين الصور</span>` : '<span class="mute">ما أرفق الفورمن صور</span>'}<div class="rvd-meta"><span>الفورمن: <b>${esc(nameOf(s.by))}</b></span><span>وقت الإرسال: ${esc(fDT(s.at || 0))}</span></div></div>`;
  }).join('');
  const decide = r
    ? (r.note ? `<div class="note c-bad">ملاحظة المهندس: ${esc(r.note)}</div>` : '')
    : (S.role === 'eng' ? rvDecide(ids, apt) : '');
  return header({ title: 'تفاصيل الفقرة', sub: lbl(apt), back: 'review' }) + `<div class="wrap"><div class="row"><span class="grow"></span>${statusChip}</div>${items}<div class="card rvd-dec">${decide}</div></div>`;
}

/* ---------- إدارة أقسام وفقرات الشقة (المهندس فقط) ---------- */
const ckNewId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const ckVal = () => { const i = document.getElementById('ck-name'); return i ? i.value.trim() : ''; };
function ckFormSheet(title, value, label, action, extra) {
  openSheet(`<h3>${title}</h3><input id="ck-name" class="ck-in" value="${esc(value || '')}" placeholder="الاسم بالعربي" autocomplete="off"><div class="row"><button class="btn pri grow" data-a="${action}" data-x="${esc(extra || '')}">${label}</button><button class="btn" data-a="close">إلغاء</button></div>`);
}
// كل تعديل يمر من هنا: يحفظ القائمة كاملة في Firestore، ويعيد بناءها فوراً، فتتحدث النسب تلقائياً
// نسبة كل شقة (من الصفر إلى 100) لكل شقق المشروع، تُستخدم لمقارنة قبل وبعد تعديل القالب
function aptPctMap() {
  const m = {};
  for (const b of B) for (let f = 0; f < FL; f++) for (let a = 1; a <= AP; a++) {
    const id = b + '-' + f + '-' + a;
    m[id] = ITEMS.length ? Math.round(aptInfo(id).done / ITEMS.length * 100) : 0;
  }
  return m;
}
// معاينة تأثير التعديل قبل التنفيذ: كم شقة نسبتها تتغير، ومنها كم تزيد بسبب الإخفاء
function impactOf(mut) {
  const prev = CK, before = aptPctMap();
  const c = clone(CK); mut(c); applyChecklist(c);
  const after = aptPctMap();
  applyChecklist(prev);
  let n = 0, up = 0;
  for (const k in after) if (after[k] !== before[k]) { n++; if (after[k] > before[k]) up++; }
  return n
    ? `<br><b>التأثير:</b> نسب ${n} شقة ستتغير، منها ${up} ستزيد بسبب الإخفاء نفسه وليس بسبب إنجاز جديد. الصور والملاحظات والاعتمادات تبقى محفوظة كما هي.`
    : '<br>ما في تأثير على نسب الإنجاز.';
}
// حفظ القالب: يتحقق من الإصدار، ويسجّل كل تغيير في سجل التعديلات مع النسب قبل وبعد
function saveCk(mut, opts = {}) {
  if (S.role !== 'eng') return toast('هذي الصلاحية للمهندس فقط');
  const prev = CK, expected = Number(CK.version || 0);
  const before = aptPctMap();
  const base = clone(CK);
  mut(base);
  base.updated = now(); base.by = S.uid;
  applyChecklist(base); render();
  const after = aptPctMap();
  const changed = {};
  for (const k in after) if (after[k] !== before[k]) changed[k] = { from: before[k], to: after[k] };
  D.saveTemplate(expected, base).then(v => {
    CK.version = v;
    D.addAudit({ type: 'template_change', label: opts.label || 'تعديل القالب', ver: v, by: S.uid, byName: myName(), email: S.email, at: now(), apts: Object.keys(changed).length, changed }).catch(fail);
  }).catch(e => {
    applyChecklist(prev); render();
    toast(e && e.code === 'template-conflict'
      ? 'تغيّر القالب من مهندس آخر أثناء تعديلك، فتم إلغاء تعديلك. حدّث الصفحة وأعد التعديل.'
      : 'ما انحفظ التعديل، تأكد من الإنترنت');
  });
}

/* ---------- صلاحيات المستخدمين (المهندس فقط) ---------- */
const ymd = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
function vPerms() {
  if (S.role !== 'eng') return header({ title: 'الصلاحيات', back: 'home' }) + '<div class="wrap"><div class="empty">هذي الصفحة للمهندس فقط</div></div>';
  const list = Object.values(S.users).filter(u => !D.isEngEmail(u.email) && (u.role === 'fore' || u.role === 'blocked'));
  const sel = S.v.pu;
  const users = sel ? list.filter(u => u.id === sel) : list;
  const card = u => {
    const bl = u.buildings || [], pm = u.perms || {}, act = u.active !== false;
    const fromV = u.from ? ymd(u.from) : '', untilV = u.until && u.until < 9999999999000 ? ymd(u.until) : '';
    return `<div class="card" id="pc-${esc(u.id)}" style="gap:12px">
      <div class="row"><b class="grow">${esc(u.name || 'بدون اسم')}</b><span class="chip ${act ? 'c-ok' : 'c-bad'}">${act ? 'مفعّل' : 'موقوف'}</span></div>
      <span class="mute lat">${esc(u.email || '')}</span>
      <span class="mute">البنايات المسموحة</span>
      <div class="row">${B.map(b => `<label class="chk"><input type="checkbox" name="pb" value="${b}"${bl.includes(b) ? ' checked' : ''}> ${b}</label>`).join('')}</div>
      <span class="mute">الصلاحيات</span>
      <div class="row"><label class="chk"><input type="checkbox" name="pi"${pm.inspect !== false ? ' checked' : ''}> الفحص والملاحظات</label><label class="chk"><input type="checkbox" name="pp"${pm.photos !== false ? ' checked' : ''}> رفع الصور</label></div>
      <div class="row"><label class="chk"><input type="checkbox" name="pa"${act ? ' checked' : ''}> الحساب مفعّل</label></div>
      <span class="mute">صلاحية مؤقتة (اختياري، فاضي = بدون حد)</span>
      <div class="row"><label class="fld grow"><span class="mute">من</span><input lang="en-GB" dir="ltr" type="date" name="pf" value="${fromV}"></label><label class="fld grow"><span class="mute">إلى</span><input lang="en-GB" dir="ltr" type="date" name="pe" value="${untilV}"></label></div>
      <button class="btn pri" data-a="psv" data-u="${esc(u.id)}">حفظ الصلاحيات</button>
    </div>`;
  };
  return header({ title: 'صلاحيات المستخدمين', sub: 'حدد البنايات والصلاحيات لكل فورمن', back: 'users' })
    + `<div class="wrap">${users.length ? users.map(card).join('') : '<div class="empty">ماكو فورمن للإدارة. فعّل حساب من صفحة الحسابات أول</div>'}</div>`;
}

function vUsers() {
  const us = Object.values(S.users).filter(u => !D.isEngEmail(u.email) && !u.invited).sort((a, b) => (a.role === 'pending' ? -1 : 1) - (b.role === 'pending' ? -1 : 1) || (b.at || 0) - (a.at || 0));
  const RL = { pending: ['بانتظار موافقتك', 'c-wn'], fore: ['فورمن مفعّل', 'c-ok'], blocked: ['موقوف', 'c-bad'], removed: ['محذوف · بياناته محفوظة', 'c-bad'] };
  return header({ title: 'الحسابات', sub: 'وافق على حسابات الفورمنية أو أوقفها', back: 'home' }) +
  `<div class="wrap"><div class="ck-tools"><button class="btn pri grow" data-a="shareApp">مشاركة رابط التطبيق</button><button class="btn grow" data-a="copyApp">نسخ الرابط</button></div>
  <div class="note c-p">ارسل رابط التطبيق للفورمن. يسوي حساب بإيميله، ويأكد الإيميل من رسالة التحقق، ويطلع هنا حتى توافق عليه.</div>
  ${viewerBlock()}
  <div class="h2"><h2>الفورمنية</h2></div>
  ${us.length ? us.map(u => { const r = RL[u.removed ? 'removed' : u.role] || RL.pending; return `<div class="card"><div class="row"><b class="grow">${esc(u.name || 'بدون اسم')}</b><span class="chip ${r[1]}">${r[0]}</span></div><span class="mute lat">${esc(u.email)}</span>
    <div class="row">${u.role === 'fore' ? `<button class="btn" data-a="pview" data-u="${esc(u.id)}">الصلاحيات</button>` : ''}${u.role !== 'fore' ? `<button class="btn ok grow" data-a="role" data-u="${esc(u.id)}" data-r="fore">تفعيل كفورمن</button>` : ''}${u.role !== 'viewer' ? `<button class="btn grow" data-a="role" data-u="${esc(u.id)}" data-r="viewer">تفعيل كزائر</button>` : ''}${u.role === 'fore' ? `<button class="btn bad grow" data-a="role" data-u="${esc(u.id)}" data-r="blocked">إيقاف</button>` : ''}${u.role !== 'pending' && !u.removed ? `<button class="btn bad grow" data-a="uremove" data-u="${esc(u.id)}">حذف الفورمن</button>` : ''}</div></div>`; }).join('') : '<div class="empty">لسه ماكو حسابات</div>'}</div>`;
}

/* ---------- الزوار (Viewer) ---------- */
const viewerTotal = () => B.length * FL * AP * ITEMS.length;
const viewSeen = (apt, it) => !!S.myViews[D.viewId(S.uid, apt, it)];
const fmtDT = t => t ? new Date(t).toLocaleString('ar-IQ') : 'ما في';
// تسجيل المشاهدة: مرة واحدة لكل بند، وكل فتح بعدها يرفع العداد ويحدّث آخر وقت
function trackView(apt, it) {
  if (S.role !== 'viewer' || !S.uid) return;
  const now = Date.now(), k = apt + '|' + it; S._vt = S._vt || {};
  if (S._vt[k] && now - S._vt[k] < 3000) return; // يمنع التكرار من نقرات متتالية
  S._vt[k] = now;
  const sec = SECS.find(sc => sc.items.some(x => x.id === it)) || {}, item = IT[it] || {};
  D.recordView({ uid: S.uid, name: (S.me && S.me.name) || S.email, apt, aptLbl: lbl(apt), sec: sec.id || '', secAr: sec.ar || '', it, itAr: item.ar || '', first: now, last: now })
    .catch(() => toast('ما انسجلت المشاهدة، تأكد من الإنترنت'));
}
function vVHome() {
  const mine = Object.values(S.myViews).filter(v => v.uid === S.uid);
  const total = viewerTotal(), uniq = mine.length, pct = total ? Math.round(uniq / total * 100) : 0;
  const last = mine.reduce((m, v) => Math.max(m, v.last || 0), 0);
  return header({ title: 'أهلاً ' + esc((S.me && S.me.name) || ''), sub: 'زائر · عرض فقط', right: `<button class="ib" data-a="menu" aria-label="القائمة" data-tip="تسجيل الخروج">${ic.menu}</button>` }) +
  `<div class="wrap">${staleNote()}
  <div class="tiles"><div class="tile"><b style="color:var(--p2)">${pct}%</b><span>نسبة المشاهدة</span></div><div class="tile"><b>${uniq}</b><span>بند شفته</span></div><div class="tile"><b>${Math.max(0, total - uniq)}</b><span>ما شفته</span></div></div>
  <div class="note c-p">${ic.lock} صلاحيتك عرض فقط. ما تكدر تعدّل أو تعتمد أو تضيف ملاحظات. كل بند تفتحه يتسجل باسمك.</div>
  <div class="h2"><h2>البنايات</h2></div>
  <button class="btn pri" data-a="go" data-n="blds">عرض البنايات</button>
  ${last ? `<span class="mute lat">آخر مشاهدة: ${esc(fmtDT(last))}</span>` : ''}</div>`;
}
function vVMon() {
  const vs = Object.values(S.users).filter(u => u.invited), total = viewerTotal();
  const byUid = {}; Object.values(S.views).forEach(v => { (byUid[v.uid] = byUid[v.uid] || []).push(v); });
  return header({ title: 'متابعة الزوار', sub: 'نسبة المشاهدة لكل زائر', back: 'users' }) +
  `<div class="wrap">${vs.length ? '' : '<div class="empty">ما في زوار بعد. أضف زائر من صفحة الحسابات.</div>'}
  ${vs.map(u => {
    const list = (byUid[u.id] || []).slice().sort((a, b) => (b.last || 0) - (a.last || 0));
    const uniq = list.length, cnt = list.reduce((n, v) => n + (v.count || 1), 0), pct = total ? Math.round(uniq / total * 100) : 0;
    const apts = new Set(list.map(v => v.apt)).size, secs = new Set(list.map(v => v.sec)).size;
    const st = u.removed ? ['محذوف · سجله محفوظ', 'c-bad'] : u.active === false ? ['موقوف', 'c-bad'] : ['مفعّل', 'c-ok'];
    return `<div class="card"><div class="row"><b class="grow">${esc(u.name || '')}</b><span class="chip ${st[1]}">${st[0]}</span></div>
    <span class="mute lat">${esc(u.email || '')}</span>
    <div class="tiles"><div class="tile"><b style="color:var(--p2)">${pct}%</b><span>نسبة المشاهدة</span></div><div class="tile"><b>${uniq}</b><span>بند مشاهد</span></div><div class="tile"><b>${Math.max(0, total - uniq)}</b><span>لم يشاهد</span></div></div>
    <span class="mute lat">إجمالي المشاهدات: ${cnt} · شقق: ${apts} · أقسام: ${secs} · آخر نشاط: ${esc(fmtDT(list[0] && list[0].last))}</span>
    <details class="vh"><summary class="btn">سجل المشاهدات (${list.length})</summary>
    ${list.slice(0, 300).map(v => `<div class="note col"><b>${esc(v.aptLbl || lbl(v.apt))} · ${esc(v.itAr || '')}</b><span class="mute lat">${esc(v.secAr || '')} · أول: ${esc(fmtDT(v.first || v.last))} · آخر: ${esc(fmtDT(v.last))} · عدد المرات: ${v.count || 1}</span></div>`).join('')}
    </details></div>`; }).join('')}</div>`;
}
function viewerBlock(us) {
  const invs = Object.values(S.invites).filter(i => !Object.values(S.users).some(u => (u.email || '').toLowerCase() === (i.email || '').toLowerCase()));
  const vws = Object.values(S.users).filter(u => u.invited);
  return `<div class="h2"><h2>الزوار</h2></div>
  <div class="note c-p">الزائر يسجل حسابه بنفسه، ويظهر في قائمة الحسابات بانتظار الموافقة. فعّله من هناك كزائر.</div>
  ${invs.map(i => `<div class="card"><div class="row"><b class="grow">${esc(i.name || '')}</b><span class="chip c-wn">بانتظار التسجيل</span></div><span class="mute lat">${esc(i.email)}</span><div class="row"><button class="btn bad grow" data-a="vInvDel" data-e="${esc(i.email)}">حذف الدعوة</button></div></div>`).join('')}
  ${vws.map(u => { const off = u.removed || u.active === false; return `<div class="card"><div class="row"><b class="grow">${esc(u.name || '')}</b><span class="chip ${u.removed ? 'c-bad' : off ? 'c-bad' : 'c-ok'}">${u.removed ? 'محذوف · سجله محفوظ' : off ? 'موقوف' : 'زائر مفعّل'}</span></div><span class="mute lat">${esc(u.email || '')}</span>
    <div class="row">${u.removed ? '' : off ? `<button class="btn ok grow" data-a="vEnable" data-u="${esc(u.id)}">تفعيل</button>` : `<button class="btn grow" data-a="vDisable" data-u="${esc(u.id)}">إيقاف</button>`}${u.removed ? '' : `<button class="btn bad grow" data-a="vDel" data-u="${esc(u.id)}" data-e="${esc(u.email || '')}">حذف</button>`}${u.removed ? '' : `<button class="btn grow" data-a="role" data-u="${esc(u.id)}" data-r="fore">تحويل لفورمن</button>`}</div></div>`; }).join('')}
  <button class="btn" data-a="go" data-n="vmon">متابعة الزوار والمشاهدات</button>`;
}

/* ---------- شاشات الفورمن ---------- */
function vFHome() {
  const mine = mySubs(), back = mine.filter(s => (s.rv || {}).status === 'back'), wait = mine.filter(s => !s.rv).length, okd = mine.filter(s => (s.rv || {}).status === 'ok').length;
  return header({ title: 'أهلاً ' + esc((S.me && S.me.name) || ''), sub: 'فورمن · استلام ورفع صور فقط', right: `<button class="ib" data-a="menu" aria-label="القائمة" data-tip="المساعدة وتسجيل الخروج">${ic.menu}</button>` }) +
  `<div class="wrap">${staleNote()}
  <div class="tiles"><div class="tile"><b>${wait}</b><span>بانتظار المهندس</span></div><div class="tile"><b style="color:var(--ok)">${okd}</b><span>معتمدة</span></div><div class="tile"><b style="color:var(--bad)">${back.length}</b><span>مُرجعة للتصحيح</span></div></div>
  ${back.map(s => `<button class="note c-bad col" data-a="apt" data-id="${esc(s.apt)}"><b>${esc(lbl(s.apt))} · ${esc(IT[s.it] ? IT[s.it].ar : '')} · أرجعها المهندس</b><span style="font-size:12px">${s.rv.note ? esc(s.rv.note) : ''}</span></button>`).join('')}
  <div class="h2"><h2>البنايات</h2></div>
  <button class="btn pri" data-a="go" data-n="blds">عرض البنايات</button>
  <button class="btn" data-a="go" data-n="fsum">الملخص العملي</button>
  <div class="note c-p">${ic.lock} تكدر تفحص البنود وترفع صور الملاحظات. التعديل والاعتماد من صلاحية المهندس.</div></div>`;
}
const draftOf = id => S.draft[id] || (S.draft[id] = {});
function vFApt() {
  const id = S.v.apt, inf = aptInfo(id), d = draftOf(id);
  const pendKey = new Set(mySubs().filter(s => s.apt === id && !s.rv).map(s => s.it));
  const backSub = {};
  mySubs().filter(s => s.apt === id && (s.rv || {}).status === 'back').sort((a, b) => (a.at || 0) - (b.at || 0)).forEach(s => { backSub[s.it] = s; });
  const isChecked = x => !!(inf.res[x.id] || pendKey.has(x.id) || d[x.id]);
  const nDraft = Object.keys(d).length;
  const checked = inf.done, remaining = TOTAL - checked, pct = Math.round(checked / TOTAL * 100);
  const bad = Object.values(d).filter(x => x.v === 'fail' && (!x.text || !(x.photos || []).length)).length;
  const canSend = nDraft > 0 && bad === 0 && !S.busy && !inf.approved;
  const secs = SECS.map((sec, si) => {
    const open = S.v.open === si, secChecked = sec.items.filter(isChecked).length;
    const rows = open ? sec.items.map(x => {
      const ev = inf.res[x.id], dv = d[x.id], br = backSub[x.id]; let right;
      if (inf.approved) right = `<span class="lock">${ic.lock}مستلمة</span>`;
      else if (pendKey.has(x.id)) right = `<span class="lock">${ic.lock}مُرسل</span>`;
      else if (ev === 'ok') right = `<span class="lock">${ic.lock}معتمد مطابق</span>`;
      else right = `<button class="yn y ${dv && dv.v === 'ok' ? 'on' : ''}" data-a="fok" data-it="${x.id}" aria-label="مطابق">${ic.yes}</button><button class="yn n ${dv && dv.v === 'fail' ? 'on' : ''}" data-a="ffail" data-it="${x.id}" aria-label="غير مطابق">${ic.no}</button>`;
      const rej = br && !pendKey.has(x.id) && ev !== 'ok' && !inf.approved && !dv
        ? `<div class="note c-bad col"><b>مرفوض من المهندس</b><span>${br.rv.note ? esc(br.rv.note) : 'بدون سبب مكتوب'}</span><span style="font-size:12px">أعد الفحص وأرسل صور جديدة للبند</span></div>` : '';
      return `<div class="it"><div class="row"><span class="t grow">${x.ar} <span class="mute">${x.en}</span></span>${right}</div>${rej}${ev === 'fail' ? `<span class="chip c-wn" style="align-self:flex-start">عليها ملاحظة عند المهندس</span>` : ''}${dv && dv.v === 'fail' ? `<div class="note c-wn col"><span>${esc(dv.text)}</span>${thumbs(dv.photos)}</div>` : ''}</div>`;
    }).join('') : '';
    return `<div class="acc"><button class="acch" data-a="open" data-si="${si}" aria-expanded="${open}"><span class="grow" style="font-weight:700">${si + 1} · ${sec.ar}</span><span class="chip c-pend">مفحوص ${secChecked} / ${sec.items.length}</span></button>${rows}</div>`;
  }).join('');
  const legend = `<div class="note c-p" style="font-size:12px"><b>✓ مطابق</b>: البند سليم ولا يحتاج ملاحظة.<br><b>✕ غير مطابق</b>: يفتح نموذج الملاحظة، وفيه إلزامي وصف وصورة أو فيديو.<br>${ic.lock} البنود المرسلة والمعتمدة للقراءة فقط، وتعديلها من صلاحية المهندس.</div>`;
  const progress = `<div class="card" style="padding:12px 14px;gap:8px"><div class="row"><b class="grow">التقدم</b><span class="mute">${pct}%</span></div><div class="pbar"><span style="width:${pct}%"></span></div><div class="row mute" style="font-size:12px;justify-content:space-between"><span>مكتملة ومعتمدة ${checked} من ${TOTAL}</span><span>متبقية ${remaining}</span><span>ملاحظات مفتوحة ${inf.open}</span></div></div>`;
  const hint = bad ? `<span class="mute" style="text-align:center;font-size:11px;color:var(--bad)">فيه ${bad} بند غير مطابق بدون وصف أو صورة، كمّلها قبل الإرسال</span>` : '';
  return '<div class="bld-stick">' + header({ title: `استلام الشقة ${esc(id.split('-')[2] || '')}`, sub: esc(id.replace(/^(C\d)-(\d+)-(\d)$/, 'البناية $1 · الطابق $2')), back: 'bldg', right: `<span class="chip ${ST[inf.status][1]}">${ST[inf.status][0]}</span>` }) + '</div>' +
  `<div class="wrap" style="padding-bottom:210px">${staleNote()}${legend}${progress}${secs}</div>
  <div class="foot"><div class="row" style="justify-content:space-between;font-size:12px"><span>مكتملة ${checked} من ${TOTAL}</span><span>متبقي ${remaining}</span></div>
  <button class="btn pri" data-a="fsend" ${canSend ? '' : 'disabled'}>${S.busy ? 'جاري الإرسال…' : nDraft ? 'إرسال ' + nDraft + ' بند للمهندس' : 'أشّر البنود حتى ترسلها'}</button>${hint}<span class="mute" style="text-align:center;font-size:11px">المسودة تنحفظ بالموبايل تلقائياً، والإرسال يوصل للمهندس أول ما يرجع الإنترنت</span></div>`;
}
function vFSum() {
  const bl = myBuildings(), mine = mySubs();
  if (!bl.length) return header({ title: 'ملخص عملي', sub: 'بناياتك', back: 'fhome' }) + `<div class="wrap"><div class="empty">ما عندك بنايات مفعّلة حالياً</div></div>`;
  const rows = [];
  for (const b of bl) for (let f = 0; f < FL; f++) for (let a = 1; a <= AP; a++) {
    const id = b + '-' + f + '-' + a, inf = aptInfo(id);
    const back = mine.filter(s => s.apt === id && (s.rv || {}).status === 'back').length;
    const waitN = mine.filter(s => s.apt === id && !s.rv).length;
    const dr = Object.keys(S.draft[id] || {}).length;
    if (back || waitN || inf.open || dr) rows.push({ id, inf, back, waitN, dr });
  }
  rows.sort((a, b) => (b.back - a.back) || (b.inf.open - a.inf.open) || (b.waitN - a.waitN));
  const sum = k => rows.reduce((t, r) => t + r[k], 0);
  const tiles = `<div class="tiles"><div class="tile"><b>${rows.length}</b><span>شقق تحتاج متابعة</span></div><div class="tile"><b style="color:var(--bad)">${sum('back')}</b><span>أعمال مرفوضة</span></div><div class="tile"><b style="color:var(--wn)">${sum('waitN')}</b><span>بانتظار المهندس</span></div></div>`;
  const per = bl.map(b => { const x = bInfo(b); return `<button class="card" data-a="bldg" data-b="${b}" style="text-align:right;cursor:pointer"><div class="row"><b class="grow">البناية ${b}</b><span class="chip c-ok">مكتملة ${x.done}</span><span class="chip c-ready">جاهزة ${x.ready}</span></div><div class="row" style="font-size:12px"><span class="chip c-wn">بانتظار الإصلاح ${x.snag}</span><span class="chip c-pend">بانتظار الفحص ${x.pend}</span></div></button>`; }).join('');
  const list = rows.map(r => `<button class="card" data-a="apt" data-id="${esc(r.id)}" style="text-align:right;cursor:pointer"><div class="row"><b class="grow">${esc(lbl(r.id))}</b><span class="chip ${ST[r.inf.status][1]}">${ST[r.inf.status][0]}</span></div><div class="row" style="font-size:12px">${r.back ? `<span class="chip c-bad">مرفوض ${r.back}</span>` : ''}${r.waitN ? `<span class="chip c-wn">بانتظار المهندس ${r.waitN}</span>` : ''}${r.inf.open ? `<span class="chip c-bad">ملاحظات مفتوحة ${r.inf.open}</span>` : ''}${r.dr ? `<span class="chip c-pend">مسودة ${r.dr} بند</span>` : ''}</div></button>`).join('');
  return header({ title: 'ملخص عملي', sub: 'شقق ومهام وملاحظات بنايات نطاقك', back: 'fhome' }) +
  `<div class="wrap">${tiles}<div class="h2">البنايات</div>${per}<div class="h2">شقق تحتاج متابعة</div>${list || '<div class="empty">ما فيه شي معلّق</div>'}</div>`;
}
function vFSubs() {
  const mine = mySubs().sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 100);
  return header({ title: 'إرسالاتي', sub: 'حالة كل بند أرسلته', back: 'fhome' }) + `<div class="wrap">${mine.length ? mine.map(s => { const r = s.rv; return `<div class="card"><div class="row"><button class="chip c-p" data-a="apt" data-id="${esc(s.apt)}">${esc(lbl(s.apt))}</button><b class="grow" style="font-size:13px">${esc(IT[s.it] ? IT[s.it].ar : '')}</b><span class="chip ${!r ? 'c-wn' : r.status === 'ok' ? 'c-ok' : 'c-bad'}">${!r ? 'بانتظار المهندس' : r.status === 'ok' ? 'معتمد' : 'مُرجع'}</span></div><span style="font-size:13px">${s.v === 'ok' ? '✓ مطابق' : '✗ ملاحظة'}</span>${s.v === 'fail' ? `<span class="mute">${esc(s.text)}</span>${thumbs(s.photos)}` : ''}${r && r.note ? `<span class="note c-bad" style="font-size:12px">ملاحظة المهندس: ${esc(r.note)}</span>` : ''}<span class="mute" style="font-size:11px">${ago(s.at)}</span></div>`; }).join('') : '<div class="empty">لسه ما أرسلت شي</div>'}</div>`;
}

/* ---------- الدخول والحالات ---------- */
function vAuth() {
  const m = S.authMode;
  return `<div class="auth"><div class="lg">${logo}<div class="brand">EMPEROR</div><span class="mute">الاستلام النهائي · Emperor Hills</span></div>
  <form id="af" class="card" novalidate>
  <h1 style="margin:0;font-size:18px">${m === 'login' ? 'تسجيل الدخول' : m === 'reg' ? 'حساب جديد' : 'نسيت الرمز'}</h1>
  ${m === 'reg' ? '<label class="fld">الاسم<input name="name" autocomplete="name" required></label>' : ''}
  <label class="fld">الإيميل<input name="email" type="email" dir="ltr" autocomplete="email" required></label>
  ${m !== 'reset' ? `<label class="fld">الرمز<input name="pw" type="password" dir="ltr" autocomplete="${m === 'reg' ? 'new-password' : 'current-password'}" required minlength="6"></label>` : ''}
  <div class="err" id="aerr" role="alert"></div>
  <button class="btn pri" type="submit">${m === 'login' ? 'دخول' : m === 'reg' ? 'إنشاء الحساب' : 'إرسال رابط تغيير الرمز'}</button></form>
  <div class="row" style="justify-content:center">${m !== 'login' ? '<button class="lnk" data-a="am" data-m="login">عندي حساب</button>' : '<button class="lnk" data-a="am" data-m="reg">سوّي حساب جديد</button><button class="lnk" data-a="am" data-m="reset">نسيت الرمز</button>'}</div>
  <span class="mute" style="text-align:center">الفورمن يسوي حساب ويأكد إيميله من رسالة التحقق، والمهندس يوافق عليه من التطبيق. الزائر المدعو: سوّ حساب جديد بنفس الإيميل المدعو فيه، وأكّد الإيميل من رسالة التحقق، وبعدها يدخل مباشرة كزائر.</span></div>`;
}
const vMsg = (title, body, out) => `<div class="boot">${logo}<b style="font-size:17px">${title}</b><span class="mute" style="max-width:340px">${body}</span>${out ? '<button class="btn" data-a="logout">تسجيل خروج</button>' : ''}</div>`;

// يُربط عند بدء التطبيق بدالة تحميل الحساب (handleUser) حتى تقدر أزرار الشاشات تستدعيها
let reloadAccount = null;
// شاشة التحقق: الحساب ما يفتح شي قبل تأكيد الإيميل. النص يعكس نتيجة الإرسال الفعلية
function vVerify() {
  return `<div class="boot">${logo}<b style="font-size:17px">أكّد إيميلك أولاً</b><span class="mute" style="max-width:340px">${esc(verifySendMessage(D.verifySendState(), S.email))}</span><div class="row"><button class="btn pri grow" data-a="vfCheck">تحققت من بريدي</button><button class="btn grow" data-a="vfResend">أعد إرسال الرسالة</button></div><span id="vfmsg" class="mute" style="font-size:13px;max-width:340px;text-align:center"></span><button class="btn" data-a="logout">تسجيل خروج</button></div>`;
}
const setVfMsg = t => { const el = document.getElementById('vfmsg'); if (el) el.textContent = t; };
// شاشة فشل تحميل الحساب (مثلاً انقطاع الاتصال أثناء قراءة الملف): ما نخمّن الدور، نعرض إعادة المحاولة
function vLoadError() {
  return `<div class="boot">${logo}<b style="font-size:17px">تعذّر تحميل حسابك</b><span class="mute" style="max-width:340px">تأكد من الاتصال بالإنترنت ثم اضغط "أعد المحاولة". ما نقدر نحدد صلاحياتك بدون بيانات الحساب.</span><div class="row"><button class="btn pri grow" data-a="retryLoad">أعد المحاولة</button></div><button class="btn" data-a="logout">تسجيل خروج</button></div>`;
}

function render() {
  if (!D.configured) { app.innerHTML = vMsg('التطبيق يحتاج إعداد', 'افتح ملف config.js وحط إعدادات Firebase وإيميل المهندس. الشرح الكامل بملف README.'); return; }
  if (S.role === null) return;
  if (S.role === 'out') { app.innerHTML = vAuth(); return; }
  if (S.role === 'verify') { app.innerHTML = vVerify(); return; }
  if (S.role === 'loadError') { app.innerHTML = vLoadError(); return; }
  if (S.role === 'pending') { app.innerHTML = vMsg('بانتظار موافقة المهندس', 'انسوى حسابك. أول ما يوافق المهندس عليه، التطبيق ينفتح وحده.', true); return; }
  if (S.role === 'blocked') { app.innerHTML = vMsg('الحساب موقوف', 'راجع المهندس حتى يفعّل حسابك.', true); return; }
  if (S.role === 'viewer' && !VIEWER_VIEWS.includes(S.v.n)) S.v.n = 'vhome';
  const v = S.v.n;
  const map = { vhome: vVHome, vmon: vVMon, flr: vFloor, home: vHome, blds: vBlds, bldg: vBldg, sec: vSec, secS: () => vSecList('structures'), secF: () => vSecList('finish'), apt: S.role === 'fore' ? vFApt : vApt, snags: vSnags, review: vReview, rdet: vRevDet, users: vUsers, fhome: vFHome, fsubs: vFSubs, fsum: vFSum, prio: vPrio, pdet: vPdet, perms: vPerms };
  const y = window.scrollY;
  const showNav = S.role !== 'viewer' && ['home', 'fhome', 'blds'].includes(v);
  app.innerHTML = (map[v] || (S.role === 'fore' ? vFHome : S.role === 'viewer' ? vVHome : vHome))() + (showNav ? nav() : '');
  if (S.role === 'viewer') app.querySelectorAll('[data-a]').forEach(el => { if (VIEW_BLOCK.test(el.dataset.a)) el.remove(); });
  requestAnimationFrame(fitHome);
  if (S._keep) window.scrollTo(0, y);
  S._keep = false;
  hydrate(app);
}
function snapV() { return JSON.parse(JSON.stringify(S.v)); }
function keepY() { try { history.replaceState({ ...(history.state || {}), y: window.scrollY }, ''); } catch (e) {} }
function commitNav(rep) {
  try {
    const cur = history.state || {}, snap = snapV();
    if (cur.m) { history.replaceState({ ...cur, v: snap }, ''); return; }
    if (rep || (cur.v && JSON.stringify(cur.v) === JSON.stringify(snap))) { history.replaceState({ v: snap, y: cur.y || 0, i: cur.i || 0 }, ''); return; }
    history.pushState({ v: snap, y: 0, i: (cur.i || 0) + 1 }, '');
  } catch (e) {}
}
function go(n, keep, replace) { if (!keep) keepY(); S.v.n = n; S._keep = !!keep; render(); if (!keep) window.scrollTo(0, 0); commitNav(!!(keep || replace)); }
function goBack() { const s = history.state; if (s && s.i > 0 && !s.m) { history.back(); return true; } return false; }

/* ---------- النوافذ ---------- */
function openSheet(html, cls = '') {
  if (!document.body.classList.contains('lock')) { S.scrollY = window.scrollY; document.body.style.top = -S.scrollY + 'px'; document.body.classList.add('lock'); }
  sheet.innerHTML = `<div class="scrim" data-a="close"></div><div class="sh ${cls}" role="dialog" aria-modal="true">${html}</div>`;
  sheet.classList.add('show');
  hydrate(sheet);
  if (!(history.state && history.state.m)) { try { history.pushState({ ...(history.state || {}), m: 1 }, ''); } catch (e) {} }
}
function closeSheetUI() {
  sheet.classList.remove('show'); sheet.innerHTML = ''; S.sheet = null;
  if (document.body.classList.contains('lock')) { document.body.classList.remove('lock'); document.body.style.top = ''; window.scrollTo(0, S.scrollY || 0); }
}
function closeSheet(next) {
  const marked = !!(history.state && history.state.m);
  closeSheetUI();
  if (marked) { S._pop = typeof next === 'function' ? next : true; history.back(); }
  else if (typeof next === 'function') next();
}
/* ---------- عارض الصور (Image Viewer) ---------- */
const VW = { el: null, stage: null, track: null, count: null, reset: null, ids: [], idx: 0, open: false, pushed: false, Z: { s: 1, x: 0, y: 0 }, P: new Map(), g: null, lastTap: null, tapTimer: null, MAX: 5 };
const vwSW = () => VW.stage.clientWidth;
const vwSH = () => VW.stage.clientHeight;
const vwCur = () => { const sl = VW.track && VW.track.children[VW.idx]; return sl ? sl.firstChild : null; };
function vwBuild() {
  if (VW.el) return;
  const el = document.createElement('div');
  el.id = 'viewer';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'عارض الصور');
  el.innerHTML = '<div class="vw-top"><button class="vw-btn" data-v="close" aria-label="إغلاق">✕</button><span class="vw-count"></span><button class="vw-btn" data-v="reset" aria-label="إعادة الحجم الأصلي">⤺</button><button class="vw-btn" data-v="fs" aria-label="ملء الشاشة">⛶</button></div><div class="vw-stage"><div class="vw-track"></div></div>';
  document.body.appendChild(el);
  VW.el = el; VW.stage = el.querySelector('.vw-stage'); VW.track = el.querySelector('.vw-track');
  VW.count = el.querySelector('.vw-count'); VW.reset = el.querySelector('[data-v=reset]');
  el.querySelector('.vw-top').addEventListener('click', e => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    if (b.dataset.v === 'close') vwClose();
    else if (b.dataset.v === 'reset') vwResetZoom();
    else if (b.dataset.v === 'fs') vwFullscreen();
  });
  const st = VW.stage;
  st.addEventListener('pointerdown', vwDown);
  st.addEventListener('pointermove', vwMove);
  st.addEventListener('pointerup', vwUp);
  st.addEventListener('pointercancel', vwUp);
  st.addEventListener('contextmenu', e => e.preventDefault());
  st.addEventListener('wheel', e => {
    if (!VW.open) return;
    e.preventDefault();
    const r = st.getBoundingClientRect(), f = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    vwZoomAt(Math.min(VW.MAX, Math.max(1, VW.Z.s * f)), e.clientX - r.left, e.clientY - r.top);
    vwApply(false);
  }, { passive: false });
}
function vwFit(img) {
  const nw = img.naturalWidth, nh = img.naturalHeight; if (!nw || !nh) return;
  const W = vwSW(), H = vwSH(), r = nw / nh;
  const fw = Math.min(W, H * r), fh = fw / r;
  img.style.width = fw + 'px'; img.style.height = fh + 'px';
  img.style.left = ((W - fw) / 2) + 'px'; img.style.top = ((H - fh) / 2) + 'px';
}
function vwApply(anim) {
  const img = vwCur(), z = VW.Z;
  if (img) { img.style.transition = anim ? 'transform .24s ease-out' : 'none'; img.style.transform = `translate3d(${z.x}px,${z.y}px,0) scale(${z.s})`; }
  if (VW.reset) VW.reset.disabled = z.s <= 1.01;
}
function vwClamp() {
  const z = VW.Z;
  if (z.s <= 1.01) { z.s = 1; z.x = 0; z.y = 0; return; }
  const img = vwCur(); if (!img) return;
  const fw = parseFloat(img.style.width) || 0, fh = parseFloat(img.style.height) || 0;
  const mx = Math.max(0, (fw * z.s - vwSW()) / 2), my = Math.max(0, (fh * z.s - vwSH()) / 2);
  z.x = Math.min(mx, Math.max(-mx, z.x)); z.y = Math.min(my, Math.max(-my, z.y));
}
function vwZoomAt(s1, px, py) {
  const cx = vwSW() / 2, cy = vwSH() / 2, s0 = VW.Z.s, ax = px - cx, ay = py - cy;
  VW.Z.x = ax - (ax - VW.Z.x) * (s1 / s0);
  VW.Z.y = ay - (ay - VW.Z.y) * (s1 / s0);
  VW.Z.s = s1; vwClamp();
}
function vwResetZoom() { VW.Z = { s: 1, x: 0, y: 0 }; vwApply(true); }
function vwSnapTrack() { VW.track.style.transition = 'transform .26s ease-out'; VW.track.style.transform = `translate3d(${-VW.idx * vwSW()}px,0,0)`; VW.el.style.background = ''; }
function vwLoad(i) {
  const id = VW.ids[i], sl = VW.track.children[i]; if (!sl) return;
  const img = sl.firstChild; if (img.getAttribute('src')) return;
  if (S.photos[id]) { img.src = S.photos[id]; return; }
  D.getPhoto(id).then(d => {
    if (!okImg(d)) return; S.photos[id] = d;
    if (VW.open && VW.track.contains(img) && !img.getAttribute('src')) img.src = d;
  }).catch(() => {});
}
function vwNear() {
  [...VW.track.children].forEach((sl, i) => {
    const img = sl.firstChild;
    if (Math.abs(i - VW.idx) <= 1) vwLoad(i);
    else if (img.getAttribute('src')) img.removeAttribute('src');
  });
}
function vwGoto(i, anim) {
  const n = VW.ids.length; if (!n) return;
  const old = vwCur(); if (old) { old.style.transform = ''; old.style.transition = ''; }
  VW.idx = Math.max(0, Math.min(n - 1, i));
  VW.Z = { s: 1, x: 0, y: 0 };
  VW.count.textContent = `${VW.idx + 1} / ${n}`;
  VW.track.style.transition = anim ? 'transform .26s ease-out' : 'none';
  VW.track.style.transform = `translate3d(${-VW.idx * vwSW()}px,0,0)`;
  VW.el.style.background = '';
  vwNear(); vwApply(false);
}
function vwRelayout() {
  requestAnimationFrame(() => {
    if (!VW.open) return;
    VW.track.querySelectorAll('.vw-img').forEach(img => vwFit(img));
    VW.track.style.transition = 'none';
    VW.track.style.transform = `translate3d(${-VW.idx * vwSW()}px,0,0)`;
    vwClamp(); vwApply(false);
  });
}
function vwPt(e) { const r = VW.stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
function vwDown(e) {
  if (!VW.open) return;
  VW.stage.setPointerCapture(e.pointerId);
  VW.P.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (VW.P.size === 1) {
    VW.g = { t: Date.now(), moved: 0, lastT: Date.now(), vx: 0, dragX: 0, dragY: 0, axis: null, multi: false, pinch: null };
    VW.track.style.transition = 'none';
  } else if (VW.P.size === 2 && VW.g) {
    const [a, b] = [...VW.P.values()], r = VW.stage.getBoundingClientRect();
    const mx = (a.x + b.x) / 2 - r.left - vwSW() / 2, my = (a.y + b.y) / 2 - r.top - vwSH() / 2;
    VW.g.multi = true; VW.g.dragX = 0; VW.g.dragY = 0;
    VW.g.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: VW.Z.s, ax: (mx - VW.Z.x) / VW.Z.s, ay: (my - VW.Z.y) / VW.Z.s };
    vwSnapTrack();
  }
}
function vwMove(e) {
  const p = VW.P.get(e.pointerId), g = VW.g; if (!VW.open || !p || !g) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (g.multi) {
    if (VW.P.size < 2 || !g.pinch) return;
    const [a, b] = [...VW.P.values()], r = VW.stage.getBoundingClientRect(), pc = g.pinch;
    const mx = (a.x + b.x) / 2 - r.left - vwSW() / 2, my = (a.y + b.y) / 2 - r.top - vwSH() / 2;
    VW.Z.s = Math.min(VW.MAX, Math.max(1, pc.s0 * (Math.hypot(a.x - b.x, a.y - b.y) / pc.d0)));
    VW.Z.x = mx - pc.ax * VW.Z.s; VW.Z.y = my - pc.ay * VW.Z.s;
    vwClamp(); vwApply(false); return;
  }
  g.moved += Math.abs(dx) + Math.abs(dy);
  if (VW.Z.s > 1.01) { VW.Z.x += dx; VW.Z.y += dy; vwClamp(); vwApply(false); return; }
  const now = Date.now(); g.vx = dx / Math.max(1, now - g.lastT); g.lastT = now;
  g.dragX += dx; g.dragY += dy;
  if (!g.axis && (Math.abs(g.dragX) > 8 || Math.abs(g.dragY) > 8)) g.axis = Math.abs(g.dragY) > Math.abs(g.dragX) ? 'y' : 'x';
  const W = vwSW();
  if (g.axis === 'y') {
    const down = Math.max(0, g.dragY);
    VW.track.style.transform = `translate3d(${-VW.idx * W}px,${down}px,0)`;
    VW.el.style.background = `rgba(0,0,0,${Math.max(0.25, 1 - down / 400)})`;
  } else if (g.axis === 'x') {
    let d = g.dragX; const n = VW.ids.length;
    if ((VW.idx === 0 && d > 0) || (VW.idx === n - 1 && d < 0)) d *= 0.35;
    VW.track.style.transform = `translate3d(${-VW.idx * W + d}px,0,0)`;
  }
}
function vwUp(e) {
  if (!VW.P.has(e.pointerId)) return;
  VW.P.delete(e.pointerId);
  const g = VW.g; if (!VW.open || !g) return;
  if (VW.P.size >= 1) {
    if (g.multi) {
      // إصبع واحد متبقٍ: نكمل كسحب عادي بدون قفزة
      g.multi = false; g.moved = 99; g.dragX = 0; g.dragY = 0; g.axis = null; g.lastT = Date.now(); g.pinch = null;
      if (VW.Z.s <= 1.01) vwResetZoom(); else vwApply(false);
    }
    return;
  }
  VW.g = null;
  if (g.multi) { if (VW.Z.s <= 1.01) vwResetZoom(); else { vwClamp(); vwApply(true); } return; }
  const pt = vwPt(e);
  if (g.moved < 14 && Date.now() - g.t < 350) { vwTap(pt.x, pt.y); return; }
  if (VW.Z.s > 1.01) { vwClamp(); vwApply(true); return; }
  if (g.axis === 'y') {
    if (g.dragY > 110) { vwClose(); return; }
    vwSnapTrack(); return;
  }
  const W = vwSW(), d = g.dragX, n = VW.ids.length; let next = VW.idx;
  if ((d < -W * 0.2 || (g.vx < -0.5 && d < -20)) && VW.idx < n - 1) next = VW.idx + 1;
  else if ((d > W * 0.2 || (g.vx > 0.5 && d > 20)) && VW.idx > 0) next = VW.idx - 1;
  vwGoto(next, true);
}
function vwTap(px, py) {
  const now = Date.now();
  if (VW.lastTap && now - VW.lastTap.t < 300 && Math.hypot(px - VW.lastTap.x, py - VW.lastTap.y) < 40) {
    clearTimeout(VW.tapTimer); VW.lastTap = null;
    if (VW.Z.s > 1.05) vwResetZoom(); else { vwZoomAt(2.5, px, py); vwApply(true); }
    return;
  }
  VW.lastTap = { t: now, x: px, y: py };
  clearTimeout(VW.tapTimer);
  VW.tapTimer = setTimeout(() => { VW.lastTap = null; if (VW.open) { VW.el.classList.toggle('chromeless'); vwRelayout(); } }, 300);
}
function vwFullscreen() {
  const hide = !VW.el.classList.contains('chromeless');
  VW.el.classList.toggle('chromeless', hide);
  try {
    if (hide && !document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    else if (!hide && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  } catch (e) {}
  vwRelayout();
}
function openViewer(ids, start) {
  vwBuild();
  const wasOpen = VW.open;
  VW.ids = ids.slice(); VW.open = true; VW.P.clear(); VW.g = null;
  VW.track.innerHTML = '';
  VW.ids.forEach((id, i) => {
    const sl = document.createElement('div'); sl.className = 'vw-slide'; sl.style.left = (i * 100) + '%';
    const img = document.createElement('img'); img.className = 'vw-img'; img.alt = 'صورة مرفقة ' + (i + 1); img.draggable = false;
    img.addEventListener('load', () => { vwFit(img); if (VW.open && VW.track.children[VW.idx] === sl) vwApply(false); });
    sl.appendChild(img); VW.track.appendChild(sl);
  });
  VW.el.classList.add('show'); VW.el.classList.remove('chromeless');
  if (!wasOpen) { try { history.pushState({ ...(history.state || {}), vw: 1 }, ''); VW.pushed = true; } catch (e) { VW.pushed = false; } }
  vwGoto(start, false);
}
function vwClose(fromPop) {
  if (!VW.open) return;
  VW.open = false;
  VW.el.classList.remove('show', 'chromeless'); VW.el.style.background = '';
  VW.track.innerHTML = ''; VW.ids = []; VW.P.clear(); VW.g = null; VW.lastTap = null;
  clearTimeout(VW.tapTimer);
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  const pushed = VW.pushed; VW.pushed = false;
  if (!fromPop && pushed) { S._pop = () => {}; history.back(); }
}
document.addEventListener('keydown', e => {
  if (!VW.open) return;
  if (e.key === 'Escape') vwClose();
  else if (e.key === 'ArrowLeft') vwGoto(VW.idx + 1, true);
  else if (e.key === 'ArrowRight') vwGoto(VW.idx - 1, true);
});
window.addEventListener('resize', () => { if (VW.open) vwRelayout(); });
function noteSheet(title, sub, needPhoto, onSave, initial, prio) {
  S.sheet = { photos: [], uploading: 0, needPhoto, onSave, pri: false };
  const pick = prio ? `<div class="seg"><button type="button" class="on" data-a="ptype" data-v="n">ملاحظة عادية</button><button type="button" data-a="ptype" data-v="p">ملاحظة أولوية</button></div><div id="pfields" class="col" style="display:none;gap:10px"><label class="fld">الموعد النهائي للمعالجة <span class="dh">(يوم / شهر / سنة)</span><input lang="en-GB" dir="ltr" type="datetime-local" id="due"></label><label class="fld">موعد التذكير <span class="dh">(يوم / شهر / سنة)</span><input lang="en-GB" dir="ltr" type="datetime-local" id="remind"></label></div>` : '';
  openSheet(`<h3>${title}</h3><span class="mute">${sub}</span>${pick}<label class="mute" for="nt">وصف الملاحظة</label><textarea id="nt" placeholder="شنو المشكلة ووين بالضبط">${esc(initial || '')}</textarea>
  <span class="mute">المرفقات (كل صورة أو فيديو يرتبط بهذه الملاحظة فقط)</span><div class="thumbs" id="ph"></div>
  <div class="row"><label class="upl">${ic.list}إضافة صورة<input type="file" accept="image/*" multiple data-up="1"></label><label class="upl">${ic.cam}كاميرا<input type="file" accept="image/*" capture="environment" data-up="1"></label></div>
  <div class="row acts"><button class="btn pri grow" data-a="ssave">حفظ</button><button class="btn" data-a="close">إلغاء</button></div>`);
}
function drawPh() { const el = document.getElementById('ph'); if (!el || !S.sheet) return; el.innerHTML = S.sheet.photos.map((x, i) => { const src = S.photos[x] || ''; const media = src.startsWith('data:video') ? `<video src="${src}" muted playsinline></video>` : `<img src="${src}" alt="مرفق">`; return `<div class="mprev">${media}<button type="button" class="mdel" data-a="mdel" data-i="${i}" aria-label="حذف المرفق">×</button></div>`; }).join('') + (S.sheet.uploading ? `<span class="mute">جاري التجهيز (${S.sheet.uploading})…</span>` : ''); }
async function toDataUrl(file, max, q) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
async function readFileUrl(f) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); }); }
// يحوّل رابط blob محلي إلى Base64 (يلزم لـ jsPDF)
async function blobUrlToDataUrl(u) { const b = await (await fetch(u)).blob(); return readFileUrl(b); }
// الصورة الأصلية تُرفع كما هي إن كانت JPEG/PNG/WebP وحجمها حتى 8 ميغابايت (الحد في Worker)
const ORIG_TYPES = ['image/jpeg', 'image/png', 'image/webp'], ORIG_MAX = 8 * 1024 * 1024, DISP_MAX = 1024 * 1024;
// يرسم الصورة على canvas بأبعاد أقصى محددة ويعيدها Blob (JPEG)
async function toBlob(file, max, q) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', q));
}
// معرّف طلب واحد لكل صورة، وتعيد استخدامه في إعادة المحاولة حتى لا تتكرر الصورة
function newRequestId() { return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9]/g, ''); }
sheet.addEventListener('change', async e => {
  const inp = e.target.closest('[data-up]'); if (!inp || !S.sheet) return;
  const files = [...inp.files]; inp.value = '';
  for (const f of files) {
    S.sheet.uploading++; drawPh();
    try {
      if (f.type.startsWith('video/')) {
        // الفيديو يبقى في Firestore كما هو
        if (f.size > 600000) throw new Error('video-big');
        const d = await readFileUrl(f);
        if (!okVid(d)) throw new Error('video-type');
        const id = await D.addPhoto(d, S.uid, String(S.v.apt || '').split('-')[0]); S.photos[id] = d; if (S.sheet) S.sheet.photos.push(id);
      } else {
        // الصورة: الأصل والنسخة المعروضة إلى R2 عبر Worker
        const apt = String(S.v.apt || '').split('-');
        const orig = ORIG_TYPES.includes(f.type) && f.size <= ORIG_MAX ? f : await toBlob(f, 1e6, 0.92);
        if (orig.size > ORIG_MAX) throw new Error('orig-big');
        let disp = await toBlob(f, 1280, 0.7); if (disp.size > 900000) disp = await toBlob(f, 900, 0.6);
        if (disp.size > DISP_MAX) throw new Error('big');
        const res = await D.uploadPhotoR2(orig, disp, { building: apt[0] || S.v.b || '', floor: Number(apt[1]) || 0, apt: Number(apt[2]) || 0, section: '', noteId: '', requestId: newRequestId() });
        S.photos[res.id] = URL.createObjectURL(disp); if (S.sheet && !S.sheet.photos.includes(res.id)) S.sheet.photos.push(res.id);
      }
    } catch (err) {
      console.error(err);
      // رمز التشخيص يظهر للمهندس فقط: اسم المرحلة (من Worker) أو نوع الخطأ، ورمز الحالة إن وُجد
      const diag = err.stage ? ` [${err.stage}${err.status ? ' ' + err.status : ''}]` : '';
      toast(err.message === 'video-big' ? 'الفيديو كبير (الحد 600 كيلوبايت). صوّر فيديو أقصر' : err.message === 'video-type' ? 'صيغة الفيديو غير مدعومة' : err.message === 'forbidden' ? 'ما عندك صلاحية رفع صور لهذا المبنى' : err.message === 'orig-big' ? 'الصورة كبيرة جداً (الحد 8 ميغابايت)' : 'ما انحفظ الملف، جرب ثاني' + (S.role === 'eng' ? diag : ''));
    }
    if (S.sheet) { S.sheet.uploading--; drawPh(); }
  }
});
function initSig() {
  const cv = document.getElementById('sig'); if (!cv) return;
  const ctx = cv.getContext('2d');
  ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#3B2667';
  let on = false;
  const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  cv.onpointerdown = e => { on = true; cv.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); };
  cv.onpointermove = e => {
    if (!on) return;
    const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke();
    if (S.sheet && !S.sheet.sigDrawn) { S.sheet.sigDrawn = true; const b = document.getElementById('sigbtn'); if (b) b.disabled = false; }
  };
  const end = () => { on = false; };
  cv.onpointerup = end; cv.onpointercancel = end;
}
sheet.addEventListener('click', async e => {
  const t = e.target.closest('[data-a]'); if (!t) return;
  const a = t.dataset.a;
  if (a === 'rpdf') { periodPdf(); return; }
  if (a === 'ptype') {
    S.sheet.pri = t.dataset.v === 'p';
    sheet.querySelectorAll('[data-a="ptype"]').forEach(b => b.classList.toggle('on', b === t));
    const pf = document.getElementById('pfields'); if (pf) pf.style.display = S.sheet.pri ? 'flex' : 'none';
    return;
  }
  if (a === 'psave') {
    const s = S.sheet; if (!s) return;
    if (s.uploading) { toast('انتظر حتى تكمل الصور'); return; }
    if (!s.photos.length) { toast('اختر صورة أولاً'); return; }
    const fn = s.onSave; closeSheet(() => fn(s.photos.slice())); return;
  }
  if (a === 'mdel') { S.sheet.photos.splice(+t.dataset.i, 1); drawPh(); return; }
  if (a === 'tosig') {
    const id = S.v.apt;
    if (aptReqs(id).length) { toast('تغيّرت حالة الشقة. راجع المتطلبات'); return; }
    S.sheet = { onSave: sig => { const at = now(), by = (S.me && S.me.name) || '', ref = refOf(id); saveApt(id, c => { c.approved = true; c.approvedAt = at; c.approvedBy = S.uid; c.approvedByName = by; c.approvedByEmail = S.email; c.approvalRef = ref; c.sig = sig; c.reportSnap = buildSnap(id, { at, by, email: S.email, ref, sig }); }); pdfAsk(id); } };
    openSheet(`<h3>توقيع المهندس</h3><span class="mute lat">${esc(lbl(id))} · ${esc(apLbl(id))}</span><span class="mute">${esc((S.me && S.me.name) || '')} · ${esc(S.email)} · ${fDT(now())}</span><div class="sigbox"><canvas id="sig" width="600" height="240"></canvas></div><div class="row"><button class="lnk" data-a="sigclr">مسح التوقيع</button></div><div class="row"><button class="btn pri grow" id="sigbtn" data-a="sigsave" disabled>اعتماد</button><button class="btn" data-a="close">إلغاء</button></div>`);
    initSig();
    return;
  }
  if (a === 'pdfs') { const id = S.pdfId, type = t.dataset.type; closeSheet(() => genPdf(id, type)); return; }
  if (a === 'close') return closeSheet();
  if (a === 'logout') { closeSheet(); return D.logout(); }
  if (a === 'ssave') {
    const s = S.sheet; if (!s) return;
    const text = (document.getElementById('nt').value || '').trim();
    if (!text) { toast('اكتب وصف الملاحظة'); return; }
    if (s.uploading) { toast('انتظر حتى تكمل الصور'); return; }
    if (s.needPhoto && !s.photos.length) { toast('صوّر الملاحظة أولاً'); return; }
    const extra = { pri: !!s.pri };
    if (s.pri) {
      const dv = document.getElementById('due').value;
      if (!dv) { toast('حدد الموعد النهائي للمعالجة'); return; }
      extra.due = new Date(dv).getTime();
      const rv = document.getElementById('remind').value;
      extra.remind = rv ? new Date(rv).getTime() : extra.due;
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    }
    const fn = s.onSave; closeSheet(() => fn(text, s.photos.slice(), extra));
  }
  if (a === 'cfm') { const fn = S.sheet && S.sheet.onSave; closeSheet(() => { if (fn) fn(); }); }
  if (a === 'rsave') { const fn = S.sheet && S.sheet.onSave; const text = (document.getElementById('nt').value || '').trim(); closeSheet(() => { if (fn) fn(text); }); }
  if (a === 'sigclr') {
    const cv = document.getElementById('sig'); if (cv) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
    if (S.sheet) S.sheet.sigDrawn = false;
    const b = document.getElementById('sigbtn'); if (b) b.disabled = true;
  }
  if (a === 'sigsave') {
    const s = S.sheet; const cv = document.getElementById('sig');
    if (!s || !s.sigDrawn || !cv) return;
    const data = cv.toDataURL('image/png'); const fn = s.onSave; closeSheet(() => fn(data));
  }
  // أي زر داخل النافذة غير المعرّف أعلاه (مثل حفظ قسم أو فقرة جديدة) يُمرَّر لجدول الأفعال الرئيسي
  // مع نفس قواعد الصلاحيات، وإلا يبقى الزر بلا تنفيذ
  const f = A[a]; if (!f) return;
  if (S.role === 'viewer' && VIEW_BLOCK.test(a)) { toast('عرض فقط · ما عندك صلاحية التعديل'); return; }
  if (ENG_ONLY.test(a) && S.role !== 'eng') return;
  f(t.dataset);
});
function confirmSheet(title, body, label, fn) {
  S.sheet = { onSave: fn };
  openSheet(`<h3>${title}</h3><span>${body}</span><div class="row"><button class="btn pri grow" data-a="cfm">${label}</button><button class="btn" data-a="close">إلغاء</button></div>`);
}

/* ---------- الكتابة ---------- */
function saveApt(id, mut) { const cur = clone(S.apts[id]); cur.res = cur.res || {}; mut(cur); cur.id = id; cur.building = String(id).split('-')[0]; cur.at = now(); cur.by = S.uid; S.apts = { ...S.apts, [id]: cur }; render(); D.setApt(id, cur).catch(fail); }
function saveSnag(s0) { const s = { ...s0, building: String(s0.apt || '').split('-')[0] }; S.snags = { ...S.snags, [s.id]: s }; render(); D.setSnag(s.id, s).catch(fail); }

// ---- حذف الصور: إعادة المحاولة وقائمة انتظار محلية ----
// الصور تُحذف مع الملاحظة، فإذا فشل حذفها تبقى معرّفاتها في قائمة الانتظار (معرّفات فقط، بدون أي محتوى) حتى تُعالج لاحقاً.
const PENDING_PHOTO_KEY = 'emperor-pending-photo-deletes';
let pendingPhotoBusy = false, pendingPhotoLast = 0;
function loadPendingPhotos() { try { return JSON.parse(localStorage.getItem(PENDING_PHOTO_KEY) || '[]'); } catch (e) { return []; } }
function savePendingPhotos(list) { try { localStorage.setItem(PENDING_PHOTO_KEY, JSON.stringify([...new Set(list)])); } catch (e) {} }
// الأخطاء الدائمة (ما عندك صلاحية، أو الخدمة لا تقبل الطلب) لا تُعاد. الأخطاء المؤقتة (شبكة، 5xx) تُعاد ثلاث مرات.
async function removePhotoWithRetry(pid, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await D.deletePhoto(pid); }
    catch (e) {
      last = e;
      if (/delete (401|403|405)$/.test(String(e && e.message))) throw e;
      await new Promise(r => setTimeout(r, 700 * (i + 1)));
    }
  }
  throw last;
}
// تعالج قائمة الانتظار مرة واحدة في الوقت، وتتجاوز الصور التي أصبحت مستخدمة (لا تُحذف) أو حُذفت سابقاً
async function processPendingPhotos(force) {
  if (pendingPhotoBusy || S.role !== 'eng') return;
  if (!force && Date.now() - pendingPhotoLast < 60000) return;
  let list = loadPendingPhotos();
  if (!list.length) return;
  pendingPhotoBusy = true; pendingPhotoLast = Date.now();
  try {
    for (const pid of [...list]) {
      try {
        const r = await removePhotoWithRetry(pid);
        if (r === 'deleted' || r === 'gone' || r === 'in_use') { list = list.filter(x => x !== pid); savePendingPhotos(list); }
        if (r === 'deleted' || r === 'gone') delete S.photos[pid];
      } catch (e) { /* يبقى في القائمة للمحاولة لاحقاً */ }
    }
  } finally { pendingPhotoBusy = false; }
}
function setRes(cur, it, v) { cur.res = cur.res || {}; cur.resAt = cur.resAt || {}; if (v) { cur.res[it] = v; cur.resAt[it] = now(); } else { delete cur.res[it]; delete cur.resAt[it]; } cur.approved = false; }
function closeItemSnags(apt, it) { for (const s of snagsOf(apt).filter(x => x.it === it && x.status !== 'closed')) saveSnag({ ...s, status: 'closed', closedAt: now(), closedBy: S.uid, closedByName: myName() }); }

/* ---------- الإجراءات ---------- */
const ENG_ONLY = /^(eok|efail|approve|unapprove|sfix|sopen|sclose|sdel|rok|rback|role|vInvDel|vEnable|vDisable|vDel|secApproveAll)$/;
// أفعال الكتابة اللي الزائر ما يكدر يستخدمها (الواجهة تخفيها، والمعالج يمنعها، والقواعد تمنعها بالسيرفر)
const VIEW_BLOCK = /^(ck[A-Za-z]+|eok|efail|approve|unapprove|sfix|sopen|sdel|sclose|rok|rback|fok|ffail|fsend|role|uremove|ni|cam|vInvDel|vEnable|vDisable|vDel|secApproveAll)$/;
const VIEWER_VIEWS = ['vhome', 'blds', 'bldg', 'flr', 'sec', 'apt', 'snags'];
const APP_URL = 'https://sigmasur7-sudo.github.io/emperor/';
function copyAppLink() {
  const fallback = () => {
    const ta = document.createElement('textarea'); ta.value = APP_URL; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove(); toast(ok ? 'تم نسخ الرابط' : 'انسخ الرابط يدوياً: ' + APP_URL);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(APP_URL).then(() => toast('تم نسخ الرابط'), fallback);
  else fallback();
}
// سجل التدقيق: كل إيقاف أو حذف أو تفعيل للحسابات يُسجَّل باسم المهندس
function auditUser(type, u) {
  D.addAudit({ type, user: u.id, userName: u.name || '', userEmail: u.email || '', by: S.uid, byName: myName(), email: S.email, at: now() }).catch(fail);
}
const A = {
  ckMenu: d => {
    const sec = CK.sections.find(x => x.id === d.s); if (!sec) return;
    openSheet(`<h3>${esc(sec.ar)}</h3><div class="ck-opts"><button class="ck-opt" data-a="ckAddItemOpen" data-s="${esc(sec.id)}">+ إضافة فقرة</button><button class="ck-opt" data-a="ckRenSec" data-s="${esc(sec.id)}">تعديل اسم القسم</button><button class="ck-opt bad" data-a="ckDelSec" data-s="${esc(sec.id)}">حذف القسم</button></div>`);
  },
  ckItemMenu: d => {
    const it = IT[d.i]; if (!it) return;
    openSheet(`<h3>${esc(it.ar)}</h3><div class="ck-opts"><button class="ck-opt" data-a="ckRenItem" data-i="${esc(d.i)}">تعديل اسم الفقرة</button><button class="ck-opt bad" data-a="ckDelItem" data-i="${esc(d.i)}">حذف الفقرة</button></div>`);
  },
  ckAddItemOpen: d => ckFormSheet('فقرة جديدة في القسم', '', 'إضافة', 'ckSaveNewItem', d.s),
  ckSaveNewItem: d => {
    const v = ckVal(); if (!v) return toast('اكتب اسم الفقرة');
    saveCk(c => { const s = c.sections.find(x => x.id === d.x); if (s) s.items.push({ id: ckNewId('n'), ar: v, en: '', hidden: false }); }, { label: 'إضافة فقرة' });
    closeSheet(); toast('تمت إضافة الفقرة');
  },
  ckRenItem: d => { const it = IT[d.i]; if (it) ckFormSheet('تعديل اسم الفقرة', it.ar, 'حفظ', 'ckSaveItemName', d.i); },
  ckSaveItemName: d => {
    const v = ckVal(); if (!v) return toast('الاسم ما يكون فاضي');
    saveCk(c => c.sections.forEach(s => s.items.forEach(x => { if (x.id === d.x) x.ar = v; })));
    closeSheet(); toast('تم تغيير الاسم');
  },
  ckDelItem: d => {
    const it = IT[d.i]; if (!it) return;
    const mut = c => c.sections.forEach(s => s.items.forEach(x => { if (x.id === d.i) x.hidden = true; }));
    confirmSheet('حذف الفقرة', `راح تنحذف الفقرة «${esc(it.ar)}» من قائمة كل الشقق في المشروع. بياناتها (الإنجاز والصور والملاحظات) تبقى محفوظة، وتقدر ترجعها من «العناصر المخفية».${impactOf(mut)}`, 'حذف الفقرة', () => saveCk(mut, { label: 'إخفاء فقرة' }));
  },
  ckRenSec: d => { const s = CK.sections.find(x => x.id === d.s); if (s) ckFormSheet('تعديل اسم القسم', s.ar, 'حفظ', 'ckSaveSecName', d.s); },
  ckSaveSecName: d => {
    const v = ckVal(); if (!v) return toast('الاسم ما يكون فاضي');
    saveCk(c => { const s = c.sections.find(x => x.id === d.x); if (s) s.ar = v; });
    closeSheet(); toast('تم تغيير اسم القسم');
  },
  ckDelSec: d => {
    const s = CK.sections.find(x => x.id === d.s); if (!s) return;
    const mut = c => { const x = c.sections.find(y => y.id === d.s); if (x) x.hidden = true; };
    confirmSheet('حذف القسم', `راح ينحذف القسم «${esc(s.ar)}» وكل فقراته من قائمة كل الشقق في المشروع. بياناته تبقى محفوظة، وتقدر ترجعه من «العناصر المخفية».${impactOf(mut)}`, 'حذف القسم', () => saveCk(mut, { label: 'إخفاء قسم' }));
  },
  ckAddSec: () => ckFormSheet('قسم جديد للشقة', '', 'إضافة القسم', 'ckSaveNewSec'),
  ckSaveNewSec: () => {
    const v = ckVal(); if (!v) return toast('اكتب اسم القسم');
    saveCk(c => c.sections.push({ id: ckNewId('s'), ar: v, en: '', hidden: false, items: [] }), { label: 'إضافة قسم' });
    closeSheet(); toast('تمت إضافة القسم');
  },
  ckHidden: () => {
    const hs = CK.sections.filter(s => s.hidden), hi = [];
    CK.sections.forEach(s => s.items.forEach(x => { if (x.hidden) hi.push({ x, s }); }));
    const rowS = hs.map(s => `<div class="ck-row"><span class="grow"><b>${esc(s.ar)}</b><span class="mute">قسم · ${s.items.length} فقرة</span></span><button class="btn sm" data-a="ckRestore" data-k="s" data-i="${esc(s.id)}">استرجاع</button></div>`).join('');
    const rowI = hi.map(({ x, s }) => `<div class="ck-row"><span class="grow"><b>${esc(x.ar)}</b><span class="mute">${esc(s.ar)}</span></span><button class="btn sm" data-a="ckRestore" data-k="i" data-i="${esc(x.id)}">استرجاع</button></div>`).join('');
    openSheet(`<h3>العناصر المخفية</h3>${hs.length || hi.length ? rowS + rowI : '<span class="mute">ما في عناصر مخفية</span>'}<div class="row"><button class="btn grow" data-a="close">إغلاق</button></div>`);
  },
  ckRestore: d => {
    saveCk(c => {
      if (d.k === 's') { const s = c.sections.find(x => x.id === d.i); if (s) s.hidden = false; }
      else c.sections.forEach(s => s.items.forEach(x => { if (x.id === d.i) x.hidden = false; }));
    });
    closeSheet(); toast('تم الاسترجاع');
  },

  go: d => { if (d.back && goBack()) return; go(d.n); },
  flr: d => { S.v.fl = Number(d.fl); S.v.aq = ''; go('flr'); },
  bpchoose: d => openBpChoice(d.b || S.v.b),
  bpdf: d => buildingPdf(d.b || S.v.b, d.m === 'full' ? 'full' : 'short'),
  bpdfsave: async () => { const r = S.bpdf; if (!r) return toast('أعد إصدار التقرير'); await shareOrSave(r.doc, r.name); },
  aord: d => { S.v.aord = d.o === 'desc' ? 'desc' : 'asc'; go('flr', true); },
  am: d => { S.authMode = d.m; render(); },
  logout: () => D.logout(),
  // التحقق من البريد: نجدد الحالة من السيرفر، ولما تصير موثّقة نعيد تحميل الحساب كاملاً
  // فحص التحقق: إما فشل الفحص نفسه (اتصال)، أو البريد لم يُوثَّق بعد، أو صار موثّقاً فنعيد تحميل الحساب
  vfCheck: async () => {
    let ok;
    try { ok = await D.syncVerification(); }
    catch (e) { setVfMsg(checkFailureMessage(e && e.code)); return; }
    if (ok) { if (reloadAccount) reloadAccount(D.currentUser()); return; }
    setVfMsg(verifyPendingMessage);
  },
  // إعادة إرسال رسالة التحقق: نعرض حالة الإرسال الفعلية في الشاشة نفسها
  vfResend: async () => {
    const pending = D.resendVerification();
    render();
    await pending;
    render();
  },
  retryLoad: () => { if (reloadAccount) reloadAccount(D.currentUser()); },
  menu: () => openSheet(`<h3>${esc((S.me && S.me.name) || '')}</h3><span class="mute lat">${esc(S.email)}</span>
    ${S.role === 'eng' ? `<b>شلون تضيف فورمن</b><ol class="steps"><li>ارسل رابط هذا التطبيق للفورمن.</li><li>يفتحه ويختار "سوّي حساب جديد" بإيميله.</li><li>يفتح رسالة تأكيد الإيميل اللي توصله، ويضغط الرابط فيها، ثم يرجع للتطبيق ويضغط "تحققت من بريدي". ما يقدر يستخدم التطبيق قبل تأكيد الإيميل.</li><li>يطلعلك بشاشة الحسابات، وتضغط "تفعيل كفورمن".</li></ol><span class="mute">السيرفر نفسه يمنع الفورمن من تعديل حالة الشقق أو الملاحظات أو الاعتمادات.</span>` : ''}
    <b>تنصيب على الموبايل</b><span class="mute">أندرويد: من قائمة المتصفح اختار "إضافة إلى الشاشة الرئيسية". آيفون (Safari): زر المشاركة ثم "إضافة إلى الشاشة الرئيسية".</span>
    ${S.role !== 'fore' ? '<button class="btn" data-a="rview">التقارير وإصدار PDF</button>' : ''}
    <div class="row"><button class="btn bad grow" data-a="logout">تسجيل خروج</button><button class="btn" data-a="close">إغلاق</button></div>`),
  bldg: d => { S.v.b = d.b; S.v.filter = 'all'; go('bldg'); },
  sctl: d => setSec(d.b, d.s === 'null' ? null : d.s),
  filter: d => { S.v.filter = d.f; go('bldg', true); },
  floorOrder: d => { S.v.fo = d.o === 'asc' ? 'asc' : 'desc'; try { localStorage.setItem('emp_floor_order', S.v.fo); } catch (e) {} go('bldg', true); },
  pview: d => { S.v.pu = d.u; go('perms'); },
  psv: d => {
    const u = S.users[d.u], card = document.getElementById('pc-' + d.u);
    if (!u || !card) return;
    const buildings = [...card.querySelectorAll('input[name=pb]:checked')].map(i => i.value);
    const perms = { inspect: card.querySelector('input[name=pi]').checked, photos: card.querySelector('input[name=pp]').checked };
    const active = card.querySelector('input[name=pa]').checked;
    const fv = card.querySelector('input[name=pf]').value, ev = card.querySelector('input[name=pe]').value;
    const from = fv ? new Date(fv + 'T00:00:00').getTime() : 0;
    const until = ev ? new Date(ev + 'T23:59:59').getTime() : 9999999999999;
    if (until < from) { toast('تاريخ النهاية قبل البداية'); return; }
    const before = { buildings: u.buildings || [], perms: u.perms || {}, active: u.active !== false, from: u.from || 0, until: u.until || 9999999999999 };
    const after = { buildings, perms, active, from, until };
    S.users = { ...S.users, [d.u]: { ...u, ...after } }; render();
    D.setScope(d.u, after).then(() => {
      D.addAudit({ type: 'perm_change', target: d.u, targetName: u.name || '', targetEmail: u.email || '', before, after, by: S.uid, byName: myName(), email: S.email, at: now() }).catch(fail);
      toast('انحفظت الصلاحيات');
    }).catch(fail);
  },
  rper: d => { S.v.rp = d.p; go('home', true); },
  rview: () => previewPeriod(),
  apt: d => { S.v.apt = d.id; S.v.open = 0; go('apt'); },
  open: d => { const si = +d.si; S.v.open = S.v.open === si ? -1 : si; go(S.v.n, true); },
  ni: d => { S.v.ni = S.v.ni === d.it ? null : d.it; go(S.v.n, true); },
  ctog: d => { const k = S.v.apt + '|' + d.it; S.v.ex = S.v.ex || {}; S.v.ex[k] = S.v.ex[k] !== true; if (S.v.ex[k] && S.role === 'viewer') trackView(S.v.apt, d.it); go('sec', true); },
  vview: d => { if (S.role === 'viewer') trackView(S.v.apt, d.it); },
  notifs: () => openSheet(`<div class="sh-head"><h3>الإشعارات</h3><span class="mute">آخر النشاطات في التطبيق</span></div><div class="sh-list">${recentActs(12).map(e => `<div class="act"><span class="adot"></span><div class="grow"><b>${e.t}</b><span class="mute">${esc(e.d)}</span></div><span class="mute">${ago(e.at)}</span></div>`).join('') || '<span class="mute">ما فيه نشاط بعد</span>'}</div><div class="sh-foot"><button class="btn pri" data-a="close">إغلاق</button></div>`, 'tall'),
  sec: d => { S.v.sec = +d.si; go('sec'); },
  secnav: d => { S.v.sec = Math.min(SECS.length - 1, Math.max(0, (S.v.sec || 0) + +d.d)); go('sec', false, true); },
  pdet: d => { S.v.pd = d.id; go('pdet'); },
  snview: d => { const s = S.snags[d.id]; if (!s) return; S.v.st = s.status === 'fixed' ? 'fixed' : 'open'; S.v.sb = 'all'; S.v.np = d.id; go('snags'); },
  sprev: d => { S.v.np = S.v.np === d.id ? null : d.id; go(S.v.n, true); },
  snagtab: d => { S.v.st = d.st; go('snags', S.v.n === 'snags'); },
  sb: d => { S.v.sb = d.b; go('snags', true); },
  rt: d => { S.v.rt = d.t; go('review', true); },
  rdet: d => { S.v.rk = d.keys; go('rdet'); },
  lb: d => {
    const src = S.photos[d.id];
    if (src && src.startsWith('data:video')) { openSheet(`<div class="lb"><video src="${src}" controls playsinline></video></div><div class="sh-foot"><button class="btn" data-a="close">إغلاق</button></div>`); return; }
    const grp = d.grp ? d.grp.split(',') : [d.id];
    const imgs = grp.filter(x => !(S.photos[x] || '').startsWith('data:video'));
    if (!imgs.length) return;
    openViewer(imgs, Math.max(0, imgs.indexOf(d.id)));
  },
  role: d => {
    const u = S.users[d.u]; if (!u || !S.role || S.role !== 'eng') return;
    // نوع الحساب: فورمن أو زائر (تفعيل أو تغيير لاحقاً)، أو إيقاف. البيانات تبقى كما هي
    const to = d.r;
    const patch = to === 'fore' ? { role: 'fore', invited: false, active: true, removed: false, removedAt: null, removedBy: null }
      : to === 'viewer' ? { role: 'viewer', invited: true, active: true, removed: false, removedAt: null, removedBy: null }
      : { role: 'blocked' };
    S.users = { ...S.users, [d.u]: { ...u, ...patch } }; render();
    D.updateUser(d.u, patch).then(() => {
      auditUser(to === 'blocked' ? 'user_block' : (u.removed ? 'user_restore' : 'user_activate'), u);
      toast(to === 'blocked' ? 'تم إيقاف الحساب' : to === 'viewer' ? 'تم تفعيل الحساب كزائر' : 'تم تفعيل الحساب كفورمن');
    }).catch(fail);
  },
  uremove: d => {
    const u = S.users[d.u]; if (!u) return;
    confirmSheet('حذف الفورمن', `راح يتوقف دخول «${esc(u.name || u.email)}» للتطبيق فوراً. كل أعماله (الصور والملاحظات والاعتمادات والسجلات) تبقى محفوظة وباسمه، وتقدر تعيد تفعيله من نفس الحساب لاحقاً.`, 'حذف الفورمن', () => {
      const patch = { role: 'blocked', removed: true, removedAt: now(), removedBy: S.uid };
      S.users = { ...S.users, [d.u]: { ...u, ...patch } }; render();
      D.updateUser(d.u, patch).then(() => { auditUser('user_remove', u); toast('تم حذف الفورمن وبياناته محفوظة'); }).catch(fail);
    });
  },
  shareApp: async () => {
    const data = { title: 'EMPEROR Hills', text: 'حمّل تطبيق EMPEROR لاستلام الشقق:', url: APP_URL };
    if (navigator.share) { try { await navigator.share(data); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    copyAppLink();
  },
  copyApp: () => copyAppLink(),
  vInvDel: d => confirmSheet('حذف دعوة الزائر', 'الإيميل ما يقدر يسجل كزائر بعد.', 'حذف الدعوة', () => { D.deleteInvite(d.e).then(() => toast('تم حذف الدعوة')).catch(fail); }),
  vEnable: d => { D.updateUser(d.u, { active: true }).then(() => toast('تم تفعيل الزائر')).catch(fail); },
  vDisable: d => { D.updateUser(d.u, { active: false }).then(() => toast('تم إيقاف الزائر · سجل مشاهداته محفوظ')).catch(fail); },
  vDel: d => confirmSheet('حذف الزائر', 'يتحول حسابه لمحذوف ويختفي من القائمة، وسجل مشاهداته يبقى محفوظ ولا ينحذف. تقدر تعيد دعوته بالإيميل نفسه.', 'حذف الزائر', () => {
    D.updateUser(d.u, { role: 'blocked', active: false, removed: true, removedAt: Date.now(), removedBy: S.email })
      .then(() => { D.deleteInvite(d.e).catch(() => {}); toast('تم حذف الزائر'); }).catch(fail);
  }),
  eok: d => {
    const id = S.v.apt, inf = aptInfo(id), cur = inf.res[d.it];
    const open = snagsOf(id).filter(s => s.it === d.it && s.status !== 'closed');
    if (cur === 'fail' || open.length) {
      confirmSheet('تأكيد الإصلاح', 'البند عليه ملاحظة مفتوحة. إذا فحصته وصار مطابق، الملاحظة راح تنغلق.', 'مطابق · إغلاق الملاحظة', () => { closeItemSnags(id, d.it); saveApt(id, c => setRes(c, d.it, 'ok')); });
      return;
    }
    saveApt(id, c => setRes(c, d.it, cur === 'ok' ? null : 'ok'));
  },
  // اعتماد كل فقرات القسم المفتوح (المهندس فقط). الصور والملاحظات لا تتغير
  secApproveAll: () => {
    const id = S.v.apt, sec = SECS[Math.min(S.v.sec || 0, SECS.length - 1)];
    if (!sec || !sec.items.length) return;
    const open = snagsOf(id).filter(n => n.status !== 'closed' && sec.items.some(x => x.id === n.it)).length;
    confirmSheet('اعتماد جميع فقرات القسم', `كل فقرات «${sec.ar}» (${sec.items.length}) تصير تم التنفيذ ✓ باسمك والوقت. الصور والملاحظات تبقى كما هي.${open ? ` وفيه ${open} ملاحظة مفتوحة، ما تنغلق بهذي العملية.` : ''}`, 'اعتماد القسم', () => {
      saveApt(id, c => { sec.items.forEach(x => setRes(c, x.id, 'ok')); });
      D.addAudit({ type: 'section_approve_all', apt: id, aptLbl: lbl(id), sec: sec.id, secAr: sec.ar, count: sec.items.length, by: S.uid, byName: myName(), email: S.email, at: now() }).catch(fail);
      toast('تم اعتماد ' + sec.items.length + ' فقرة');
    });
  },
  efail: d => {
    const id = S.v.apt;
    noteSheet('تسجيل ملاحظة', `${esc(lbl(id))} · ${esc(IT[d.it].ar)}`, false, (text, photos, x) => {
      const sid = safeId(id + '_' + d.it + '_' + now());
      S.v.open = -1; S.v.ni = null; S._keep = true; (S.v.ex = S.v.ex || {})[id + '|' + d.it] = false;
      saveSnag({ id: sid, apt: id, it: d.it, text, photos, status: 'open', at: now(), src: 'eng', by: S.uid, pri: !!x.pri, due: x.due || null, remind: x.remind || null });
      S._keep = true;
      saveApt(id, c => setRes(c, d.it, 'fail'));
    }, undefined, true);
  },
  approve: () => {
    const id = S.v.apt, reqs = aptReqs(id);
    if (reqs.length) { openSheet(`<h3>لا يمكن الاعتماد بعد</h3><span class="mute">المتطلبات المتبقية:</span><ul>${reqs.map(r => `<li>${r}</li>`).join('')}</ul><div class="row acts"><button class="btn" data-a="close">حسناً</button></div>`); return; }
    const inf = aptInfo(id), sn = snagsOf(id), closed = sn.filter(s => s.status === 'closed').length;
    openSheet(`<h3>ملخص الاستلام النهائي</h3><span class="mute lat">${esc(lbl(id))} · ${esc(apLbl(id))}</span>
    <div class="sum"><div><b>${inf.done} / ${TOTAL}</b><span>بند مكتمل</span></div><div><b>${closed}</b><span>ملاحظة مغلقة</span></div><div><b>${sn.length - closed}</b><span>ملاحظة متبقية</span></div></div>
    <span class="mute">المهندس: ${esc((S.me && S.me.name) || '')} · ${esc(S.email)}</span>
    <div class="row acts"><button class="btn pri grow" data-a="tosig">متابعة للتوقيع</button><button class="btn" data-a="close">إلغاء</button></div>`);
  },
  pdf: d => { genPdf(S.v.apt, d.type); },
  unapprove: () => { const id = S.v.apt; confirmSheet('إلغاء الاعتماد', 'الشقة ترجع غير معتمدة. الإلغاء يتسجل في سجل التعديلات باسمك والوقت.', 'إلغاء الاعتماد', () => { const a = S.apts[id] || {}; D.addAudit({ type: 'unapprove', apt: id, ref: a.approvalRef || '', by: S.uid, byName: (S.me && S.me.name) || '', email: S.email, at: now() }).catch(fail); saveApt(id, c => { c.approved = false; c.unapprovedAt = now(); c.unapprovedBy = S.uid; }); }); },
  sfix: d => { const s = S.snags[d.id]; if (s) saveSnag({ ...s, status: 'fixed', fixedAt: now(), fixedBy: S.uid, fixedByName: myName() }); },
  sopen: d => { const s = S.snags[d.id]; if (s) saveSnag({ ...s, status: 'open' }); },
  sdel: d => { const s = S.snags[d.id]; if (!s) return; confirmSheet('حذف الملاحظة', 'الملاحظة تُحذف نهائياً ولا يمكن استعادتها. الصور التي لا تُستخدم في أي مكان آخر تُحذف أيضاً، والصور المشتركة تبقى. السجل يحفظ المعلومات التشغيلية فقط دون نص الملاحظة.', 'حذف نهائي', async () => {
    const apt = s.apt, it = s.it, photos = [...(s.photos || [])];
    const rest = { ...S.snags }; delete rest[s.id]; S.snags = rest;
    try { await D.deleteSnag(s.id); } catch (e) { fail(e); return; }
    // بعد نجاح حذف الملاحظة فقط: تُعاد حالة البند إن لم تبقَ ملاحظة مفتوحة عليه
    const still = snagsOf(apt).some(x => x.it === it && x.status !== 'closed');
    const cur = (S.apts[apt] || {}).res || {};
    if (!still && cur[it] === 'fail') saveApt(apt, c => setRes(c, it, null));
    S.v.np = null; S.v.pd = null; if (S.v.n === 'pdet') S.v.n = 'prio';
    // الصور: يحذفها الخادم فقط إذا لم تعد مستخدمة في أي ملاحظة أو إرسال آخر
    let removed = 0, kept = 0;
    const failedIds = [];
    for (const pid of photos) {
      try {
        const r = await removePhotoWithRetry(pid);
        if (r === 'deleted') removed++;
        if (r === 'in_use') kept++;
        if (r === 'deleted' || r === 'gone') delete S.photos[pid];
      } catch (e) { failedIds.push(pid); }
    }
    // الصور الفاشلة تبقى في قائمة الانتظار لتُعاد محاولة حذفها لاحقاً
    if (failedIds.length) savePendingPhotos([...loadPendingPhotos(), ...failedIds]);
    const failed = failedIds.length;
    D.addAudit({ type: 'delete_snag', snag: s.id, apt, it, by: S.uid, byName: myName(), at: now(), photosDeleted: removed }).catch(fail);
    render();
    toast('انحذفت الملاحظة' + (removed ? ` وحُذفت ${removed} صورة` : '') + (kept ? `، وبقيت ${kept} صورة مشتركة` : '') + (failed ? `، وفشل حذف ${failed} صورة` : ''));
  }); },
  sclose: d => {
    const s = S.snags[d.id]; if (!s) return;
    saveSnag({ ...s, status: 'closed', closedAt: now(), closedBy: S.uid, closedByName: myName() });
    const still = snagsOf(s.apt).some(x => x.id !== s.id && x.it === s.it && x.status !== 'closed');
    if (!still) saveApt(s.apt, c => setRes(c, s.it, 'ok'));
  },
  rok: d => {
    const keys = d.keys.split(','), subs = allSubs().filter(s => keys.includes(s.id));
    if (!subs.length) return;
    const apt = subs[0].apt;
    for (const s of subs.filter(x => x.v === 'fail')) saveSnag({ id: safeId('f_' + s.id), apt: s.apt, it: s.it, text: s.text || '', photos: s.photos || [], status: 'open', at: s.at || now(), src: 'fore', by: s.by });
    saveApt(apt, c => { for (const s of subs) { const cur = (c.res || {})[s.it]; if (s.v === 'ok' && cur === 'fail') continue; setRes(c, s.it, s.v); } });
    for (const s of subs) { const rv = { status: 'ok', at: now() }; S.subs = { ...S.subs, [s.id]: { ...s, rv } }; D.reviewSub(s.id, rv).catch(fail); D.addAudit({ type: 'sub_review', sub: s.id, apt: s.apt, it: s.it, fv: s.v, status: 'ok', note: '', by: S.uid, byName: myName(), email: S.email, at: now() }).catch(fail); }
    render(); toast('تم الاعتماد');
  },
  rback: d => {
    const keys = d.keys.split(',');
    S.sheet = { onSave: note => { for (const k of keys) { const s = S.subs[k]; if (!s) continue; const rv = { status: 'back', note, at: now() }; S.subs = { ...S.subs, [k]: { ...s, rv } }; D.reviewSub(k, rv).catch(fail); D.addAudit({ type: 'sub_review', sub: k, apt: s.apt, it: s.it, fv: s.v, status: 'back', note: note || '', by: S.uid, byName: myName(), email: S.email, at: now() }).catch(fail); } render(); toast('رجعت للفورمن'); } };
    openSheet(`<h3>إرجاع للفورمن</h3><label class="mute" for="nt">سبب الإرجاع (يوصله)</label><textarea id="nt" placeholder="مثلاً: الصورة غير واضحة، صوّر من قريب"></textarea><div class="row"><button class="btn pri grow" data-a="rsave">إرجاع</button><button class="btn" data-a="close">إلغاء</button></div>`);
  },
  fok: d => { const id = S.v.apt, dr = draftOf(id); if (dr[d.it] && dr[d.it].v === 'ok') delete dr[d.it]; else dr[d.it] = { v: 'ok' }; saveDraft(); go('apt', true); },
  ffail: d => {
    const id = S.v.apt, dr = draftOf(id), cur = dr[d.it];
    noteSheet('رفع ملاحظة', `${esc(lbl(id))} · ${esc(IT[d.it].ar)}`, true, (text, photos) => { dr[d.it] = { v: 'fail', text, photos }; saveDraft(); S.v.open = -1; go('apt', true); }, cur && cur.text);
  },
  fsend: () => {
    if (S.busy) return;
    const id = S.v.apt, dr = draftOf(id), items = Object.entries(dr);
    if (!items.length) return;
    if (!inMyScope(id) || (S.me && S.me.perms && S.me.perms.inspect === false)) { toast('ما عندك صلاحية لهذي البناية'); return; }
    for (const [it, x] of items) {
      const sid = safeId(id + '_' + it + '_' + now() + '_' + Math.random().toString(36).slice(2, 6));
      const doc = { id: sid, apt: id, it, v: x.v, text: x.text || '', photos: x.photos || [], at: now(), by: S.uid, building: id.split('-')[0] };
      S.subs = { ...S.subs, [sid]: doc }; D.addSub(sid, doc).catch(fail);
      delete dr[it];
    }
    saveDraft(); render(); toast('انرسل ' + items.length + ' بند للمهندس');
  }
};
document.addEventListener('input', e => { if (e.target.id !== 'apt-q') return; S.v.aq = e.target.value.trim(); document.querySelectorAll('.apc').forEach(c => { c.hidden = !!S.v.aq && !String(c.dataset.n).includes(S.v.aq); }); });
app.addEventListener('pointerdown', e => { S.tipFired = false; const t = e.target.closest('[data-tip]'); clearTimeout(S.tipT); if (!t) return; S.tipT = setTimeout(() => { S.tipFired = true; toast(t.dataset.tip); }, 550); });
['pointerup', 'pointerleave', 'pointercancel', 'pointermove'].forEach(ev => app.addEventListener(ev, () => clearTimeout(S.tipT)));
app.addEventListener('click', e => {
  if (S.tipFired) { S.tipFired = false; return; }
  const t = e.target.closest('[data-a]'); if (!t || t.disabled) return;
  const f = A[t.dataset.a]; if (!f) return;
  if (S.role === 'viewer' && VIEW_BLOCK.test(t.dataset.a)) { toast('عرض فقط · ما عندك صلاحية التعديل'); return; }
  if (ENG_ONLY.test(t.dataset.a) && S.role !== 'eng') return;
  if (LOCK_ACT.test(t.dataset.a) && lockedFor(t.dataset.a, t.dataset)) return;
  f(t.dataset);
});
app.addEventListener('submit', async e => {
  if (e.target.id !== 'af') return;
  e.preventDefault();
  const fd = new FormData(e.target), err = document.getElementById('aerr'), btn = e.target.querySelector('button[type=submit]');
  const email = String(fd.get('email') || ''), pw = String(fd.get('pw') || ''), name = String(fd.get('name') || '');
  if (!email) { err.textContent = 'اكتب الإيميل'; return; }
  if (S.authMode === 'reg' && !name.trim()) { err.textContent = 'اكتب اسمك'; return; }
  btn.disabled = true; err.textContent = '';
  try {
    if (S.authMode === 'login') await D.login(email, pw);
    else if (S.authMode === 'reg') { await D.register(name, email, pw); render(); }
    else { await D.resetPw(email); err.style.color = 'var(--ok)'; err.textContent = 'انرسل رابط تغيير الرمز لإيميلك'; }
  } catch (x) { err.textContent = AUTHERR[x.code] || 'صار خطأ، حاول مرة ثانية'; }
  btn.disabled = false;
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && sheet.classList.contains('show')) closeSheet(); });
function saveDraft() { try { localStorage.setItem('emp_draft_' + S.uid, JSON.stringify(S.draft)); } catch (e) {} }
function loadDraft() {
  try {
    const raw = JSON.parse(localStorage.getItem('emp_draft_' + S.uid) || '{}') || {};
    // نحتفظ بالبنود الحالية فقط (المسودات القديمة تنحذف)
    S.draft = {};
    for (const apt in raw) { const d = {}; for (const it in raw[apt] || {}) if (IT[it]) d[it] = raw[apt][it]; S.draft[apt] = d; }
  } catch (e) { S.draft = {}; }
}

/* ---------- ربط البيانات ---------- */
function stop() { S.unsubs.forEach(u => { try { u(); } catch (e) {} }); S.unsubs = []; }
const myBuildings = () => (S.me && Array.isArray(S.me.buildings) ? S.me.buildings : []);
const inMyScope = id => S.role === 'eng' || myBuildings().includes(String(id || '').split('-')[0]);
function startData() {
  S.aptsReady = false; S.snagsReady = false;
  const err = e => { console.error(e); };
  const mark = cache => { S.stale = cache && !navigator.onLine; };
  const sc = S.role === 'fore' ? ['building', 'in', myBuildings().length ? myBuildings() : ['__none__']] : null;
  S.unsubs.push(D.watchChecklist(cfg => { applyChecklist(cfg); render(); }, () => { applyChecklist(null); render(); }));
  S.unsubs.push(D.watchCol('apts', (m, c) => { S.apts = m; S.aptsReady = true; mark(c); render(); tryOpenTarget(); }, err, sc));
  S.unsubs.push(D.watchCol('snags', (m, c) => { S.snags = m; S.snagsReady = true; mark(c); render(); checkReminders(); tryOpenTarget(); processPendingPhotos(); }, err, sc));
  S.unsubs.push(D.watchBuildings(m => { S.bsec = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, normalizeSection(v && v.section)])); S.bsecReady = true; S.bsecErr = false; render(); }, e => { console.error(e); S.bsecReady = false; S.bsecErr = true; render(); }));
  if (S.role === 'eng') {
    S.unsubs.push(D.watchCol('subs', m => { S.subs = m; render(); }, err)); S.unsubs.push(D.watchCol('users', m => { S.users = m; render(); }, err));
    S.unsubs.push(D.watchViews(m => { S.views = m; render(); }, err)); S.unsubs.push(D.watchInvites(m => { S.invites = m; render(); }, err));
  } else if (S.role === 'viewer') {
    S.unsubs.push(D.watchMyViews(S.uid, m => { S.myViews = m; render(); }, err));
  } else S.unsubs.push(D.watchCol('subs', m => { S.subs = m; render(); }, err, ['by', '==', S.uid]));
}
window.addEventListener('online', () => { S.stale = false; render(); });
window.addEventListener('offline', () => { S.stale = true; render(); });

window.addEventListener('popstate', e => {
  if (S._pop) { const f = S._pop; S._pop = null; if (typeof f === 'function') f(); return; }
  if (VW.open) { vwClose(true); return; }
  if (sheet.classList.contains('show')) { closeSheetUI(); return; }
  const st = e.state || {};
  if (st.m) { history.back(); return; }
  if (!st.v) return;
  const same = JSON.stringify(st.v) === JSON.stringify(snapV());
  S.v = JSON.parse(JSON.stringify(st.v));
  if (!same) { S._keep = false; render(); }
  window.scrollTo(0, st.y || 0);
});
try { history.replaceState({ v: snapV(), y: 0, i: 0 }, ''); } catch (e) {}
if (!D.configured) render();
else {
  let profUnsub = null;
  // يحدد الدور من حالة الحساب (توثيق الإيميل + الملف). ما يُمنح دور قبل التحقق، إلا للحسابات القديمة للفورمن والزائر.
  function applyAccess(user, p) {
    if (p) S.me = p;
    const prev = S.role;
    const acc = accessFor({ emailVerified: user.emailVerified === true, isEng: D.isEngEmail(S.email), profile: S.me });
    S.role = acc.state;
    if (prev !== S.role) { stop(); if (S.role === 'eng' || S.role === 'fore' || S.role === 'viewer') { S.v.n = S.role === 'fore' ? 'fhome' : S.role === 'viewer' ? 'vhome' : 'home'; startData(); } }
    const sk = S.role === 'fore' ? JSON.stringify([S.me.buildings || [], S.me.perms || {}, S.me.active, S.me.from, S.me.until]) : '';
    if (S.role === 'fore' && prev === 'fore' && sk !== S.scopeKey) { stop(); startData(); }
    S.scopeKey = sk;
    render();
    if (S.role === 'eng') setupPush();
  }
  // كل استدعاء لـ handleUser يسجّل رقماً جديداً. أي تحميل قديم يتوقف بعد أي await إذا صار غير الأحدث،
  // فلا يتكرر الاستماع ولا تُكتب نتيجة قديمة فوق أحدث
  const isCurrentLoad = latestGuard();
  // المسار الوحيد لتحميل الحساب: يُستدعى عند تسجيل الدخول، وعند التحقق من البريد، وعند إعادة المحاولة
  async function handleUser(user) {
    const current = isCurrentLoad();
    stop(); if (profUnsub) { profUnsub(); profUnsub = null; }
    if (!user) { S.role = 'out'; S.uid = null; S.me = null; render(); return; }
    S.uid = user.uid; S.email = user.email || ''; S.role = null; S.apts = {}; S.snags = {}; S.subs = {}; S.users = {}; loadDraft();
    try {
      await D.ensureVerifiedClaim(user);
      if (!current()) return;
      S.me = await D.ensureProfile(user);
      if (!current()) return;
    } catch (e) {
      // فشلت القراءة: لا نخمّن الدور، نعرض شاشة إعادة المحاولة
      if (!current()) return;
      S.role = 'loadError'; render(); return;
    }
    applyAccess(user, null);
    profUnsub = D.watchProfile(user.uid, p => { if (current()) applyAccess(D.currentUser() || user, p); }, () => {
      // خطأ الاستماع لا يغيّر الدور أبداً. إذا لم يُعرف الدور بعد نعرض إعادة المحاولة، وإلا نُبقي الدور المعروف
      if (!current()) return;
      if (profileErrorAction(S.role) === 'loadError') { S.role = 'loadError'; render(); return; }
      toast('تعذّر تحديث بيانات حسابك الآن. الصلاحيات الحالية باقية، حاول لاحقاً.');
    });
  }
  reloadAccount = handleUser;
  D.watchAuth(handleUser);
  // لما يرجع المستخدم للتطبيق (بعد ما يفتح الرابط في البريد) نتحقق تلقائياً إذا كان ينتظر التحقق
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || S.role !== 'verify') return;
    let ok = false;
    try { ok = await D.syncVerification(); } catch (e) { return; }
    if (ok) handleUser(D.currentUser());
  });
}
setInterval(() => checkReminders(), 60000);
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));

/* ---------- فتح الملاحظة من الإشعار ---------- */
// بيانات الإشعار تنحفظ بالجلسة حتى يكتمل تسجيل الدخول وتحميل البيانات، فلا تضيع وجهة الانتقال
function readTarget(o) {
  o = o || {};
  const t = { type: String(o.type || ''), buildingId: String(o.buildingId || ''), floorId: String(o.floorId || ''), aptId: String(o.aptId || ''), itemId: String(o.itemId || ''), noteId: String(o.noteId || '') };
  return (t.aptId || t.noteId) ? t : null;
}
function storeTarget(t) { try { if (t) sessionStorage.setItem('emp_target', JSON.stringify(t)); } catch (e) { /* بدون تخزين الجلسة */ } }
function peekTarget() { try { const r = sessionStorage.getItem('emp_target'); return r ? JSON.parse(r) : null; } catch (e) { return null; } }
function clearTarget() { try { sessionStorage.removeItem('emp_target'); } catch (e) { /* تجاهل */ } }
function msgSheet(text) { openSheet(`<h3>الإشعار</h3><p class="mute">${esc(text)}</p><button class="btn pri" data-a="close">حسناً</button>`); }
// يفتح الشقة والقسم والبند، ويوسّع البند ليظهر ملاحظته، ويميّزه بالشاشة
function openNoteTarget(apt, it, sn) {
  const parts = apt.split('-');
  S.v.b = parts[0]; S.v.fl = Number(parts[1] || 0); S.v.apt = apt;
  const si = SECS.findIndex(sc => sc.items.some(x => x.id === it));
  S.v.sec = si < 0 ? 0 : si;
  S.v.ex = S.v.ex || {};
  if (it) S.v.ex[apt + '|' + it] = true;
  S.v.hl = it || '';
  go('sec');
  setTimeout(() => {
    const el = it ? document.querySelector('[data-a="ctog"][data-it="' + CSS.escape(it) + '"]') : null;
    if (el) { el.classList.add('hl'); el.scrollIntoView({ block: 'center' }); }
  }, 120);
}
// يحاول فتح الملاحظة فقط بعد أن تكون الحالة جاهزة: الدور معروف، والشقق والملاحظات محمّلة
function tryOpenTarget() {
  const t = peekTarget(); if (!t) return;
  if (!S.role || S.role === 'out') return;          // ينتظر تسجيل الدخول
  if (!S.aptsReady || !S.snagsReady) return;        // ينتظر تحميل البيانات
  clearTarget();
  if (S.role === 'verify' || S.role === 'loadError' || S.role === 'pending' || S.role === 'blocked') return msgSheet('حسابك بانتظار الموافقة أو موقوف، ما تكدر تفتح هذه الملاحظة.');
  const sn = t.noteId ? S.snags[t.noteId] : null;
  if (t.noteId && !sn) return msgSheet('الملاحظة لم تعد موجودة، أو ما عندك صلاحية الوصول إليها.');
  const apt = (sn && sn.apt) || t.aptId;
  if (!apt) return msgSheet('هذا الإشعار ما يحتوي على بيانات كافية لفتح الملاحظة.');
  if (S.role === 'fore' && !myBuildings().includes(apt.split('-')[0])) return msgSheet('ما عندك صلاحية الوصول لهذه البناية.');
  openNoteTarget(apt, (sn && sn.it) || t.itemId || '', sn ? sn.id : '');
}
// عند فتح التطبيق من إشعار (رابط الويب): نقرأ البيانات ونمسح الرابط
(function readDeepLinkOnBoot() {
  try {
    const qp = new URLSearchParams(location.search);
    const t = readTarget({ type: qp.get('type'), buildingId: qp.get('buildingId'), floorId: qp.get('floorId'), aptId: qp.get('aptId'), itemId: qp.get('itemId'), noteId: qp.get('noteId') });
    if (t) { storeTarget(t); history.replaceState(history.state, '', location.pathname); }
  } catch (e) { /* رابط بدون بيانات */ }
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => {
    if (!e.data || e.data.type !== 'open-target') return;
    const t = readTarget(e.data.target); if (!t) return;
    storeTarget(t); tryOpenTarget();
  });
})();

/* إشعارات المهندس: ويب (FCM) وأندرويد (Capacitor) */
function setupPush() {
  if (S.pushOn) return; S.pushOn = true;
  const native = window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform();
  if (native) return nativePush();
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return;
  const go = async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      const tok = await D.webPushToken(reg);
      if (tok) await D.saveToken(tok, { uid: S.uid, email: S.email, platform: 'web', at: now() });
      D.onWebPush(p => { const title = (p.notification && p.notification.title) || 'EMPEROR'; const t = readTarget(p.data); if (t) toast(title + ' · اضغط للفتح', () => { storeTarget(t); tryOpenTarget(); }); else toast(title); });
    } catch (e) { console.error(e); }
  };
  if (Notification.permission === 'granted') go();
  else if (Notification.permission === 'default') document.addEventListener('click', async () => { if (await Notification.requestPermission() === 'granted') go(); }, { once: true });
}
async function nativePush() {
  const P = window.Capacitor.Plugins.PushNotifications; if (!P) return;
  try {
    let p = await P.checkPermissions(); if (p.receive === 'prompt') p = await P.requestPermissions();
    if (p.receive !== 'granted') return;
    P.addListener('registration', t => D.saveToken(t.value, { uid: S.uid, email: S.email, platform: 'android', at: now() }).catch(fail));
    P.addListener('registrationError', e => console.error(e));
    P.addListener('pushNotificationActionPerformed', ev => { const t = readTarget(ev && ev.notification && ev.notification.data); if (t) { storeTarget(t); tryOpenTarget(); } });
    await P.register();
  } catch (e) { console.error(e); }
}

/* زر الرجوع في أندرويد: يرجع داخل التطبيق، ويخرج فقط من الصفحة الرئيسية */
function initNativeBack() {
  const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (!P || typeof P.addListener !== 'function') return;
  P.addListener('backButton', () => {
    if (sheet.classList.contains('show')) { closeSheet(); return; }
    if (goBack()) return;
    if (typeof P.exitApp === 'function') P.exitApp();
  });
}
initNativeBack();
