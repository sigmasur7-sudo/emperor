// EMPEROR private file gateway. Pilot phase.
// Every file request: verify Firebase ID token -> load user -> check policy -> read R2.
// Nothing here is public. R2 is reached only through the FILES binding.

const LIMITS = { origMax: 8 * 1024 * 1024, dispMax: 1024 * 1024 };
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

// Pilot policy in code. Next phase moves this table to Firestore roles/{role}.
const POLICY = {
  eng:  { scope: 'all',      can: ['view', 'original', 'upload'] },
  fore: { scope: 'assigned', can: ['view', 'original', 'upload'] },
  mgr:  { scope: 'all',      can: ['view', 'original'] },
  // الزائر: عرض وتحميل الأصل فقط، بدون رفع. ينفتح على كل البنايات
  viewer: { scope: 'all',    can: ['view', 'original'] },
};

const enc = new TextEncoder();
const dec = new TextDecoder();
let tokenCache = { token: null, exp: 0 };

/* ---------- diagnostics: name of the failed stage only (no tokens, keys, ids or personal data) ---------- */
class StageError extends Error {
  constructor(stage, original) { super('stage:' + stage); this.stage = stage; this.original = original; }
}
// يسمّي المرحلة التي فشلت. إذا كانت المرحلة الداخلية مسمّاة أصلاً، تبقى تسميتها الأدق.
async function at(stage, fn) {
  try { return await fn(); } catch (e) { throw e instanceof StageError ? e : new StageError(stage, e); }
}
// السجل يحتوي اسم المرحلة واسم نوع الخطأ ورمز الحالة إن وُجد فقط. لا يحتوي رسالة الخطأ الكاملة.
function logFail(stage, e) {
  const m = /^(oauth|firestore \w+) (\d{3})$/.exec(String((e && e.message) || ''));
  const status = m ? Number(m[2]) : null;
  console.log(JSON.stringify({ ev: 'upload_fail', stage, err: (e && e.name) || 'Error', status, kind: kindOf(stage, status) }));
}
// نوع الفشل للتشخيص فقط: إعداد السر، أو رفض المصادقة، أو صلاحية، أو غياب، أو خادم، أو شبكة
function kindOf(stage, status) {
  if (stage === 'secret_parse' || stage === 'auth_key_import' || stage === 'auth_key_sign') return 'config_secret';
  if (stage === 'auth_exchange') return status === 400 || status === 401 ? 'auth_rejected' : 'auth_network_or_server';
  if (status === 401 || status === 403) return 'permission';
  if (status === 404) return 'not_found';
  if (status !== null && status >= 500) return 'server';
  if (status === null) return 'network_or_unknown';
  return 'other';
}

/* ---------- encoding helpers ---------- */
function b64url(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
const b64urlJson = o => b64url(enc.encode(JSON.stringify(o)));
async function sha256Hex(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randHex(n) {
  const a = crypto.getRandomValues(new Uint8Array(n));
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}
function decodeDataUrl(s) {
  const m = /^data:([^;]+);base64,(.*)$/s.exec(s || '');
  if (!m) throw new Error('bad data url');
  return { mime: m[1], bytes: Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)) };
}
const json = (obj, status, headers) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
});

