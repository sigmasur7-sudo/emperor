import * as D from './data.js';

const B = ['C2', 'C4', 'C6'], FL = 17, AP = 4, BATHS = [1, 2, 3];
const ITEMS = [['p', 'ضغط الماء البارد والحار في الخلاطات'], ['d', 'تصريف الشاور والمغسلة بدون تجمّع أو ارتداد'], ['w', 'المرحاض: الشطف، التثبيت، عدم التسريب'], ['f', 'ميول الأرضية باتجاه المشبك الأرضي'], ['m', 'السيليكون والعزل حول الأدوات الصحية'], ['e', 'مروحة الشفط تعمل وموصولة للخارج'], ['h', 'السخان: التوصيل وصمام الأمان والتأريض']];
const IT = Object.fromEntries(ITEMS), TOTAL = BATHS.length * ITEMS.length;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lbl = id => { const m = /^(C\d)-(\d+)-(\d)$/.exec(id || ''); return m ? m[1] + ' · ط' + m[2] + ' · شقة ' + m[3] : String(id || ''); };
const safeId = s => String(s).replace(/[^A-Za-z0-9_\-]/g, '_').slice(0, 150);
const now = () => Date.now();
const sv = (p, d) => `<svg width="${p}" height="${p}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ic = {
  back: sv(20, '<path d="M9 18l6-6-6-6"/>'), chev: sv(18, '<path d="M15 18l-6-6 6-6"/>'),
  yes: sv(18, '<path d="M5 12l5 5L20 7"/>'), no: sv(18, '<path d="M6 6l12 12M18 6L6 18"/>'),
  home: sv(22, '<path d="M3 11l9-8 9 8v10H3z"/>'), bld: sv(22, '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/>'),
  wrench: sv(22, '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>'),
  inbox: sv(22, '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>'),
  users: sv(20, '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.3-5 6.5-5s5.7 1.5 6.5 5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 15c2 .6 3.2 2.2 3.5 5"/>'),
  cam: sv(22, '<path d="M4 7h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  list: sv(22, '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'),
  lock: sv(12, '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  menu: sv(20, '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01"/>')
};
const S = { role: null, uid: null, email: '', me: null, apts: {}, snags: {}, subs: {}, users: {}, photos: {}, stale: false, unsubs: [],
  v: { n: 'home', b: 'C4', apt: null, open: 1, filter: 'all', st: 'open', sb: 'all', rt: 'new' }, draft: {}, sheet: null, busy: false, authMode: 'login' };
const app = document.getElementById('app'), sheet = document.getElementById('sheet');
const logo = '<img src="icons/mark.png" alt="شعار Emperor Hills" width="53" height="80">';
function ago(t) { if (!t) return ''; const m = Math.floor((now() - t) / 60000); if (m < 1) return 'الآن'; if (m < 60) return 'قبل ' + m + ' دقيقة'; const h = Math.floor(m / 60); if (h < 24) return 'قبل ' + h + ' ساعة'; return 'قبل ' + Math.floor(h / 24) + ' يوم'; }
function toast(msg) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = msg; document.body.appendChild(d); setTimeout(() => d.remove(), 2800); }
const clone = o => JSON.parse(JSON.stringify(o || {}));
function fail(e) { console.error(e); const c = e && e.code; toast(c === 'permission-denied' ? 'ما عندك صلاحية لهذا العمل' : c === 'resource-exhausted' ? 'وصلتوا حد الاستخدام اليومي المجاني، جرب باچر' : 'ما انحفظ، تأكد من الإنترنت'); }
const AUTHERR = { 'auth/invalid-credential': 'الإيميل أو الرمز غلط', 'auth/wrong-password': 'الرمز غلط', 'auth/user-not-found': 'ماكو حساب بهذا الإيميل', 'auth/email-already-in-use': 'هذا الإيميل عنده حساب، سجّل دخول', 'auth/weak-password': 'الرمز لازم 6 أحرف أو أكثر', 'auth/invalid-email': 'الإيميل مو صحيح', 'auth/network-request-failed': 'ماكو إنترنت', 'auth/too-many-requests': 'محاولات كثيرة، انتظر شوية' };

/* ---------- derived ---------- */
const snagsOf = apt => Object.values(S.snags).filter(s => s.apt === apt);
function aptInfo(id) { const a = S.apts[id] || {}, res = a.res || {}; let done = 0, failN = 0; for (const b of BATHS) for (const [k] of ITEMS) { const v = res[b] && res[b][k]; if (v) done++; if (v === 'fail') failN++; }
  const open = snagsOf(id).filter(s => s.status !== 'closed').length; return { done, failN, open, status: a.approved ? 'done' : (failN || open) ? 'snag' : 'pend', approved: !!a.approved, res }; }
function bInfo(b) { let done = 0, snag = 0, pend = 0; for (let f = 1; f <= FL; f++) for (let a = 1; a <= AP; a++) { const s = aptInfo(b + '-' + f + '-' + a).status; if (s === 'done') done++; else if (s === 'snag') snag++; else pend++; } return { done, snag, pend }; }
const allSubs = () => Object.values(S.subs);
const reviewOf = s => s.rv;
const newSubs = () => allSubs().filter(s => !s.rv);
const mySubs = () => allSubs().filter(s => s.by === S.uid);
const nameOf = uid => (S.users[uid] && S.users[uid].name) || (uid === S.uid && S.me && S.me.name) || 'الفورمن';
const pendingUsers = () => Object.values(S.users).filter(u => u.role === 'pending' && !D.isEngEmail(u.email));
const ST = { done: ['مكتملة الاستلام', 'c-ok'], snag: ['بيها ملاحظات', 'c-wn'], pend: ['غير مستلمة', 'c-pend'] };

/* ---------- views ---------- */
function header(o) { return `<div class="hd"><div class="hrow">${o.back ? `<button class="ib" data-a="go" data-n="${o.back}" aria-label="رجوع">${ic.back}</button>` : `<div class="logo"><img src="icons/mark.png" alt="شعار Emperor Hills"></div>`}<div class="ttl"><h1>${o.title}</h1>${o.sub ? `<span>${o.sub}</span>` : ''}</div>${o.right || ''}</div>${o.extra || ''}</div>`; }
function nav() {
  const n = S.v.n;
  if (S.role === 'fore') { const back = mySubs().filter(s => (s.rv || {}).status === 'back').length;
    return `<nav class="nav"><button class="${n === 'fhome' ? 'on' : ''}" data-a="go" data-n="fhome">${ic.list}مهامي</button><button class="${n === 'bldg' || n === 'apt' ? 'on' : ''}" data-a="go" data-n="bldg">${ic.bld}البنايات</button><button class="${n === 'fsubs' ? 'on' : ''}" data-a="go" data-n="fsubs">${back ? `<span class="badge">${back}</span>` : ''}${ic.cam}إرسالاتي</button></nav>`; }
  const nn = newSubs().length;
  return `<nav class="nav"><button class="${n === 'home' ? 'on' : ''}" data-a="go" data-n="home">${ic.home}الرئيسية</button><button class="${n === 'bldg' || n === 'apt' ? 'on' : ''}" data-a="go" data-n="bldg">${ic.bld}البنايات</button><button class="${n === 'snags' ? 'on' : ''}" data-a="go" data-n="snags">${ic.wrench}الملاحظات</button><button class="${n === 'review' ? 'on' : ''}" data-a="go" data-n="review">${nn ? `<span class="badge">${nn}</span>` : ''}${ic.inbox}الفورمن</button></nav>`;
}
const staleNote = () => S.stale ? `<div class="note c-wn">تشتغل بدون إنترنت. التغييرات تنحفظ بالموبايل وتنرسل أول ما يرجع الاتصال.</div>` : '';

function vHome() {
  const t = { done: 0, snag: 0, pend: 0 }; const bs = B.map(b => { const i = bInfo(b); t.done += i.done; t.snag += i.snag; t.pend += i.pend; return [b, i]; }); const all = FL * AP * B.length;
  const sn = Object.values(S.snags), so = sn.filter(s => s.status === 'open').length, sf = sn.filter(s => s.status === 'fixed').length, sc = sn.filter(s => s.status === 'closed').length, nn = newSubs().length, pu = pendingUsers().length;
  const pc = x => (x / all * 100).toFixed(1) + '%';
  return header({ title: esc((S.me && S.me.name) || 'المهندس'), sub: 'المهندس · الاستلام النهائي', right: `<button class="ib" data-a="go" data-n="users" aria-label="الحسابات">${pu ? `<span class="badge">${pu}</span>` : ''}${ic.users}</button><button class="ib" data-a="menu" aria-label="القائمة">${ic.menu}</button>`,
    extra: `<div class="tiles"><div class="tile"><b>${t.done}</b><span>مكتملة الاستلام</span></div><div class="tile"><b style="color:#FFC46B">${t.snag}</b><span>بيها ملاحظات</span></div><div class="tile"><b>${t.pend}</b><span>غير مستلمة</span></div></div>` }) +
  `<div class="wrap">${staleNote()}
  ${pu ? `<button class="note c-p" style="border:0;text-align:right" data-a="go" data-n="users"><span style="flex:1"><b>${pu} حساب جديد بانتظار موافقتك</b></span>${ic.chev}</button>` : ''}
  <div class="card"><div class="row" style="justify-content:space-between"><b>تقدم الاستلام النهائي</b><span class="mute">3 بنايات · ${all} شقة</span></div>
  <div class="row" style="align-items:baseline;gap:6px"><span style="font-size:28px;font-weight:700;color:var(--acc)">${t.done}</span><span class="mute">من ${all} مكتملة</span><span style="margin-inline-start:auto;font-weight:700;color:var(--ok)">${Math.round(t.done / all * 100)}%</span></div>
  <div class="bar"><i style="width:${pc(t.done)};background:#3B2667"></i><i style="width:${pc(t.snag)};background:#E8A33D"></i></div></div>
  ${nn ? `<button class="note c-wn" style="border:1px solid var(--wnbd);text-align:right" data-a="go" data-n="review"><span style="flex:1"><b>${nn} تحديث جديد من الفورمن</b><br><span style="font-size:12px">بانتظار اعتمادك</span></span>${ic.chev}</button>` : ''}
  <div class="h2"><h2>البنايات</h2><span class="mute">17 طابق · 4 شقق · 3 حمامات</span></div>
  ${bs.map(([b, i]) => `<button class="bcard" data-a="bldg" data-b="${b}"><span class="bcode">${b}</span><span style="flex:1;display:flex;flex-direction:column;gap:6px"><span class="row" style="justify-content:space-between;font-size:13px"><b>البناية ${b}</b><span class="mute">${i.done} / 68</span></span><span class="bar" style="height:6px"><i style="width:${i.done / 68 * 100}%;background:#3B2667"></i><i style="width:${i.snag / 68 * 100}%;background:#E8A33D"></i></span><span class="mute" style="font-size:11px">ملاحظات: <b style="color:var(--wn)">${i.snag}</b> · غير مستلمة: <b>${i.pend}</b></span></span>${ic.chev}</button>`).join('')}
  <div class="h2"><h2>متابعة الملاحظات</h2><button class="lnk" data-a="go" data-n="snags">عرض الكل</button></div>
  <div class="tiles">${[['open', so, 'بانتظار الإصلاح', 'var(--wn)'], ['fixed', sf, 'تنتظر فحصك', 'var(--acc)'], ['closed', sc, 'مغلقة', 'var(--ok)']].map(([k, n, l, c]) => `<button class="card" style="gap:0;text-align:right" data-a="snagtab" data-st="${k}"><b style="font-size:20px;color:${c}">${n}</b><span class="mute" style="font-size:11px">${l}</span></button>`).join('')}</div></div>`;
}

function vBldg() {
  const b = S.v.b, i = bInfo(b), f = S.v.filter, fore = S.role === 'fore'; let rows = '';
  for (let fl = FL; fl >= 1; fl--) { rows += `<div class="grid"><b style="font-size:13px;color:var(--acc)">ط ${fl}</b>`; for (let a = 1; a <= AP; a++) { const id = b + '-' + fl + '-' + a, s = aptInfo(id).status; rows += `<button class="cell s-${s} ${f !== 'all' && f !== s ? 'dim' : ''}" data-a="apt" data-id="${id}" aria-label="الطابق ${fl} الشقة ${a} - ${ST[s][0]}">${a}</button>`; } rows += '</div>'; }
  return header({ title: `البناية <span class="lat">${b}</span>`, sub: '17 طابق · 68 شقة', back: fore ? 'fhome' : 'home',
    extra: `<div class="seg">${B.map(x => `<button class="${x === b ? 'on' : ''}" data-a="bldg" data-b="${x}">${x}</button>`).join('')}</div><div class="tiles"><div class="tile"><b style="color:#9BE8BE">${i.done}</b><span>مكتملة</span></div><div class="tile"><b style="color:#FFC46B">${i.snag}</b><span>بيها ملاحظات</span></div><div class="tile"><b>${i.pend}</b><span>غير مستلمة</span></div></div>` }) +
  `<div class="wrap">${staleNote()}<div class="pills">${[['all', 'الكل'], ['done', 'مكتملة'], ['snag', 'بيها ملاحظات'], ['pend', 'غير مستلمة']].map(([k, l]) => `<button class="${f === k ? 'on' : ''}" data-a="filter" data-f="${k}">${l}</button>`).join('')}</div>
  <div class="grid mute" style="font-size:11px;text-align:center"><span style="text-align:right">الطابق</span><span>1</span><span>2</span><span>3</span><span>4</span></div>${rows}</div>`;
}

function thumbs(ids) { return ids && ids.length ? `<div class="thumbs">${ids.map(x => `<button data-a="lb" data-id="${esc(x)}" aria-label="عرض الصورة"><img data-ph="${esc(x)}" alt="صورة ملاحظة"${S.photos[x] ? ` src="${S.photos[x]}"` : ''}></button>`).join('')}</div>` : ''; }
const okImg = s => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
function hydrate(root) { root.querySelectorAll('img[data-ph]').forEach(img => { const id = img.dataset.ph; if (S.photos[id]) { if (!img.src) img.src = S.photos[id]; return; }
  D.getPhoto(id).then(d => { if (okImg(d)) { S.photos[id] = d; document.querySelectorAll(`img[data-ph="${CSS.escape(id)}"]`).forEach(x => { x.src = d; }); } }).catch(() => {}); }); }

function vApt() {
  const id = S.v.apt, inf = aptInfo(id), ro = S.role !== 'eng', sn = snagsOf(id).filter(s => s.status !== 'closed'); const pend = newSubs().filter(s => s.apt === id).length;
  const baths = BATHS.map(b => { const r = inf.res[b] || {}, done = ITEMS.filter(([k]) => r[k]).length, fl = ITEMS.filter(([k]) => r[k] === 'fail').length; const tg = fl ? ['ملاحظات ' + fl, 'c-wn'] : done === 7 ? ['مطابق', 'c-ok'] : ['ناقص', 'c-pend']; const open = S.v.open === b;
    return `<div class="acc"><button class="acch" data-a="open" data-b="${b}" aria-expanded="${open}"><span style="flex:1;font-weight:700">الحمام ${b}</span><span class="chip ${tg[1]}">${tg[0]}</span><span class="mute">${done} / 7</span></button>${open ? ITEMS.map(([k, t]) => { const v = r[k], its = sn.filter(s => String(s.b) === String(b) && s.it === k);
      return `<div class="it"><div class="row"><span class="t">${t}</span>${ro ? `<span class="chip ${v === 'ok' ? 'c-ok' : v === 'fail' ? 'c-wn' : 'c-pend'}">${v === 'ok' ? 'مطابق' : v === 'fail' ? 'ملاحظة' : '—'}</span>` : `<button class="yn y ${v === 'ok' ? 'on' : ''}" data-a="eok" data-b="${b}" data-k="${k}" aria-label="مطابق">${ic.yes}</button><button class="yn n ${v === 'fail' ? 'on' : ''}" data-a="efail" data-b="${b}" data-k="${k}" aria-label="غير مطابق">${ic.no}</button>`}</div>
      ${its.map(s => `<div class="note c-wn" style="flex-direction:column;align-items:stretch;gap:6px"><span>${esc(s.text)} <span class="chip ${s.status === 'fixed' ? 'c-p' : 'c-wn'}">${s.status === 'fixed' ? 'تصلّحت · تنتظر فحصك' : 'بانتظار الإصلاح'}</span></span>${thumbs(s.photos)}</div>`).join('')}</div>`; }).join('') : ''}</div>`; }).join('');
  const can = inf.done === TOTAL && inf.failN === 0 && inf.open === 0;
  return header({ title: `الشقة ${esc(id.split('-')[2] || '')}`, sub: esc(id.replace(/^(C\d)-(\d+)-(\d)$/, 'البناية $1 · الطابق $2')), back: 'bldg', right: `<span class="chip ${ST[inf.status][1]}">${ST[inf.status][0]}</span>`,
    extra: `<div><div class="row" style="justify-content:space-between;color:#D9D1EC;font-size:12px"><span>بنود الفحص</span><b style="color:#fff">${inf.done} / ${TOTAL} · ملاحظات مفتوحة ${Math.max(inf.open, inf.failN)}</b></div><div class="bar" style="height:6px;margin-top:6px;background:var(--p2)"><i style="width:${inf.done / TOTAL * 100}%;background:#fff"></i></div></div>` }) +
  `<div class="wrap" style="padding-bottom:${ro ? 16 : 120}px">${staleNote()}${pend ? `<button class="note c-p" style="border:0;text-align:right" data-a="go" data-n="review"><span style="flex:1">${pend} تحديث من الفورمن على هذي الشقة بانتظارك</span>${ic.chev}</button>` : ''}${baths}</div>
  ${ro ? '' : `<div class="foot" style="bottom:68px"><div class="row">${inf.approved ? `<button class="btn ok" style="flex:1" disabled>تم الاستلام النهائي ✓</button><button class="btn bad" data-a="unapprove">إلغاء الاعتماد</button>` : `<button class="btn ok" style="flex:1" data-a="approve" ${can ? '' : 'disabled'}>اعتماد الاستلام النهائي</button>`}</div><span class="mute" style="text-align:center;font-size:11px">${inf.approved ? 'الشقة مكتملة الاستلام' : can ? 'كل البنود مطابقة، تكدر تعتمد' : 'الاعتماد يتفعّل بعد فحص كل البنود وإغلاق الملاحظات'}</span></div>`}`;
}

function vSnags() {
  const st = S.v.st, sb = S.v.sb, inB = Object.values(S.snags).filter(s => sb === 'all' || String(s.apt).startsWith(sb + '-')).sort((a, b) => (b.at || 0) - (a.at || 0)); const list = inB.filter(s => s.status === st);
  return header({ title: 'متابعة الملاحظات', sub: 'من الملاحظة لحد الإصلاح والإغلاق', back: 'home', extra: `<div class="seg">${[['all', 'الكل'], ...B.map(x => [x, x])].map(([k, l]) => `<button class="${sb === k ? 'on' : ''}" data-a="sb" data-b="${k}">${l}</button>`).join('')}</div>` }) +
  `<div class="wrap"><div class="tiles">${[['open', 'بانتظار الإصلاح', '#9A4A06'], ['fixed', 'تنتظر فحصك', '#3B2667'], ['closed', 'مغلقة', '#1F7A4D']].map(([k, l, c]) => `<button data-a="snagtab" data-st="${k}" style="height:58px;border-radius:12px;display:flex;flex-direction:column;align-items:center;justify-content:center;${st === k ? `background:${c};color:#fff;border:1px solid ${c}` : `background:var(--card);color:var(--ink);border:1px solid var(--pendbd)`}"><b style="font-size:17px">${inB.filter(s => s.status === k).length}</b><span style="font-size:11px">${l}</span></button>`).join('')}</div>
  ${list.length ? list.map(s => `<div class="card"><div class="row"><button class="chip c-p" style="border:0;min-height:30px" data-a="apt" data-id="${esc(s.apt)}">${esc(lbl(s.apt))}</button><b style="flex:1;font-size:13px">الحمام ${esc(s.b)}</b><span class="mute">${ago(s.at)}</span></div><span class="mute">${esc(IT[s.it] || '')}</span><span style="font-size:14px">${esc(s.text)}</span>${thumbs(s.photos)}<span class="mute" style="font-size:11px">${s.src === 'fore' ? 'من الفورمن: ' + esc(nameOf(s.by)) : 'سجلها المهندس'}</span>
   ${s.status === 'open' ? `<button class="btn" data-a="sfix" data-id="${esc(s.id)}">تم الإصلاح · حوّلها لإعادة الفحص</button>` : s.status === 'fixed' ? `<div class="row"><button class="btn ok" style="flex:1.4" data-a="sclose" data-id="${esc(s.id)}">فحصتها · إغلاق</button><button class="btn bad" style="flex:1" data-a="sopen" data-id="${esc(s.id)}">ما تصلّحت</button></div>` : `<span class="chip c-ok" style="align-self:flex-start">مغلقة ${ago(s.closedAt)}</span>`}</div>`).join('') : `<div class="empty">ماكو ملاحظات بهذي الحالة</div>`}</div>`;
}

function groupSubs(list) { const g = {}; for (const s of list) { const k = s.v === 'ok' ? [s.by, s.apt, s.b, 'ok', s.rv ? s.rv.status : ''].join('|') : s.id; (g[k] = g[k] || []).push(s); } return Object.values(g).sort((a, b) => (b[0].at || 0) - (a[0].at || 0)); }
function vReview() {
  const tab = S.v.rt; const all = allSubs(); const list = tab === 'new' ? all.filter(s => !s.rv) : all.filter(s => s.rv).sort((a, b) => (b.rv.at || 0) - (a.rv.at || 0)).slice(0, 80);
  const groups = groupSubs(list);
  return header({ title: 'تحديثات الفورمن', sub: 'تصل مباشرة من تطبيق الفورمن', back: 'home', extra: `<div class="seg"><button class="${tab === 'new' ? 'on' : ''}" data-a="rt" data-t="new">بانتظار الاعتماد ${all.filter(s => !s.rv).length}</button><button class="${tab === 'done' ? 'on' : ''}" data-a="rt" data-t="done">تمت مراجعتها</button></div>` }) +
  `<div class="wrap"><div class="note c-p" style="font-size:12px">${ic.lock} الاعتماد والتعديل والإرجاع من صلاحية المهندس فقط</div>
  ${groups.length ? groups.map(g => { const s = g[0], r = s.rv, ok = s.v === 'ok'; const keys = g.map(x => x.id).join(',');
    return `<div class="card"><div class="row"><button class="chip c-p" style="border:0;min-height:30px" data-a="apt" data-id="${esc(s.apt)}">${esc(lbl(s.apt))}</button><b style="flex:1;font-size:13px">الحمام ${esc(s.b)}</b>${r ? `<span class="chip ${r.status === 'ok' ? 'c-ok' : 'c-bad'}">${r.status === 'ok' ? 'معتمد' : 'مُرجع'}</span>` : `<span class="chip c-wn">جديد</span>`}</div>
    ${ok ? `<span style="font-size:14px">✓ ${g.length} بند مطابق: <span class="mute">${g.map(x => esc(IT[x.it] || x.it)).join('، ')}</span></span>` : `<span class="mute">${esc(IT[s.it] || '')}</span><span style="font-size:14px">${esc(s.text)}</span>${thumbs(s.photos)}`}
    <span class="mute" style="font-size:11px">${esc(nameOf(s.by))} · ${ago(s.at)}${r && r.note ? ' · ملاحظة المهندس: ' + esc(r.note) : ''}</span>
    ${!r ? `<div class="row"><button class="btn ok" style="flex:1" data-a="rok" data-keys="${esc(keys)}">اعتماد</button><button class="btn" style="flex:1" data-a="apt" data-id="${esc(s.apt)}">تعديل</button><button class="btn bad" style="flex:1" data-a="rback" data-keys="${esc(keys)}">إرجاع</button></div>` : ''}</div>`; }).join('') : `<div class="empty">${tab === 'new' ? 'ماكو تحديثات جديدة' : 'لسه ماكو مراجعات'}</div>`}</div>`;
}

function vUsers() {
  const us = Object.values(S.users).filter(u => !D.isEngEmail(u.email)).sort((a, b) => (a.role === 'pending' ? -1 : 1) - (b.role === 'pending' ? -1 : 1) || (b.at || 0) - (a.at || 0));
  const RL = { pending: ['بانتظار موافقتك', 'c-wn'], fore: ['فورمن مفعّل', 'c-ok'], blocked: ['موقوف', 'c-bad'] };
  return header({ title: 'الحسابات', sub: 'وافق على حسابات الفورمنية أو أوقفها', back: 'home' }) +
  `<div class="wrap"><div class="note c-p" style="font-size:13px">ارسل رابط التطبيق للفورمن. يسوي حساب بإيميله، ويطلع هنا حتى توافق عليه.</div>
  ${us.length ? us.map(u => { const r = RL[u.role] || RL.pending; return `<div class="card"><div class="row"><b style="flex:1">${esc(u.name || 'بدون اسم')}</b><span class="chip ${r[1]}">${r[0]}</span></div><span class="mute lat" style="text-align:right">${esc(u.email)}</span>
    <div class="row">${u.role !== 'fore' ? `<button class="btn ok" style="flex:1" data-a="role" data-u="${esc(u.id)}" data-r="fore">تفعيل كفورمن</button>` : ''}${u.role !== 'blocked' ? `<button class="btn bad" style="flex:1" data-a="role" data-u="${esc(u.id)}" data-r="blocked">إيقاف</button>` : ''}</div></div>`; }).join('') : '<div class="empty">لسه ماكو حسابات</div>'}</div>`;
}

/* foreman */
function vFHome() {
  const mine = mySubs(), back = mine.filter(s => (s.rv || {}).status === 'back'), wait = mine.filter(s => !s.rv).length, okd = mine.filter(s => (s.rv || {}).status === 'ok').length;
  return header({ title: 'أهلاً ' + esc((S.me && S.me.name) || ''), sub: 'فورمن · استلام ورفع صور فقط', right: `<button class="ib" data-a="menu" aria-label="القائمة">${ic.menu}</button>`, extra: `<div class="tiles"><div class="tile"><b>${wait}</b><span>بانتظار المهندس</span></div><div class="tile"><b style="color:#9BE8BE">${okd}</b><span>معتمدة</span></div><div class="tile"><b style="color:#FFB4AE">${back.length}</b><span>مُرجعة للتصحيح</span></div></div>` }) +
  `<div class="wrap">${staleNote()}
  ${back.map(s => `<button class="note c-bad" style="border:0;text-align:right;flex-direction:column;align-items:stretch" data-a="apt" data-id="${esc(s.apt)}"><b>${esc(lbl(s.apt))} · الحمام ${esc(s.b)} · أرجعها المهندس</b><span style="font-size:12px">${esc(IT[s.it] || '')}${s.rv.note ? ' — ' + esc(s.rv.note) : ''}</span></button>`).join('')}
  <div class="h2"><h2>اختر البناية</h2></div>
  ${B.map(b => { const i = bInfo(b); return `<button class="bcard" data-a="bldg" data-b="${b}"><span class="bcode">${b}</span><span style="flex:1;display:flex;flex-direction:column"><b>البناية ${b}</b><span class="mute">مكتملة ${i.done} · ملاحظات ${i.snag} · غير مستلمة ${i.pend}</span></span>${ic.chev}</button>`; }).join('')}
  <div class="note c-p" style="font-size:12px">${ic.lock} تكدر تفحص البنود وترفع صور الملاحظات. التعديل والاعتماد من صلاحية المهندس.</div></div>`;
}
const draftOf = id => S.draft[id] || (S.draft[id] = {});
function vFApt() {
  const id = S.v.apt, inf = aptInfo(id), d = draftOf(id); const pendKey = new Set(mySubs().filter(s => s.apt === id && !s.rv).map(s => s.b + '|' + s.it));
  let nDraft = 0; for (const b in d) for (const k in d[b]) nDraft++;
  const baths = BATHS.map(b => { const r = inf.res[b] || {}, open = S.v.open === b; const done = ITEMS.filter(([k]) => r[k]).length;
    return `<div class="acc"><button class="acch" data-a="open" data-b="${b}" aria-expanded="${open}"><span style="flex:1;font-weight:700">الحمام ${b}</span><span class="mute">عند المهندس ${done} / 7</span></button>${open ? ITEMS.map(([k, t]) => { const ev = r[k], dv = d[b] && d[b][k]; let right;
      if (inf.approved) right = `<span class="lock">${ic.lock}مستلمة</span>`; else if (pendKey.has(b + '|' + k)) right = `<span class="lock">${ic.lock}مُرسل</span>`; else if (ev === 'ok') right = `<span class="lock">${ic.lock}معتمد مطابق</span>`;
      else right = `<button class="yn y ${dv && dv.v === 'ok' ? 'on' : ''}" data-a="fok" data-b="${b}" data-k="${k}" aria-label="مطابق">${ic.yes}</button><button class="yn n ${dv && dv.v === 'fail' ? 'on' : ''}" data-a="ffail" data-b="${b}" data-k="${k}" aria-label="غير مطابق">${ic.no}</button>`;
      return `<div class="it"><div class="row"><span class="t">${t}</span>${right}</div>${ev === 'fail' ? `<span class="chip c-wn" style="align-self:flex-start">عليها ملاحظة عند المهندس</span>` : ''}${dv && dv.v === 'fail' ? `<div class="note c-wn" style="flex-direction:column;align-items:stretch;gap:6px"><span>${esc(dv.text)}</span>${thumbs(dv.photos)}</div>` : ''}</div>`; }).join('') : ''}</div>`; }).join('');
  return header({ title: `استلام الشقة ${esc(id.split('-')[2] || '')}`, sub: esc(id.replace(/^(C\d)-(\d+)-(\d)$/, 'البناية $1 · الطابق $2')) + ' · 3 حمامات', back: 'bldg', right: `<span class="chip ${ST[inf.status][1]}">${ST[inf.status][0]}</span>`, extra: `<div class="note" style="background:var(--p2);color:#E9E4F5;font-size:11px;padding:8px 10px">${ic.lock} البند بعد الإرسال يُقفل، وتعديله من صلاحية المهندس فقط</div>` }) +
  `<div class="wrap" style="padding-bottom:130px">${staleNote()}${baths}</div>
  <div class="foot" style="bottom:68px"><button class="btn pri" data-a="fsend" ${nDraft && !S.busy ? '' : 'disabled'}>${S.busy ? 'جاري الإرسال…' : nDraft ? 'إرسال ' + nDraft + ' بند للمهندس' : 'أشّر البنود حتى ترسلها'}</button><span class="mute" style="text-align:center;font-size:11px">يوصل للمهندس فوراً، أو أول ما يرجع الإنترنت</span></div>`;
}
function vFSubs() {
  const mine = mySubs().sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 100);
  return header({ title: 'إرسالاتي', sub: 'حالة كل بند أرسلته', back: 'fhome' }) + `<div class="wrap">${mine.length ? mine.map(s => { const r = s.rv; return `<div class="card"><div class="row"><button class="chip c-p" style="border:0;min-height:30px" data-a="apt" data-id="${esc(s.apt)}">${esc(lbl(s.apt))}</button><b style="flex:1;font-size:13px">الحمام ${esc(s.b)}</b><span class="chip ${!r ? 'c-wn' : r.status === 'ok' ? 'c-ok' : 'c-bad'}">${!r ? 'بانتظار المهندس' : r.status === 'ok' ? 'معتمد' : 'مُرجع'}</span></div><span style="font-size:13px">${s.v === 'ok' ? '✓ ' : '✗ '}${esc(IT[s.it] || '')}</span>${s.v === 'fail' ? `<span class="mute">${esc(s.text)}</span>${thumbs(s.photos)}` : ''}${r && r.note ? `<span class="note c-bad" style="font-size:12px">ملاحظة المهندس: ${esc(r.note)}</span>` : ''}<span class="mute" style="font-size:11px">${ago(s.at)}</span></div>`; }).join('') : '<div class="empty">لسه ما أرسلت شي</div>'}</div>`;
}

/* auth & status screens */
function vAuth() {
  const m = S.authMode;
  return `<div class="auth"><div class="lg">${logo}<div class="brand" style="color:var(--acc)">EMPEROR</div><span class="mute">الاستلام النهائي · Emperor Hills</span></div>
  <form id="af" class="card" style="gap:12px" novalidate>
  <h1 style="margin:0;font-size:18px">${m === 'login' ? 'تسجيل الدخول' : m === 'reg' ? 'حساب جديد' : 'نسيت الرمز'}</h1>
  ${m === 'reg' ? '<label class="fld">الاسم<input name="name" autocomplete="name" required></label>' : ''}
  <label class="fld">الإيميل<input name="email" type="email" dir="ltr" autocomplete="email" required></label>
  ${m !== 'reset' ? `<label class="fld">الرمز<input name="pw" type="password" dir="ltr" autocomplete="${m === 'reg' ? 'new-password' : 'current-password'}" required minlength="6"></label>` : ''}
  <div class="err" id="aerr" role="alert"></div>
  <button class="btn pri" type="submit">${m === 'login' ? 'دخول' : m === 'reg' ? 'إنشاء الحساب' : 'إرسال رابط تغيير الرمز'}</button></form>
  <div class="row" style="justify-content:center;flex-wrap:wrap">${m !== 'login' ? '<button class="lnk" data-a="am" data-m="login">عندي حساب</button>' : '<button class="lnk" data-a="am" data-m="reg">سوّي حساب جديد</button><button class="lnk" data-a="am" data-m="reset">نسيت الرمز</button>'}</div>
  <span class="mute" style="text-align:center">الفورمن يسوي حساب، والمهندس يوافق عليه من التطبيق.</span></div>`;
}
const vMsg = (title, body, out) => `<div class="boot">${logo}<b style="font-size:17px">${title}</b><span class="mute" style="max-width:340px">${body}</span>${out ? '<button class="btn" data-a="logout">تسجيل خروج</button>' : ''}</div>`;

function render() {
  if (!D.configured) { app.innerHTML = vMsg('التطبيق يحتاج إعداد', 'افتح ملف config.js وحط إعدادات Firebase وإيميل المهندس. الشرح الكامل بملف README.'); return; }
  if (S.role === null) return;
  if (S.role === 'out') { app.innerHTML = vAuth(); return; }
  if (S.role === 'pending') { app.innerHTML = vMsg('بانتظار موافقة المهندس', 'انسوى حسابك. أول ما يوافق المهندس عليه، التطبيق ينفتح وحده.', true); return; }
  if (S.role === 'blocked') { app.innerHTML = vMsg('الحساب موقوف', 'راجع المهندس حتى يفعّل حسابك.', true); return; }
  const v = S.v.n; const map = { home: vHome, bldg: vBldg, apt: S.role === 'fore' ? vFApt : vApt, snags: vSnags, review: vReview, users: vUsers, fhome: vFHome, fsubs: vFSubs };
  const y = window.scrollY; app.innerHTML = (map[v] || (S.role === 'fore' ? vFHome : vHome))() + nav(); if (S._keep) window.scrollTo(0, y); S._keep = false; hydrate(app);
}
function go(n, keep) { S.v.n = n; S._keep = !!keep; render(); if (!keep) window.scrollTo(0, 0); }

/* ---------- sheet ---------- */
function openSheet(html) { sheet.innerHTML = `<div class="scrim" data-a="close"></div><div class="sh" role="dialog" aria-modal="true">${html}</div>`; sheet.classList.add('show'); hydrate(sheet); const t = sheet.querySelector('textarea'); if (t) setTimeout(() => t.focus(), 50); }
function closeSheet() { sheet.classList.remove('show'); sheet.innerHTML = ''; S.sheet = null; }
function noteSheet(title, sub, needPhoto, onSave, initial) {
  S.sheet = { photos: [], uploading: 0, needPhoto, onSave };
  openSheet(`<h3>${title}</h3><span class="mute">${sub}</span><label class="mute" for="nt">وصف الملاحظة</label><textarea id="nt" placeholder="شنو المشكلة ووين بالضبط">${esc(initial || '')}</textarea>
  <span class="mute">الصور${needPhoto ? ' (لازم صورة وحدة على الأقل)' : ''}</span><div class="thumbs" id="ph"></div><div class="row"><label class="upl">${ic.cam}كاميرا<input type="file" accept="image/*" capture="environment" data-up="1"></label><label class="upl">${ic.list}المعرض<input type="file" accept="image/*" multiple data-up="1"></label></div>
  <div class="row"><button class="btn pri" style="flex:1" data-a="ssave">حفظ</button><button class="btn" data-a="close">إلغاء</button></div>`);
}
function drawPh() { const el = document.getElementById('ph'); if (!el || !S.sheet) return; el.innerHTML = S.sheet.photos.map(x => `<img src="${S.photos[x]}" alt="صورة مرفوعة">`).join('') + (S.sheet.uploading ? `<span class="mute">جاري التجهيز (${S.sheet.uploading})…</span>` : ''); }
async function toDataUrl(file, max, q) {
  const bmp = await createImageBitmap(file); const k = Math.min(1, max / Math.max(bmp.width, bmp.height)); const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q);
}
sheet.addEventListener('change', async e => {
  const inp = e.target.closest('[data-up]'); if (!inp || !S.sheet) return; const files = [...inp.files]; inp.value = '';
  for (const f of files) { S.sheet.uploading++; drawPh();
    try { let d = await toDataUrl(f, 1280, 0.7); if (d.length > 900000) d = await toDataUrl(f, 900, 0.6); if (d.length > 950000) throw new Error('big');
      const id = await D.addPhoto(d, S.uid); S.photos[id] = d; if (S.sheet) S.sheet.photos.push(id);
    } catch (err) { console.error(err); toast('ما انحفظت الصورة، جرب صورة ثانية'); }
    if (S.sheet) { S.sheet.uploading--; drawPh(); } }
});
sheet.addEventListener('click', async e => {
  const t = e.target.closest('[data-a]'); if (!t) return; const a = t.dataset.a;
  if (a === 'close') return closeSheet();
  if (a === 'logout') { closeSheet(); return D.logout(); }
  if (a === 'ssave') { const s = S.sheet; if (!s) return; const text = (document.getElementById('nt').value || '').trim(); if (!text) { toast('اكتب وصف الملاحظة'); return; } if (s.uploading) { toast('انتظر حتى تكمل الصور'); return; } if (s.needPhoto && !s.photos.length) { toast('صوّر الملاحظة أولاً'); return; }
    const fn = s.onSave; closeSheet(); await fn(text, s.photos.slice()); }
  if (a === 'cfm') { const fn = S.sheet && S.sheet.onSave; closeSheet(); if (fn) await fn(); }
  if (a === 'rsave') { const fn = S.sheet && S.sheet.onSave; const text = (document.getElementById('nt').value || '').trim(); closeSheet(); if (fn) await fn(text); }
});
function confirmSheet(title, body, label, fn) { S.sheet = { onSave: fn }; openSheet(`<h3>${title}</h3><span>${body}</span><div class="row"><button class="btn pri" style="flex:1" data-a="cfm">${label}</button><button class="btn" data-a="close">إلغاء</button></div>`); }

/* ---------- writes ---------- */
function saveApt(id, mut) { const cur = clone(S.apts[id]); cur.res = cur.res || {}; mut(cur); cur.id = id; cur.at = now(); cur.by = S.uid; S.apts = { ...S.apts, [id]: cur }; render(); D.setApt(id, cur).catch(fail); }
function saveSnag(s) { S.snags = { ...S.snags, [s.id]: s }; render(); D.setSnag(s.id, s).catch(fail); }
function setRes(cur, b, k, v) { cur.res[b] = cur.res[b] || {}; if (v) cur.res[b][k] = v; else delete cur.res[b][k]; cur.approved = false; }
function closeItemSnags(apt, b, k) { for (const s of snagsOf(apt).filter(s => String(s.b) === String(b) && s.it === k && s.status !== 'closed')) saveSnag({ ...s, status: 'closed', closedAt: now() }); }

/* ---------- actions ---------- */
const ENG_ONLY = /^(eok|efail|approve|unapprove|sfix|sopen|sclose|rok|rback|role)$/;
const A = {
  go: d => go(d.n),
  am: d => { S.authMode = d.m; render(); },
  logout: () => D.logout(),
  menu: () => openSheet(`<h3>${esc((S.me && S.me.name) || '')}</h3><span class="mute lat" style="text-align:right">${esc(S.email)}</span>
    ${S.role === 'eng' ? `<b>شلون تضيف فورمن</b><ol class="steps"><li>ارسل رابط هذا التطبيق للفورمن.</li><li>يفتحه ويختار "سوّي حساب جديد" بإيميله.</li><li>يطلعلك بشاشة الحسابات، وتضغط "تفعيل كفورمن".</li></ol><span class="mute">السيرفر نفسه يمنع الفورمن من تعديل حالة الشقق أو الملاحظات أو الاعتمادات.</span>` : ''}
    <b>تنصيب على الموبايل</b><span class="mute">أندرويد: من قائمة المتصفح اختار "إضافة إلى الشاشة الرئيسية". آيفون (Safari): زر المشاركة ثم "إضافة إلى الشاشة الرئيسية".</span>
    <div class="row"><button class="btn bad" style="flex:1" data-a="logout">تسجيل خروج</button><button class="btn" data-a="close">إغلاق</button></div>`),
  bldg: d => { S.v.b = d.b; S.v.filter = 'all'; go('bldg'); },
  filter: d => { S.v.filter = d.f; go('bldg', true); },
  apt: d => { S.v.apt = d.id; S.v.open = 1; go('apt'); },
  open: d => { const b = +d.b; S.v.open = S.v.open === b ? 0 : b; go(S.v.n, true); },
  snagtab: d => { S.v.st = d.st; go('snags', S.v.n === 'snags'); },
  sb: d => { S.v.sb = d.b; go('snags', true); },
  rt: d => { S.v.rt = d.t; go('review', true); },
  lb: d => { const src = S.photos[d.id]; if (!src) return; openSheet(`<div class="lb" data-a="close"><img src="${src}" alt="صورة الملاحظة"></div>`); sheet.querySelector('.sh').style.cssText = 'inset:0;max-width:none;border-radius:0;padding:0;background:#000;max-height:none'; },
  role: d => { const u = S.users[d.u]; if (!u) return; S.users = { ...S.users, [d.u]: { ...u, role: d.r } }; render(); D.setRole(d.u, d.r).then(() => toast(d.r === 'fore' ? 'تفعّل الحساب' : 'توقف الحساب')).catch(fail); },
  eok: d => { const id = S.v.apt, inf = aptInfo(id), cur = (inf.res[d.b] || {})[d.k]; const open = snagsOf(id).filter(s => String(s.b) === d.b && s.it === d.k && s.status !== 'closed');
    if (cur === 'fail' || open.length) { confirmSheet('تأكيد الإصلاح', 'البند عليه ملاحظة مفتوحة. إذا فحصته وصار مطابق، الملاحظة راح تنغلق.', 'مطابق · إغلاق الملاحظة', () => { closeItemSnags(id, d.b, d.k); saveApt(id, c => setRes(c, d.b, d.k, 'ok')); }); return; }
    saveApt(id, c => setRes(c, d.b, d.k, cur === 'ok' ? null : 'ok')); },
  efail: d => { const id = S.v.apt; noteSheet('تسجيل ملاحظة', `${esc(lbl(id))} · الحمام ${d.b} · ${IT[d.k]}`, false, (text, photos) => { const sid = safeId(id + '_' + d.b + d.k + '_' + now()); saveSnag({ id: sid, apt: id, b: +d.b, it: d.k, text, photos, status: 'open', at: now(), src: 'eng', by: S.uid }); saveApt(id, c => setRes(c, d.b, d.k, 'fail')); }); },
  approve: () => { const id = S.v.apt; confirmSheet('اعتماد الاستلام النهائي', `راح تصير ${esc(lbl(id))} مكتملة الاستلام.`, 'اعتماد', () => saveApt(id, c => { c.approved = true; c.approvedAt = now(); })); },
  unapprove: () => { const id = S.v.apt; confirmSheet('إلغاء الاعتماد', 'الشقة ترجع غير مكتملة لحد ما تعتمدها مرة ثانية.', 'إلغاء الاعتماد', () => saveApt(id, c => { c.approved = false; })); },
  sfix: d => { const s = S.snags[d.id]; if (s) saveSnag({ ...s, status: 'fixed', fixedAt: now() }); },
  sopen: d => { const s = S.snags[d.id]; if (s) saveSnag({ ...s, status: 'open' }); },
  sclose: d => { const s = S.snags[d.id]; if (!s) return; saveSnag({ ...s, status: 'closed', closedAt: now() }); const still = snagsOf(s.apt).some(x => x.id !== s.id && String(x.b) === String(s.b) && x.it === s.it && x.status !== 'closed'); if (!still) saveApt(s.apt, c => setRes(c, s.b, s.it, 'ok')); },
  rok: d => { const keys = d.keys.split(','), subs = allSubs().filter(s => keys.includes(s.id)); if (!subs.length) return; const apt = subs[0].apt;
    for (const s of subs.filter(x => x.v === 'fail')) saveSnag({ id: safeId('f_' + s.id), apt: s.apt, b: +s.b, it: s.it, text: s.text || '', photos: s.photos || [], status: 'open', at: s.at || now(), src: 'fore', by: s.by });
    saveApt(apt, c => { for (const s of subs) { const cur = (c.res[s.b] || {})[s.it]; if (s.v === 'ok' && cur === 'fail') continue; setRes(c, s.b, s.it, s.v); } });
    for (const s of subs) { const rv = { status: 'ok', at: now() }; S.subs = { ...S.subs, [s.id]: { ...s, rv } }; D.reviewSub(s.id, rv).catch(fail); } render(); toast('تم الاعتماد'); },
  rback: d => { const keys = d.keys.split(','); S.sheet = { onSave: note => { for (const k of keys) { const s = S.subs[k]; if (!s) continue; const rv = { status: 'back', note, at: now() }; S.subs = { ...S.subs, [k]: { ...s, rv } }; D.reviewSub(k, rv).catch(fail); } render(); toast('رجعت للفورمن'); } };
    openSheet(`<h3>إرجاع للفورمن</h3><label class="mute" for="nt">سبب الإرجاع (يوصله)</label><textarea id="nt" placeholder="مثلاً: الصورة غير واضحة، صوّر من قريب"></textarea><div class="row"><button class="btn pri" style="flex:1" data-a="rsave">إرجاع</button><button class="btn" data-a="close">إلغاء</button></div>`); },
  fok: d => { const dr = draftOf(S.v.apt); dr[d.b] = dr[d.b] || {}; if (dr[d.b][d.k] && dr[d.b][d.k].v === 'ok') delete dr[d.b][d.k]; else dr[d.b][d.k] = { v: 'ok' }; saveDraft(); go('apt', true); },
  ffail: d => { const id = S.v.apt, dr = draftOf(id); const cur = dr[d.b] && dr[d.b][d.k]; noteSheet('رفع ملاحظة', `${esc(lbl(id))} · الحمام ${d.b} · ${IT[d.k]}`, true, (text, photos) => { dr[d.b] = dr[d.b] || {}; dr[d.b][d.k] = { v: 'fail', text, photos }; saveDraft(); go('apt', true); }, cur && cur.text); },
  fsend: () => { if (S.busy) return; const id = S.v.apt, dr = draftOf(id); const items = []; for (const b in dr) for (const k in dr[b]) items.push([b, k, dr[b][k]]); if (!items.length) return;
    for (const [b, k, x] of items) { const sid = safeId(id + '_' + b + k + '_' + now() + '_' + Math.random().toString(36).slice(2, 6)); const doc = { id: sid, apt: id, b: +b, it: k, v: x.v, text: x.text || '', photos: x.photos || [], at: now(), by: S.uid };
      S.subs = { ...S.subs, [sid]: doc }; D.addSub(sid, doc).catch(fail); delete dr[b][k]; }
    saveDraft(); render(); toast('انرسل ' + items.length + ' بند للمهندس'); }
};
app.addEventListener('click', e => { const t = e.target.closest('[data-a]'); if (!t || t.disabled) return; const f = A[t.dataset.a]; if (!f) return; if (ENG_ONLY.test(t.dataset.a) && S.role !== 'eng') return; f(t.dataset); });
app.addEventListener('submit', async e => {
  if (e.target.id !== 'af') return; e.preventDefault(); const fd = new FormData(e.target), err = document.getElementById('aerr'), btn = e.target.querySelector('button[type=submit]');
  const email = String(fd.get('email') || ''), pw = String(fd.get('pw') || ''), name = String(fd.get('name') || '');
  if (!email) { err.textContent = 'اكتب الإيميل'; return; } if (S.authMode === 'reg' && !name.trim()) { err.textContent = 'اكتب اسمك'; return; }
  btn.disabled = true; err.textContent = '';
  try { if (S.authMode === 'login') await D.login(email, pw); else if (S.authMode === 'reg') await D.register(name, email, pw); else { await D.resetPw(email); err.style.color = 'var(--ok)'; err.textContent = 'انرسل رابط تغيير الرمز لإيميلك'; } }
  catch (x) { err.textContent = AUTHERR[x.code] || 'صار خطأ، حاول مرة ثانية'; }
  btn.disabled = false;
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && sheet.classList.contains('show')) closeSheet(); });
function saveDraft() { try { localStorage.setItem('emp_draft_' + S.uid, JSON.stringify(S.draft)); } catch (e) {} }
function loadDraft() { try { S.draft = JSON.parse(localStorage.getItem('emp_draft_' + S.uid) || '{}') || {}; } catch (e) { S.draft = {}; } }

/* ---------- data wiring ---------- */
function stop() { S.unsubs.forEach(u => { try { u(); } catch (e) {} }); S.unsubs = []; }
function startData() {
  const err = e => { console.error(e); };
  const mark = cache => { S.stale = cache && !navigator.onLine; };
  S.unsubs.push(D.watchCol('apts', (m, c) => { S.apts = m; mark(c); render(); }, err));
  S.unsubs.push(D.watchCol('snags', (m, c) => { S.snags = m; mark(c); render(); }, err));
  if (S.role === 'eng') { S.unsubs.push(D.watchCol('subs', m => { S.subs = m; render(); }, err)); S.unsubs.push(D.watchCol('users', m => { S.users = m; render(); }, err)); }
  else S.unsubs.push(D.watchCol('subs', m => { S.subs = m; render(); }, err, ['by', '==', S.uid]));
}
window.addEventListener('online', () => { S.stale = false; render(); });
window.addEventListener('offline', () => { S.stale = true; render(); });

if (!D.configured) render();
else {
  let profUnsub = null;
  D.watchAuth(async user => {
    stop(); if (profUnsub) { profUnsub(); profUnsub = null; }
    if (!user) { S.role = 'out'; S.uid = null; S.me = null; render(); return; }
    S.uid = user.uid; S.email = user.email || ''; S.role = null; S.apts = {}; S.snags = {}; S.subs = {}; S.users = {}; loadDraft();
    S.me = await D.ensureProfile(user);
    const apply = p => { if (p) S.me = p; const prev = S.role; const r = D.isEngEmail(S.email) ? 'eng' : (S.me && S.me.role) || 'pending';
      S.role = r === 'eng' ? 'eng' : r === 'fore' ? 'fore' : r === 'blocked' ? 'blocked' : 'pending';
      if (prev !== S.role) { stop(); if (S.role === 'eng' || S.role === 'fore') { S.v.n = S.role === 'fore' ? 'fhome' : 'home'; startData(); } }
      render(); };
    apply(null);
    profUnsub = D.watchProfile(user.uid, apply);
  });
}
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