/* ---------- Google auth for Firestore (service account) ---------- */
function pemToDer(pem) {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(body), c => c.charCodeAt(0)).buffer;
}
// إصلاح محدد: إذا نُسخ JSON بحيث صارت أسطر "private_key" الفعلية أسطراً حقيقية،
// نحوّلها إلى \n داخل قيمة هذا الحقل فقط. الأسطر الفاصلة بين الحقول لا تُمس.
// إن لم يوجد الحقل أو كان النص تالفاً لأسباب أخرى، يُعاد النص كما هو دون تخمين.
export function repairPrivateKeyNewlines(raw) {
  if (typeof raw !== 'string') return raw;
  // [\s\S] بدل "." حتى يُعالج الشرطة المائلة المتبوعة بسطر حقيقي أيضاً
  return raw.replace(/("private_key"\s*:\s*")((?:[^"\\]|\\[\s\S])*)(")/, (_, open, body, close) =>
    open + body.replace(/\r\n|\r|\n/g, '\\n') + close);
}
async function getAccessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache.token && tokenCache.exp - 60 > now) return tokenCache.token;
  let sa;
  try {
    sa = JSON.parse(repairPrivateKeyNewlines(env.FIREBASE_SA));
  } catch (e) {
    // اسم نوع الخطأ فقط؛ لا رسالة الخطأ ولا موقعه ولا أي جزء من السر
    console.log(JSON.stringify({ ev: 'secret_parse_fail', err: (e && e.name) || 'Error' }));
    throw new StageError('secret_parse', e);
  }
  const unsigned = b64urlJson({ alg: 'RS256', typ: 'JWT' }) + '.' + b64urlJson({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  });
  let key, sig;
  try {
    key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  } catch (e) { throw new StageError('auth_key_import', e); }
  try {
    sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned));
  } catch (e) { throw new StageError('auth_key_sign', e); }
  let r;
  try {
    r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + b64url(sig) }),
    });
  } catch (e) { throw new StageError('auth_exchange', e); }
  if (!r.ok) throw new StageError('auth_exchange', new Error('oauth ' + r.status));
  const j = await r.json();
  tokenCache = { token: j.access_token, exp: now + j.expires_in };
  return j.access_token;
}

/* ---------- Firestore REST codec ---------- */
const fsBase = env => `https://firestore.googleapis.com/v1/projects/${env.PROJECT_ID}/databases/(default)/documents`;
function fromVal(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromVal);
  if ('mapValue' in v) {
    const o = {}; for (const k in (v.mapValue.fields || {})) o[k] = fromVal(v.mapValue.fields[k]); return o;
  }
  return null;
}
function toVal(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toVal) } };
  const f = {}; for (const k in x) f[k] = toVal(x[k]); return { mapValue: { fields: f } };
}
async function fsGet(env, path) {
  const r = await fetch(`${fsBase(env)}/${path}`, { headers: { Authorization: 'Bearer ' + await getAccessToken(env) } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('firestore get ' + r.status);
  const j = await r.json(); const o = {};
  for (const k in (j.fields || {})) o[k] = fromVal(j.fields[k]);
  return o;
}
async function fsCreate(env, collection, id, obj) {
  const fields = {}; for (const k in obj) fields[k] = toVal(obj[k]);
  const r = await fetch(`${fsBase(env)}/${collection}?documentId=${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + await getAccessToken(env), 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  if (!r.ok) throw new Error('firestore create ' + r.status);
}
// Creates the Firestore record; if the write fails, removes the R2 objects so no orphan files remain.
// Returns 'created', or 'duplicate' when a record with this id already exists (the new objects are removed, nothing is overwritten).
async function createOrCleanup(env, collection, id, keys, obj) {
  try { await at('firestore_create', () => fsCreate(env, collection, id, obj)); return 'created'; }
  catch (e) {
    await env.FILES.delete(keys);
    const orig = e instanceof StageError ? e.original : e;
    if (/firestore create 409/.test(String(orig && orig.message))) return 'duplicate';
    throw e;
  }
}
// استعلام: هل توجد وثائق في المجموعة يكون فيها الحقل (مصفوفة) يحتوي القيمة؟
async function fsFindRefs(env, collection, field, value) {
  const r = await fetch(`${fsBase(env)}:runQuery`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + await getAccessToken(env), 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }],
      where: { fieldFilter: { field: { fieldPath: field }, op: 'ARRAY_CONTAINS', value: { stringValue: value } } }, limit: 1 } }),
  });
  if (!r.ok) throw new Error('firestore query ' + r.status);
  const rows = await r.json();
  return rows.filter(x => x.document).length;
}
async function fsDelete(env, path) {
  const r = await fetch(`${fsBase(env)}/${path}`, {
    method: 'DELETE', headers: { Authorization: 'Bearer ' + await getAccessToken(env) },
  });
  if (!r.ok && r.status !== 404) throw new Error('firestore delete ' + r.status);
}
// الصورة مستخدمة إذا وُجدت في ملاحظة (snags) أو في إرسال فورمن (subs). الفحص يتم على الخادم، فلا يعتمد على نسخة المتصفح.
async function photoInUse(env, id) {
  for (const coll of ['snags', 'subs']) {
    if (await fsFindRefs(env, coll, 'photos', id) > 0) return true;
  }
  return false;
}
async function audit(env, who, type, extra) {
  await fsCreate(env, 'audit', crypto.randomUUID(), { type, by: who.uid, email: who.email || '', at: Date.now(), ...extra });
}

/* ---------- identity ---------- */
// Verifies the Firebase ID token through Google's Identity Toolkit (checks signature, expiry, disabled state).
// Then rejects tokens issued before the account's validSince (revoked sessions).
async function verifyUser(req, env) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') || '');
  if (!m) return null;
  const idToken = m[1];
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  let header, payload;
  try {
    header = JSON.parse(dec.decode(fromB64url(parts[0])));
    payload = JSON.parse(dec.decode(fromB64url(parts[1])));
  } catch { return null; }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) return null;
  if (payload.iss !== `https://securetoken.google.com/${env.PROJECT_ID}` || payload.aud !== env.PROJECT_ID) return null;
  // فحوص زمنية ومطابقة الهوية داخل التوكن نفسه (قبل أي اتصال بجوجل)
  const nowS = Math.floor(Date.now() / 1000), SKEW = 300;
  if (typeof payload.exp !== 'number' || payload.exp <= nowS) return null;
  if (typeof payload.iat === 'number' && payload.iat > nowS + SKEW) return null;
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowS + SKEW) return null;
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub !== payload.user_id) return null;
  // Google يتحقق من توقيع التوكن وإلغاء الجلسة وتعطيل الحساب، ونعتمد نتيجته
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.WEB_API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }),
  });
  if (!r.ok) return null;
  const j = await r.json();
  const acc = j.users && j.users[0];
  if (!acc || acc.disabled || acc.localId !== payload.user_id) return null;
  if (acc.validSince && payload.auth_time < Number(acc.validSince)) return null;
  // emailVerified يأتي من Google؛ أي قيمة غير true تعني غير موثّق ولا تُمنح صلاحية المهندس
  return { uid: acc.localId, email: String(acc.email || '').toLowerCase(), emailVerified: acc.emailVerified === true };
}
// المهندس يُعرَّف بالإيميل نفسه المستخدم في التطبيق وقواعد Firestore (ENGINEER_EMAILS)، ولا يعتمد على وثيقة users
function isEngineerEmail(env, email) {
  const list = String(env.ENGINEER_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return !!email && list.includes(email);
}
// Loads the authorization record. Read on every request, so changes apply immediately.
async function loadAccess(env, who) {
  const uid = who.uid;
  // المهندس بالإيميل فقط إذا كان الإيميل موثّقاً؛ غير الموثّق لا يحصل على هذا الدور بأي مسار
  if (who.emailVerified === true && isEngineerEmail(env, who.email)) return { uid, role: 'eng', buildings: [], perms: {} };
  const u = await fsGet(env, `users/${uid}`);
  if (!u || u.active === false || u.removed === true || !POLICY[u.role]) return null;
  // دور المهندس من وثيقة المستخدم يشترط توثيق الإيميل أيضاً، حتى لا يوجد مسار بديل يتجاوز التحقق
  if (u.role === 'eng' && who.emailVerified !== true) return null;
  const now = Date.now();
  if (u.from && now < u.from) return null;
  if (u.until && now >= u.until) return null;
  return { uid, role: u.role, buildings: u.buildings || [], perms: u.perms || {} };
}
// قرار موحّد عند وجود صورة بنفس requestId: لا يُرجع أي بيانات صورة إلا للمالك الأصلي،
// وبشرط تطابق البناء وأن يبقى الرفع مسموحاً له على بناء الصورة المخزنة.
function duplicateReply(access, who, id, stored, meta, cors) {
  const owner = !!stored && stored.by === who.uid;
  const sameBuilding = !!stored && stored.building === meta.building;
  if (!owner || !sameBuilding || !allowed(access, 'upload', stored.building)) {
    return json({ error: 'duplicate_forbidden' }, 409, cors);
  }
  return json({ id, duplicate: true, origSize: stored.origSize, dispSize: stored.dispSize, origSha: stored.origSha, dispSha: stored.dispSha }, 200, cors);
}
function allowed(access, action, building) {
  const p = POLICY[access.role];
  if (!p || !p.can.includes(action)) return false;
  if (action === 'upload' && access.role === 'fore' && access.perms.photos === false) return false;
  if (p.scope === 'assigned') return !!building && access.buildings.includes(building);
  return true;
}

/* ---------- CORS ---------- */
function corsFor(origin, env) {
  const list = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = { Vary: 'Origin' };
  if (list.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    h['Access-Control-Max-Age'] = '600';
  }
  return h;
}
const fileHeaders = extra => ({
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  ...extra,
});

/* ---------- routes ---------- */
export default {
  async fetch(req, env) {
    const cors = corsFor(req.headers.get('Origin') || '', env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    if (url.pathname === '/api/health') return json({ ok: true }, 200, cors);
    try {
      const who = await at('identity', () => verifyUser(req, env));
      if (!who) return json({ error: 'unauthorized' }, 401, cors);
      const access = await at('access', () => loadAccess(env, who));
      if (!access) return json({ error: 'forbidden' }, 403, cors);

      // DELETE /api/photos/:id  (engineer only). يحذف الملفات من R2 ثم وثيقة الصورة، ولا يحذف إلا إذا لم تعد الصورة مستخدمة.
      const d = url.pathname.match(/^\/api\/photos\/([A-Za-z0-9_-]{6,80})$/);
      if (req.method === 'DELETE' && d) {
        if (access.role !== 'eng') return json({ error: 'forbidden' }, 403, cors);
        const id = d[1];
        const meta = await fsGet(env, `photos/${id}`);
        if (!meta) return json({ error: 'not_found' }, 404, cors);
        if (await photoInUse(env, id)) return json({ error: 'in_use' }, 409, cors);
        // مفاتيح R2 تُقبل فقط بالشكل المتوقع (o/ أو d/ مع معرّف آمن)، فلا يُحذف أي ملف آخر بالخطأ
        const keys = [meta.origKey, meta.dispKey].filter(k => typeof k === 'string' && /^[od]\/[A-Za-z0-9_-]{1,80}$/.test(k));
        // كل ملف يجب أن يحمل معرّف هذه الصورة نفسه. أي ملف لا يطابق يوقف العملية كاملة دون حذف.
        const owned = [];
        for (const k of keys) {
          const o = await env.FILES.get(k);
          if (!o) continue;
          if (!o.customMetadata || o.customMetadata.photoId !== id) return json({ error: 'integrity' }, 409, cors);
          owned.push(k);
        }
        if (meta.kind === 'r2' && owned.length) await env.FILES.delete(owned);
        await fsDelete(env, `photos/${id}`);
        await audit(env, who, 'photo_delete', { photoId: id, building: meta.building || '' });
        return json({ ok: true, id }, 200, cors);
      }
      if (req.method === 'DELETE' || req.method === 'PUT' || req.method === 'PATCH') return json({ error: 'not_supported' }, 405, cors);

      // GET /api/photos/:id?v=display|original
      const g = url.pathname.match(/^\/api\/photos\/([A-Za-z0-9_-]{6,80})$/);
      // قراءة الصورة: تقرأ وثيقة Firestore وملف R2 فقط، ثم تكتب سجل تدقيق واحداً (photo_view أو photo_denied أو photo_integrity_mismatch).
      // كتابة التدقيق جزء من العقد ويجب أن تنجح قبل إرسال الملف (fail-closed). لا تعدّل الوثيقة ولا ملف R2.
      if (req.method === 'GET' && g) {
        const meta = await fsGet(env, `photos/${g[1]}`);
        if (!meta || meta.kind !== 'r2') return json({ error: 'not_found' }, 404, cors);
        const variant = url.searchParams.get('v') === 'original' ? 'original' : 'display';
        const ok = allowed(access, 'view', meta.building) && (variant === 'display' || allowed(access, 'original', meta.building));
        if (ok && variant === 'original' && !meta.origKey) return json({ error: 'original_unavailable' }, 404, cors);
        if (!ok) {
          await audit(env, who, 'photo_denied', { photoId: g[1], building: meta.building || '' });
          return json({ error: 'forbidden' }, 403, cors);
        }
        const obj = await env.FILES.get(variant === 'original' ? meta.origKey : meta.dispKey);
        if (!obj) return json({ error: 'not_found' }, 404, cors);
        if (!obj.customMetadata || obj.customMetadata.photoId !== g[1]) {
          await audit(env, who, 'photo_integrity_mismatch', { photoId: g[1] });
          return json({ error: 'forbidden' }, 403, cors);
        }
        await audit(env, who, 'photo_view', { photoId: g[1], building: meta.building || '', variant });
        return new Response(obj.body, { headers: fileHeaders({
          ...cors,
          'Content-Type': (variant === 'original' ? meta.origMime : meta.dispMime) || 'application/octet-stream',
          'Content-Length': String(obj.size),
        }) });
      }

      // POST /api/photos  (multipart: meta JSON, orig file, display file)
      if (req.method === 'POST' && url.pathname === '/api/photos') {
        const form = await at('form', () => req.formData());
        const meta = JSON.parse(String(form.get('meta') || '{}'));
        const orig = form.get('orig'), disp = form.get('display');
        if (!(orig instanceof File) || !(disp instanceof File)) return json({ error: 'files_required' }, 400, cors);
        if (!/^C\d$/.test(meta.building || '')) return json({ error: 'bad_building' }, 400, cors);
        if (!allowed(access, 'upload', meta.building)) {
          await audit(env, who, 'photo_upload_denied', { building: meta.building });
          return json({ error: 'forbidden' }, 403, cors);
        }
        if (orig.size > LIMITS.origMax || disp.size > LIMITS.dispMax) return json({ error: 'too_large' }, 413, cors);
        if (!ALLOWED_MIME.includes(orig.type) || !ALLOWED_MIME.includes(disp.type)) return json({ error: 'bad_type' }, 415, cors);

        const origBytes = new Uint8Array(await orig.arrayBuffer());
        const dispBytes = new Uint8Array(await disp.arrayBuffer());
        const origSha = await sha256Hex(origBytes), dispSha = await sha256Hex(dispBytes);
        // Idempotency: the client sends one requestId per photo and reuses it on retries.
        const requestId = String(meta.requestId || '');
        if (!/^[A-Za-z0-9_-]{16,64}$/.test(requestId)) return json({ error: 'bad_request_id' }, 400, cors);
        const id = 'p_' + requestId;
        const already = await at('firestore_precheck', () => fsGet(env, `photos/${id}`));
        // الصورة موجودة: لا نُرجع أي حجم أو بصمة إلا لمالكها الأصلي، وبشرط أن يبقى الرفع مسموحاً له على بناء الصورة.
        if (already) return duplicateReply(access, who, id, already, meta, cors);
        const origKey = 'o/' + randHex(24), dispKey = 'd/' + randHex(24);
        await at('r2_put_orig', () => env.FILES.put(origKey, origBytes, { httpMetadata: { contentType: orig.type }, customMetadata: { photoId: id } }));
        await at('r2_put_disp', () => env.FILES.put(dispKey, dispBytes, { httpMetadata: { contentType: disp.type }, customMetadata: { photoId: id } }));
        // Read back and compare before the record is written.
        const [gotO, gotD] = await at('r2_readback', async () => [
          await sha256Hex(new Uint8Array(await (await env.FILES.get(origKey)).arrayBuffer())),
          await sha256Hex(new Uint8Array(await (await env.FILES.get(dispKey)).arrayBuffer())),
        ]);
        if (gotO !== origSha || gotD !== dispSha) {
          await env.FILES.delete([origKey, dispKey]);
          return json({ error: 'verify_failed' }, 500, cors);
        }
        const outcome = await createOrCleanup(env, 'photos', id, [origKey, dispKey], {
          kind: 'r2', building: meta.building, floor: Number(meta.floor) || 0, apt: Number(meta.apt) || 0,
          section: String(meta.section || ''), noteId: String(meta.noteId || ''),
          origKey, dispKey, origMime: orig.type, dispMime: disp.type,
          origSize: origBytes.length, dispSize: dispBytes.length, origSha, dispSha,
          origIsDisplay: false, legacyId: '', by: who.uid, createdAt: Date.now(), verified: true, status: 'ok',
        });
        // سباق: أنشأ طلب آخر الوثيقة نفسها بين الفحص والكتابة. نقرأ الوثيقة المخزنة ونطبّق القرار نفسه، ولا نُرجع حجوم هذا الطلب
        if (outcome === 'duplicate') return duplicateReply(access, who, id, await at('firestore_precheck', () => fsGet(env, `photos/${id}`)), meta, cors);
        await at('audit', () => audit(env, who, 'photo_upload', { photoId: id, building: meta.building, origSize: origBytes.length, dispSize: dispBytes.length }));
        return json({ id, origSize: origBytes.length, dispSize: dispBytes.length, origSha, dispSha }, 201, cors);
      }

      // POST /api/admin/pilot-migrate  (engineer only, copies legacy base64 photos to R2; never edits old docs)
      if (req.method === 'POST' && url.pathname === '/api/admin/pilot-migrate') {
        if (access.role !== 'eng') return json({ error: 'forbidden' }, 403, cors);
        const body = await req.json();
        const items = Array.isArray(body.items) ? body.items.slice(0, 10) : [];
        const report = [];
        for (const it of items) {
          const row = { legacyId: String(it.photoId || ''), ok: false };
          try {
            const old = await fsGet(env, `photos/${row.legacyId}`);
            if (!old || typeof old.data !== 'string') throw new Error('legacy data missing');
            const { mime, bytes } = decodeDataUrl(old.data);
            if (!ALLOWED_MIME.includes(mime)) throw new Error('mime ' + mime);
            if (bytes.length > LIMITS.dispMax) throw new Error('too large');
            const sha = await sha256Hex(bytes);
            const id = 'm_' + row.legacyId;
            const key = 'd/' + randHex(24);
            await env.FILES.put(key, bytes, { httpMetadata: { contentType: mime }, customMetadata: { photoId: id } });
            const back = await env.FILES.get(key);
            if (await sha256Hex(new Uint8Array(await back.arrayBuffer())) !== sha) {
              await env.FILES.delete(key);
              throw new Error('verify failed');
            }
            await createOrCleanup(env, 'photos', id, [key], {
              kind: 'r2', building: String(it.building || ''), floor: Number(it.floor) || 0, apt: Number(it.apt) || 0,
              section: String(it.section || ''), noteId: String(old.noteId || ''),
              origKey: '', dispKey: key, origMime: '', dispMime: mime,
              origSize: 0, dispSize: bytes.length, origSha: '', dispSha: sha,
              quality: 'legacy_compressed', hasOriginal: false, legacyId: row.legacyId, by: who.uid, createdAt: Date.now(), verified: true, status: 'ok',
            });
            Object.assign(row, { ok: true, newId: id, size: bytes.length, sha256: sha, key });
          } catch (e) {
            row.error = String((e && e.message) || e);
          }
          report.push(row);
        }
        await audit(env, who, 'pilot_migrate', { count: report.filter(r => r.ok).length, failed: report.filter(r => !r.ok).length });
        return json({ report }, 200, cors);
      }

      return json({ error: 'not_found' }, 404, cors);
    } catch (e) {
      const stage = e instanceof StageError ? e.stage : 'unknown';
      logFail(stage, e instanceof StageError ? e.original : e);
      return json({ error: 'server', stage }, 500, cors);
    }
  },
};
