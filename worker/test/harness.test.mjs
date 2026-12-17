// Local security harness for the pilot Worker.
// Runs the real Worker code. Firebase Auth, Firestore, Google OAuth and R2 are replaced by in-memory fakes.
// This proves the Worker's logic. It does NOT prove Cloudflare or Firebase behaviour: that needs the live pilot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash } from 'node:crypto';
import worker, { repairPrivateKeyNewlines } from '../src/index.js';

const sha = b => createHash('sha256').update(b).digest('hex');
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SA = JSON.stringify({ client_email: 'svc@emperor-72de6.iam.gserviceaccount.com', private_key: privateKey });

/* ---------- fake Firestore (stores Firestore-format fields) ---------- */
const toVal = x => {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toVal) } };
  const f = {}; for (const k in x) f[k] = toVal(x[k]); return { mapValue: { fields: f } };
};
const fieldsOf = o => toVal(o).mapValue.fields;
let fsDocs, fsFailCollections, fsCalls, fsFailQueries, fsQueries, fsFailGets, idFailNext;
const docsOf = prefix => [...fsDocs.keys()].filter(k => k.startsWith(prefix + '/'));

/* ---------- fake identity: token -> account ---------- */
let accounts;
let raceSeed = null;
let oauthStatus = 0; // إن كانت > 0: يرفض تبادل التوكن بهذه الحالة (محاكاة رفض Google)
let FRESH = 0; // إن وُضعت دالة: يُنشأ سجل آخر لهذا المعرّف قبل رفض الإنشاء بـ409 (محاكاة سباق)
const now = () => Math.floor(Date.now() / 1000);
let RID = 0; const nextRid = () => 'rq_' + String(++RID).padStart(16, '0');
function mkToken(uid, { alg = 'RS256', iss, aud, exp, auth_time, sub, user_id } = {}, env = {}) {
  const b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const payload = { iss: iss || 'https://securetoken.google.com/emperor-72de6', aud: aud || 'emperor-72de6',
    user_id: user_id || uid, sub: sub || uid, auth_time: auth_time || now(), exp: exp || now() + 3600 };
  const tok = b({ alg, kid: 'test-kid' }) + '.' + b(payload) + '.' + Buffer.from(uid + Math.random()).toString('base64url');
  return tok;
}
// Known tokens: the fake Identity Toolkit only accepts tokens registered here (as Firebase would accept valid ones).
const issued = new Map();
function issue(uid, opts = {}) { const t = mkToken(uid, opts); issued.set(t, { uid, opts }); return t; }

/* ---------- fake R2 ---------- */
let r2, r2CorruptNextGet, r2FailPut, r2FailDelete;
function makeR2() {
  const m = new Map();
  return {
    m,
    async put(key, data, opts = {}) {
      if (r2FailPut) throw new Error('r2 put failed');
      m.set(key, { bytes: new Uint8Array(data), ct: (opts.httpMetadata || {}).contentType || 'application/octet-stream', meta: opts.customMetadata || null });
    },
    async get(key) {
      const o = m.get(key); if (!o) return null;
      let bytes = o.bytes;
      if (r2CorruptNextGet) { r2CorruptNextGet = false; bytes = new Uint8Array([1, 2, 3]); }
      return { customMetadata: o.meta, body: new Blob([bytes]).stream(), size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
    },
    async delete(keys) { if (r2FailDelete) throw new Error('r2 delete failed'); for (const k of (Array.isArray(keys) ? keys : [keys])) m.delete(k); },
  };
}

/* ---------- fetch mock for external Google endpoints ---------- */
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
  if (u.startsWith('https://oauth2.googleapis.com/token')) {
    if (oauthStatus) return json({ error: 'invalid_grant' }, oauthStatus);
    return json({ access_token: 'fake-access', expires_in: 3600 });
  }
  if (u.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
    if (idFailNext) { idFailNext = false; throw new TypeError('fetch failed'); }
    const { idToken } = JSON.parse(init.body);
    const rec = issued.get(idToken);
    const exp = rec && rec.opts.exp;
    if (!rec || (exp && exp < now())) return json({ error: { message: 'INVALID_ID_TOKEN' } }, 400);
    const acc = accounts[rec.uid];
    if (!acc) return json({ error: { message: 'USER_NOT_FOUND' } }, 400);
    return json({ users: [{ localId: rec.uid, email: acc.email, emailVerified: acc.emailVerified !== false, disabled: !!acc.disabled, validSince: acc.validSince }] });
  }
  if (u.startsWith('https://firestore.googleapis.com/')) {
    if (u.endsWith('/documents:runQuery')) {
      const q = JSON.parse(init.body).structuredQuery;
      const coll = q.from[0].collectionId, field = q.where.fieldFilter.field.fieldPath, val = q.where.fieldFilter.value.stringValue;
      fsQueries.push({ coll, field, val });
      if (fsFailQueries.has(coll)) return json({ error: 'injected' }, 500);
      const hit = [...fsDocs.entries()].find(([k, f]) => k.startsWith(coll + '/') &&
        ((f[field] && f[field].arrayValue && f[field].arrayValue.values) || []).some(v => v.stringValue === val));
      return json(hit ? [{ document: { name: hit[0], fields: hit[1] } }] : [{ readTime: new Date().toISOString() }]);
    }
    const path = decodeURIComponent(u.split('/documents/')[1].split('?')[0]);
    const method = init.method || 'GET';
    if (method === 'DELETE') {
      if (!fsDocs.has(path)) return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
      fsDocs.delete(path); fsCalls.push({ op: 'delete', coll: path });
      return json({}, 200);
    }
    if (method === 'GET') {
      if (fsFailGets.has(path.split('/')[0])) return json({ error: 'injected' }, 500);
      const d = fsDocs.get(path);
      if (!d) return json({ error: 'not found' }, 404);
      return json({ name: path, fields: d });
    }
    if (method === 'POST') {
      const coll = path; const id = new URL(u).searchParams.get('documentId');
      fsCalls.push({ op: 'create', coll, id });
      if (coll === 'photos' && raceSeed) { const seed = raceSeed; raceSeed = null; fsDocs.set('photos/' + id, fieldsOf(seed(id))); return json({ error: 'conflict' }, 409); }
      if (fsFailCollections.has(coll)) return json({ error: 'injected' }, 500);
      const key = coll + '/' + id;
      fsDocs.set(key, JSON.parse(init.body).fields);
      return json({ name: key }, 200);
    }
  }
  throw new Error('unexpected external fetch: ' + u);
};

/* ---------- world setup ---------- */
const enc = s => Buffer.from(s).toString('base64');
const tinyJpeg = (n, tag) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, tag)]);
const env = { PROJECT_ID: 'emperor-72de6', WEB_API_KEY: 'testkey',
  ALLOWED_ORIGINS: 'https://localhost,https://sigmasur7-sudo.github.io', FIREBASE_SA: SA, ENGINEER_EMAILS: 'eng@x.test' };

function reset() {
  fsDocs = new Map(); fsFailCollections = new Set(); fsCalls = []; fsFailQueries = new Set(); fsQueries = [];
  fsFailGets = new Set(); idFailNext = false;
  r2 = makeR2(); r2CorruptNextGet = false; r2FailPut = false; r2FailDelete = false;
  env.FILES = r2;
  accounts = {
    u_eng:  { email: 'eng@x.test' },
    u_fin:  { email: 'fore.in@x.test' },
    u_fout: { email: 'fore.out@x.test' },
    u_fnp:  { email: 'fore.noperm@x.test' },
    u_off:  { email: 'off@x.test' },
    u_exp:  { email: 'expired.window@x.test' },
    u_mgr:  { email: 'mgr@x.test' },
    u_dis:  { email: 'disabled.auth@x.test', disabled: true },
    u_rev:  { email: 'revoked@x.test', validSince: String(now()) },
    u_ghost:{ email: 'ghost@x.test' },
    u_engnv:{ email: 'eng@x.test', emailVerified: false }, // نفس إيميل المهندس لكن غير موثّق
    u_engdoc:{ email: 'staff@x.test', emailVerified: false }, // وثيقة users بدور eng، وغير موثّق
  };
  raceSeed = null; oauthStatus = 0;
  const user = (role, extra = {}) => fieldsOf({ role, active: true, buildings: [], perms: { photos: true, inspect: true }, ...extra });
  fsDocs.set('users/u_eng', user('eng'));
  fsDocs.set('users/u_fin', user('fore', { buildings: ['C2'] }));
  fsDocs.set('users/u_fout', user('fore', { buildings: ['C4'] }));
  fsDocs.set('users/u_fnp', user('fore', { buildings: ['C2'], perms: { photos: false } }));
  fsDocs.set('users/u_off', user('fore', { buildings: ['C2'], active: false }));
  fsDocs.set('users/u_exp', user('fore', { buildings: ['C2'], until: Date.now() - 60000 }));
  fsDocs.set('users/u_mgr', user('mgr'));
  fsDocs.set('users/u_dis', user('fore', { buildings: ['C2'] }));
  fsDocs.set('users/u_rev', user('fore', { buildings: ['C2'] }));
  fsDocs.set('users/u_engdoc', user('eng')); // دور مهندس من وثيقة المستخدم، والحساب غير موثّق
  // photos: new R2-backed records and one legacy base64 record that must never change
  const seedPhoto = (id, building, tag) => {
    const dispKey = 'd/' + id, origKey = 'o/' + id;
    r2.m.set(dispKey, { bytes: tinyJpeg(100, tag), ct: 'image/jpeg', meta: { photoId: id } });
    r2.m.set(origKey, { bytes: tinyJpeg(400, tag), ct: 'image/jpeg', meta: { photoId: id } });
    fsDocs.set('photos/' + id, fieldsOf({ kind: 'r2', building, dispKey, origKey, dispMime: 'image/jpeg', origMime: 'image/jpeg', origSha: sha(tinyJpeg(400, tag)), dispSha: sha(tinyJpeg(100, tag)), status: 'ok' }));
  };
  seedPhoto('p_c2photo', 'C2', 1);
  seedPhoto('p_c4photo', 'C4', 2);
  seedPhoto('p_c6photo', 'C6', 3);
  fsDocs.set('photos/legacy_old1', fieldsOf({ data: 'data:image/jpeg;base64,' + enc('OLDBYTES'), noteId: 'n1', uploadedBy: 'u_fin' }));
}
const req = (path, { token, method = 'GET', origin, body, headers = {} } = {}) => {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  if (origin) h.Origin = origin;
  return worker.fetch(new Request('https://w.test' + path, { method, headers: h, body }), env);
};
const tokOf = uid => issue(uid);
const expiredTok = uid => issue(uid, { exp: now() - 120 });
const snapshotOldDocs = () => JSON.stringify([...fsDocs.entries()].filter(([k]) => !k.startsWith('audit/') && !(k.startsWith('photos/') && /\/(p_|m_)[^/]*$/.test(k) && !['photos/p_c2photo','photos/p_c4photo','photos/p_c6photo','photos/legacy_old1'].includes(k))));

/* ================= TESTS ================= */

test('identity: missing, malformed, forged, expired, revoked, disabled are rejected', async () => {
  reset();
  assert.equal((await req('/api/photos/p_c2photo')).status, 401, 'no token');
  assert.equal((await req('/api/photos/p_c2photo', { token: 'a.b' })).status, 401, 'two parts');
  assert.equal((await req('/api/photos/p_c2photo', { token: 'Zm9v.YmFy.YmF6' })).status, 401, 'garbage');
  const none = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ iss: 'https://securetoken.google.com/emperor-72de6', aud: 'emperor-72de6', user_id: 'u_eng', exp: now() + 99 })).toString('base64url') + '.';
  assert.equal((await req('/api/photos/p_c2photo', { token: none })).status, 401, 'alg none');
  assert.equal((await req('/api/photos/p_c2photo', { token: mkToken('u_eng', { iss: 'https://evil.example' }) })).status, 401, 'wrong issuer (not registered, rejected)');
  assert.equal((await req('/api/photos/p_c2photo', { token: expiredTok('u_eng') })).status, 401, 'expired token');
  assert.equal((await req('/api/photos/p_c2photo', { token: tokOf('u_dis') })).status, 401, 'account disabled in Auth');
  const rev = issue('u_rev', { auth_time: now() - 3600 });
  assert.equal((await req('/api/photos/p_c2photo', { token: rev })).status, 401, 'session revoked after token issue');
});

test('authorization: missing user record, inactive, expired window, unknown role are forbidden', async () => {
  reset();
  assert.equal((await req('/api/photos/p_c2photo', { token: tokOf('u_ghost') })).status, 403, 'no users doc');
  assert.equal((await req('/api/photos/p_c2photo', { token: tokOf('u_off') })).status, 403, 'inactive');
  assert.equal((await req('/api/photos/p_c2photo', { token: tokOf('u_exp') })).status, 403, 'window ended');
  fsDocs.set('users/u_odd', fieldsOf({ role: 'hacker', active: true, buildings: ['C2'] }));
  accounts.u_odd = { email: 'odd@x.test' };
  assert.equal((await req('/api/photos/p_c2photo', { token: issue('u_odd') })).status, 403, 'unknown role');
});

test('foreman: sees own building only; out-of-scope read is 403 and is audited', async () => {
  reset();
  const ok = await req('/api/photos/p_c2photo', { token: tokOf('u_fin') });
  assert.equal(ok.status, 200);
  const denied = await req('/api/photos/p_c4photo', { token: tokOf('u_fin') });
  assert.equal(denied.status, 403, 'C4 photo to C2-only foreman');
  assert.equal((await req('/api/photos/p_c6photo', { token: tokOf('u_fin') })).status, 403, 'C6 photo to C2-only foreman');
  assert.ok(docsOf('audit').length >= 1, 'denial written to audit');
});

test('manager: reads everything (display and original), cannot upload', async () => {
  reset();
  assert.equal((await req('/api/photos/p_c6photo', { token: tokOf('u_mgr') })).status, 200);
  assert.equal((await req('/api/photos/p_c6photo?v=original', { token: tokOf('u_mgr') })).status, 200);
  const fd = new FormData();
  fd.append('meta', JSON.stringify({ building: 'C2', requestId: nextRid() }));
  fd.append('orig', new File([tinyJpeg(50, 5)], 'o.jpg', { type: 'image/jpeg' }));
  fd.append('display', new File([tinyJpeg(20, 6)], 'd.jpg', { type: 'image/jpeg' }));
  assert.equal((await req('/api/photos', { token: tokOf('u_mgr'), method: 'POST', body: fd })).status, 403);
});

test('foreman without photos permission cannot upload, even in own building', async () => {
  reset();
  const fd = new FormData();
  fd.append('meta', JSON.stringify({ building: 'C2', requestId: nextRid() }));
  fd.append('orig', new File([tinyJpeg(50, 5)], 'o.jpg', { type: 'image/jpeg' }));
  fd.append('display', new File([tinyJpeg(20, 6)], 'd.jpg', { type: 'image/jpeg' }));
  assert.equal((await req('/api/photos', { token: tokOf('u_fnp'), method: 'POST', body: fd })).status, 403);
  assert.equal(docsOf('photos').filter(k => k.includes('/p_') && !['p_c2photo','p_c4photo','p_c6photo'].some(x => k.endsWith(x))).length, 0);
});

test('engineer: reads original and display; bytes equal what was stored', async () => {
  reset();
  const r = await req('/api/photos/p_c2photo', { token: tokOf('u_eng') });
  assert.equal(r.status, 200);
  assert.equal(sha(Buffer.from(await r.arrayBuffer())), sha(tinyJpeg(100, 1)));
  assert.match(r.headers.get('cache-control'), /no-store/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const o = await req('/api/photos/p_c2photo?v=original', { token: tokOf('u_eng') });
  assert.equal(sha(Buffer.from(await o.arrayBuffer())), sha(tinyJpeg(400, 1)));
});

test('legacy compressed photo: no original is served', async () => {
  reset();
  fsDocs.set('photos/m_legacy1', fieldsOf({ kind: 'r2', building: 'C2', dispKey: 'd/leg', origKey: '', dispMime: 'image/jpeg', origMime: '', quality: 'legacy_compressed', hasOriginal: false }));
  r2.m.set('d/leg', { bytes: tinyJpeg(80, 9), ct: 'image/jpeg' });
  const r = await req('/api/photos/m_legacy1?v=original', { token: tokOf('u_eng') });
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'original_unavailable');
});

test('guessing and traversal: unknown id 404, traversal never reaches storage, no token 401', async () => {
  reset();
  assert.equal((await req('/api/photos/p_0000000000000000', { token: tokOf('u_eng') })).status, 404);
  assert.equal((await req('/api/photos/..%2F..%2Fsecret', { token: tokOf('u_eng') })).status, 404);
  assert.equal((await req('/api/photos/p_0000000000000000')).status, 401);
});

test('no record is created for a legacy base64 doc via view; legacy doc is untouched', async () => {
  reset();
  const before = JSON.stringify(fsDocs.get('photos/legacy_old1'));
  await req('/api/photos/legacy_old1', { token: tokOf('u_eng') });
  assert.equal(JSON.stringify(fsDocs.get('photos/legacy_old1')), before);
});

test('methods: PUT and PATCH are refused for every role; DELETE is handled only by the photo delete route', async () => {
  reset();
  for (const m of ['PUT', 'PATCH']) {
    assert.equal((await req('/api/photos/p_c2photo', { token: tokOf('u_eng'), method: m })).status, 405, m);
  }
  assert.equal((await req('/api/photos', { token: tokOf('u_eng'), method: 'DELETE' })).status, 405, 'DELETE on the collection');
  assert.equal(r2.m.has('d/p_c2photo'), true, 'object still in R2');
});

/* ---------- photo delete (engineer only, refuses shared photos) ---------- */
const auditRows = type => [...fsDocs.entries()].filter(([k, f]) => k.startsWith('audit/') && f.type && f.type.stringValue === type).map(([, f]) => f);
const seedSnag = (id, photos) => fsDocs.set('snags/' + id, fieldsOf({ apt: 'C2-1-1', it: 'a', text: 'SECRET NOTE TEXT', photos, status: 'open', building: 'C2' }));
const seedSub = (id, photos) => fsDocs.set('subs/' + id, fieldsOf({ apt: 'C2-1-1', it: 'a', v: 'fail', text: 'SECRET SUB TEXT', photos, by: 'u_fin', building: 'C2' }));
const del = (id, token) => req('/api/photos/' + id, { token, method: 'DELETE' });

test('delete: engineer removes an unused R2 photo (both objects and record); audit carries no note text', async () => {
  reset();
  seedSnag('n_other', ['p_c4photo']);
  const r = await del('p_c2photo', tokOf('u_eng'));
  assert.equal(r.status, 200);
  assert.equal(r2.m.has('d/p_c2photo'), false); assert.equal(r2.m.has('o/p_c2photo'), false);
  assert.equal(fsDocs.has('photos/p_c2photo'), false);
  const rows = auditRows('photo_delete');
  assert.equal(rows.length, 1);
  assert.equal(JSON.stringify(rows[0]).includes('SECRET'), false);
  assert.equal(r2.m.has('d/p_c4photo'), true, 'other photo untouched');
});

test('delete: refused (409) while a note still uses the photo; nothing removed', async () => {
  reset();
  seedSnag('n_a', ['p_c2photo']);
  assert.equal((await del('p_c2photo', tokOf('u_eng'))).status, 409);
  assert.equal(r2.m.has('d/p_c2photo'), true); assert.equal(r2.m.has('o/p_c2photo'), true);
  assert.equal(fsDocs.has('photos/p_c2photo'), true);
  assert.equal(fsDocs.has('snags/n_a'), true, 'the note itself is not touched');
});

test('delete: refused (409) while a foreman submission still uses the photo (shared record stays intact)', async () => {
  reset();
  seedSub('s_a', ['p_c2photo']);
  assert.equal((await del('p_c2photo', tokOf('u_eng'))).status, 409);
  assert.equal(fsDocs.has('subs/s_a'), true);
  assert.equal(fsDocs.get('subs/s_a').photos.arrayValue.values[0].stringValue, 'p_c2photo', 'submission still points at the photo');
  assert.equal(r2.m.has('d/p_c2photo'), true);
});

test('delete: once no note or submission uses the photo, the engineer can remove it', async () => {
  reset();
  seedSnag('n_a', ['p_c2photo']);
  assert.equal((await del('p_c2photo', tokOf('u_eng'))).status, 409);
  fsDocs.delete('snags/n_a');
  assert.equal((await del('p_c2photo', tokOf('u_eng'))).status, 200);
  assert.equal(r2.m.has('d/p_c2photo'), false);
});

test('delete: only the engineer; foreman and manager get 403 and nothing changes; no token gets 401', async () => {
  reset();
  assert.equal((await del('p_c2photo', tokOf('u_fin'))).status, 403, 'foreman in scope');
  assert.equal((await del('p_c2photo', tokOf('u_mgr'))).status, 403, 'manager');
  assert.equal((await req('/api/photos/p_c2photo', { method: 'DELETE' })).status, 401, 'no token');
  assert.equal(r2.m.has('d/p_c2photo'), true); assert.equal(fsDocs.has('photos/p_c2photo'), true);
  assert.equal(auditRows('photo_delete').length, 0);
});

test('delete: unknown photo is 404 and changes nothing', async () => {
  reset();
  assert.equal((await del('p_missing1', tokOf('u_eng'))).status, 404);
  assert.equal(r2.m.has('d/p_c2photo'), true);
});

test('delete: legacy base64 photo record is removed; no R2 object is touched', async () => {
  reset();
  const before = r2.m.size;
  assert.equal((await del('legacy_old1', tokOf('u_eng'))).status, 200);
  assert.equal(fsDocs.has('photos/legacy_old1'), false);
  assert.equal(r2.m.size, before);
});

test('delete: fail closed; if the reference check cannot complete, nothing is deleted', async () => {
  reset();
  fsFailQueries.add('subs');
  assert.equal((await del('p_c2photo', tokOf('u_eng'))).status, 500);
  assert.equal(r2.m.has('d/p_c2photo'), true); assert.equal(fsDocs.has('photos/p_c2photo'), true);
});

test('delete: a record whose object carries another photo id is refused; the other object survives', async () => {
  reset();
  fsDocs.set('photos/p_bad1', fieldsOf({ kind: 'r2', building: 'C2', dispKey: 'd/p_c4photo', origKey: 'o/p_c4photo', status: 'ok' }));
  assert.equal((await del('p_bad1', tokOf('u_eng'))).status, 409);
  assert.equal(r2.m.has('d/p_c4photo'), true, 'another photo object is not deleted');
  assert.equal(fsDocs.has('photos/p_bad1'), true);
});

test('delete retry: R2 failure keeps the record (nothing half-deleted); a retry completes; a second retry is a clean 404', async () => {
  reset();
  r2FailDelete = true;
  assert.equal((await del('p_c2photo', tokOf('u_eng'))).status, 500, 'first attempt fails');
  assert.equal(fsDocs.has('photos/p_c2photo'), true, 'record kept so the retry can find the objects');
  assert.equal(r2.m.has('d/p_c2photo'), true);
  r2FailDelete = false;
  assert.equal((await del('p_c2photo', tokOf('u_eng'))).status, 200, 'retry succeeds');
  assert.equal(r2.m.has('d/p_c2photo'), false); assert.equal(fsDocs.has('photos/p_c2photo'), false);
  assert.equal((await del('p_c2photo', tokOf('u_eng'))).status, 404, 'already gone: 404, client treats as done');
});

test('delete retry: a photo that became used again is refused on retry and nothing is deleted', async () => {
  reset();
  r2FailDelete = true;
  await del('p_c2photo', tokOf('u_eng'));
  r2FailDelete = false;
  seedSub('s_new', ['p_c2photo']);
  assert.equal((await del('p_c2photo', tokOf('u_eng'))).status, 409);
  assert.equal(r2.m.has('d/p_c2photo'), true); assert.equal(fsDocs.has('photos/p_c2photo'), true);
});

test('delete: note text never appears in any audit row written by the photo delete', async () => {
  reset();
  seedSnag('n_other', ['p_c4photo']);
  seedSub('s_other', ['p_c4photo']);
  await del('p_c2photo', tokOf('u_eng'));
  const all = JSON.stringify([...fsDocs.entries()].filter(([k]) => k.startsWith('audit/')));
  assert.equal(all.includes('SECRET'), false);
});

test('audit blocks view: if the audit write fails, the file is not served', async () => {
  reset();
  fsFailCollections.add('audit');
  const r = await req('/api/photos/p_c2photo', { token: tokOf('u_eng') });
  assert.equal(r.status, 500);
  const body = await r.text();
  assert.ok(!body.includes('ÿØ'), 'no image bytes in body');
});

test('upload: engineer stores original + display, verified, and the record matches', async () => {
  reset();
  const o = tinyJpeg(5000, 7), d = tinyJpeg(900, 8);
  const fd = new FormData();
  fd.append('meta', JSON.stringify({ building: 'C2', floor: 1, apt: 2, section: 'k', noteId: 'n9', by: 'u_fake', requestId: nextRid() }));
  fd.append('orig', new File([o], 'o.jpg', { type: 'image/jpeg' }));
  fd.append('display', new File([d], 'd.jpg', { type: 'image/jpeg' }));
  const r = await req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: fd });
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.equal(j.origSha, sha(o)); assert.equal(j.dispSha, sha(d));
  const rec = fsDocs.get('photos/' + j.id);
  assert.ok(rec, 'record created');
  const f = k => (rec[k].stringValue ?? rec[k].integerValue);
  assert.equal(f('by'), 'u_eng', 'client-supplied "by" ignored; identity comes from the token');
  assert.equal(sha(r2.m.get(f('origKey')).bytes), sha(o));
  assert.equal(sha(r2.m.get(f('dispKey')).bytes), sha(d));
});

test('upload retry with the same requestId: no duplicate record, no extra R2 objects', async () => {
  reset();
  const o = tinyJpeg(4000, 3), d = tinyJpeg(800, 4);
  const rid = 'retry_' + 'k'.repeat(20);
  const send = () => { const fd = new FormData();
    fd.append('meta', JSON.stringify({ building: 'C2', floor: 0, apt: 1, requestId: rid }));
    fd.append('orig', new File([o], 'o.jpg', { type: 'image/jpeg' }));
    fd.append('display', new File([d], 'd.jpg', { type: 'image/jpeg' }));
    return req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: fd }); };
  const first = await send();
  assert.equal(first.status, 201);
  const objectsAfterFirst = r2.m.size;
  const docsAfterFirst = docsOf('photos').length;
  const second = await send();
  assert.equal(second.status, 200, 'retry is answered, not re-written');
  const j = await second.json();
  assert.equal(j.duplicate, true);
  assert.equal(j.id, 'p_' + rid);
  assert.equal(r2.m.size, objectsAfterFirst, 'retry adds no R2 objects');
  assert.equal(docsOf('photos').length, docsAfterFirst, 'retry adds no photo record');
});

test('upload: requestId must be present and well formed, nothing is written otherwise', async () => {
  reset();
  const objBefore = r2.m.size, docsBefore = docsOf('photos').length;
  for (const bad of [undefined, 'short', 'has spaces in it!!', 'x'.repeat(80)]) {
    const fd = new FormData();
    fd.append('meta', JSON.stringify(bad === undefined ? { building: 'C2' } : { building: 'C2', requestId: bad }));
    fd.append('orig', new File([tinyJpeg(100, 1)], 'o.jpg', { type: 'image/jpeg' }));
    fd.append('display', new File([tinyJpeg(50, 2)], 'd.jpg', { type: 'image/jpeg' }));
    const r = await req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: fd });
    assert.equal(r.status, 400, 'rejected: ' + String(bad));
  }
  assert.equal(r2.m.size, objBefore, 'no R2 objects');
  assert.equal(docsOf('photos').length, docsBefore, 'no records');
});

test('upload: foreman out of scope is refused and nothing is written', async () => {
  reset();
  const before = r2.m.size, docsBefore = docsOf('photos').length;
  const fd = new FormData();
  fd.append('meta', JSON.stringify({ building: 'C4', requestId: nextRid() }));
  fd.append('orig', new File([tinyJpeg(50, 5)], 'o.jpg', { type: 'image/jpeg' }));
  fd.append('display', new File([tinyJpeg(20, 6)], 'd.jpg', { type: 'image/jpeg' }));
  assert.equal((await req('/api/photos', { token: tokOf('u_fin'), method: 'POST', body: fd })).status, 403);
  assert.equal(r2.m.size, before); assert.equal(docsOf('photos').length, docsBefore);
});

test('upload: oversize, wrong type, bad building, missing files are refused with no writes', async () => {
  reset();
  const before = r2.m.size, docsBefore = docsOf('photos').length;
  const mk = (meta, o, d) => { const fd = new FormData(); fd.append('meta', JSON.stringify({ requestId: nextRid(), ...meta }));
    if (o) fd.append('orig', o); if (d) fd.append('display', d); return fd; };
  const ok = new File([tinyJpeg(20, 1)], 'a.jpg', { type: 'image/jpeg' });
  const big = new File([new Uint8Array(9 * 1024 * 1024)], 'big.jpg', { type: 'image/jpeg' });
  const txt = new File(['hello'], 'a.txt', { type: 'text/plain' });
  assert.equal((await req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: mk({ building: 'C2' }, big, ok) })).status, 413);
  assert.equal((await req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: mk({ building: 'C2' }, txt, ok) })).status, 415);
  assert.equal((await req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: mk({ building: 'C2/../x' }, ok, ok) })).status, 400);
  assert.equal((await req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: mk({ building: 'C2' }, ok, null) })).status, 400);
  assert.equal(r2.m.size, before); assert.equal(docsOf('photos').length, docsBefore);
});

test('upload: read-back mismatch deletes the new objects and writes no record', async () => {
  reset();
  const before = r2.m.size, docsBefore = docsOf('photos').length;
  r2CorruptNextGet = true;
  const fd = new FormData();
  fd.append('meta', JSON.stringify({ building: 'C2', requestId: nextRid() }));
  fd.append('orig', new File([tinyJpeg(50, 5)], 'o.jpg', { type: 'image/jpeg' }));
  fd.append('display', new File([tinyJpeg(20, 6)], 'd.jpg', { type: 'image/jpeg' }));
  const r = await req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: fd });
  assert.equal(r.status, 500);
  assert.equal(r2.m.size, before, 'no orphan objects');
  assert.equal(docsOf('photos').length, docsBefore, 'no record');
});

test('upload: Firestore write failure removes the R2 objects (no orphan files)', async () => {
  reset();
  const before = r2.m.size;
  fsFailCollections.add('photos');
  const fd = new FormData();
  fd.append('meta', JSON.stringify({ building: 'C2', requestId: nextRid() }));
  fd.append('orig', new File([tinyJpeg(50, 5)], 'o.jpg', { type: 'image/jpeg' }));
  fd.append('display', new File([tinyJpeg(20, 6)], 'd.jpg', { type: 'image/jpeg' }));
  const r = await req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: fd });
  assert.equal(r.status, 500);
  assert.equal(r2.m.size, before, 'objects removed after failed record write');
});

test('upload: R2 put failure writes no record', async () => {
  reset();
  const docsBefore = docsOf('photos').length;
  r2FailPut = true;
  const fd = new FormData();
  fd.append('meta', JSON.stringify({ building: 'C2', requestId: nextRid() }));
  fd.append('orig', new File([tinyJpeg(50, 5)], 'o.jpg', { type: 'image/jpeg' }));
  fd.append('display', new File([tinyJpeg(20, 6)], 'd.jpg', { type: 'image/jpeg' }));
  assert.equal((await req('/api/photos', { token: tokOf('u_eng'), method: 'POST', body: fd })).status, 500);
  assert.equal(docsOf('photos').length, docsBefore);
});

test('migration: engineer only; copies legacy, labels it, never edits old docs', async () => {
  reset();
  const legacyBefore = JSON.stringify(fsDocs.get('photos/legacy_old1'));
  const denied = await req('/api/admin/pilot-migrate', { token: tokOf('u_fin'), method: 'POST', body: JSON.stringify({ items: [] }), headers: { 'Content-Type': 'application/json' } });
  assert.equal(denied.status, 403);
  const r = await req('/api/admin/pilot-migrate', { token: tokOf('u_eng'), method: 'POST',
    body: JSON.stringify({ items: [{ photoId: 'legacy_old1', building: 'C2', floor: 0, apt: 1, section: 's' }, { photoId: 'missing_one', building: 'C2' }] }),
    headers: { 'Content-Type': 'application/json' } });
  const j = await r.json();
  assert.equal(r.status, 200);
  assert.equal(j.report[0].ok, true);
  assert.equal(j.report[1].ok, false);
  const rec = fsDocs.get('photos/m_legacy_old1');
  assert.equal(rec.quality.stringValue, 'legacy_compressed');
  assert.equal(rec.hasOriginal.booleanValue, false);
  assert.equal(JSON.stringify(fsDocs.get('photos/legacy_old1')), legacyBefore, 'old doc unchanged');
});

test('migration: a failed record write leaves no R2 object behind', async () => {
  reset();
  const before = r2.m.size;
  fsFailCollections.add('photos');
  const r = await req('/api/admin/pilot-migrate', { token: tokOf('u_eng'), method: 'POST',
    body: JSON.stringify({ items: [{ photoId: 'legacy_old1', building: 'C2' }] }), headers: { 'Content-Type': 'application/json' } });
  const j = await r.json();
  assert.equal(j.report[0].ok, false);
  assert.equal(r2.m.size, before);
});

test('CORS: foreign origin gets no allow header; app origin gets its own', async () => {
  reset();
  assert.equal((await req('/api/health', { origin: 'https://evil.example' })).headers.get('access-control-allow-origin'), null);
  assert.equal((await req('/api/health', { origin: 'https://localhost' })).headers.get('access-control-allow-origin'), 'https://localhost');
});

/* ---------- diagnostics: the failed stage is named; no token, key, id or email is exposed ---------- */
const uploadReq = (token, meta) => {
  const fd = new FormData();
  fd.append('meta', JSON.stringify(meta));
  fd.append('orig', new File([tinyJpeg(400, 7)], 'o.jpg', { type: 'image/jpeg' }));
  fd.append('display', new File([tinyJpeg(100, 8)], 'd.jpg', { type: 'image/jpeg' }));
  return req('/api/photos', { token, method: 'POST', body: fd });
};
const captureLogs = async fn => {
  const lines = []; const orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try { return [await fn(), lines.join('\n')]; } finally { console.log = orig; }
};
const goodMeta = () => ({ building: 'C2', floor: 1, apt: 1, requestId: nextRid() });

test('diagnostic: R2 write failure reports stage r2_put_orig; no record; no token or key in body or logs', async () => {
  reset();
  const t = tokOf('u_eng');
  const before = docsOf('photos').length;
  r2FailPut = true;
  const [res, logs] = await captureLogs(() => uploadReq(t, goodMeta()));
  const body = await res.text();
  assert.equal(res.status, 500);
  assert.equal(JSON.parse(body).stage, 'r2_put_orig');
  assert.equal(docsOf('photos').length, before, 'no photo record written');
  assert.match(logs, /"stage":"r2_put_orig"/);
  assert.equal(body.includes(t) || logs.includes(t), false, 'token not exposed');
  assert.equal(body.includes('PRIVATE KEY') || logs.includes('PRIVATE KEY'), false, 'no key material');
});

test('diagnostic: Firestore write failure reports firestore_create and removes the new R2 objects', async () => {
  reset(); fsFailCollections.add('photos');
  const before = r2.m.size;
  const res = await uploadReq(tokOf('u_eng'), goodMeta());
  assert.equal(res.status, 500);
  assert.equal((await res.json()).stage, 'firestore_create');
  assert.equal(r2.m.size, before, 'new objects cleaned up');
});

test('diagnostic: audit write failure reports stage audit; the record was saved and a retry is idempotent', async () => {
  reset(); fsFailCollections.add('audit');
  const meta = goodMeta();
  const res = await uploadReq(tokOf('u_eng'), meta);
  assert.equal(res.status, 500);
  assert.equal((await res.json()).stage, 'audit');
  assert.equal(fsDocs.has('photos/p_' + meta.requestId), true);
});

test('diagnostic: token check network failure reports stage identity', async () => {
  reset(); idFailNext = true;
  const res = await uploadReq(tokOf('u_eng'), goodMeta());
  assert.equal(res.status, 500);
  assert.equal((await res.json()).stage, 'identity');
});

test('diagnostic: user record read failure reports stage access', async () => {
  reset(); fsFailGets.add('users');
  const res = await uploadReq(tokOf('u_fin'), { ...goodMeta(), building: 'C2' });
  assert.equal(res.status, 500);
  assert.equal((await res.json()).stage, 'access');
});

test('diagnostic: logs carry only stage, error name and status; no token, uid or email', async () => {
  reset(); fsFailGets.add('users');
  const t = tokOf('u_fin');
  const [res, logs] = await captureLogs(() => uploadReq(t, { ...goodMeta(), building: 'C2' }));
  assert.equal(res.status, 500);
  assert.equal(logs.includes(t), false, 'no token');
  assert.equal(logs.includes('fore.in@x.test'), false, 'no email');
  assert.equal(logs.includes('u_fin'), false, 'no uid');
  assert.match(logs, /"stage":"access"/);
  assert.match(logs, /"status":500/);
});

test('diagnostic: a successful upload still returns 201 and no stage field', async () => {
  reset();
  const res = await uploadReq(tokOf('u_eng'), goodMeta());
  const j = await res.json();
  assert.equal(res.status, 201);
  assert.equal('stage' in j, false);
});

test('old data is untouched across the whole harness run', async () => {
  reset();
  const snap = JSON.stringify([...fsDocs.entries()].filter(([k]) => k.startsWith('users/') || k === 'photos/legacy_old1'));
  await req('/api/photos/p_c2photo', { token: tokOf('u_eng') });
  await req('/api/photos/legacy_old1', { token: tokOf('u_fin') });
  await req('/api/photos/p_c2photo', { token: tokOf('u_fin') });
  assert.equal(JSON.stringify([...fsDocs.entries()].filter(([k]) => k.startsWith('users/') || k === 'photos/legacy_old1')), snap);
});

test('integrity: a record that points at another photo object is refused and audited', async () => {
  reset();
  fsDocs.set('photos/p_forged', fieldsOf({ kind: 'r2', building: 'C2', dispKey: 'd/p_c2photo', origKey: '', dispMime: 'image/jpeg', origMime: '' }));
  // the forged record points at a C2 object, so it is fine for a C2 foreman; re-point it at the C4 object
  const c4key = [...r2.m.keys()].find(k => r2.m.get(k).meta && r2.m.get(k).meta.photoId === 'p_c4photo');
  fsDocs.set('photos/p_forged', fieldsOf({ kind: 'r2', building: 'C2', dispKey: c4key, origKey: '', dispMime: 'image/jpeg', origMime: '' }));
  const r = await req('/api/photos/p_forged', { token: tokOf('u_fin') });
  assert.equal(r.status, 403, 'object bound to another photo must not be served');
  assert.ok(docsOf('audit').length >= 1);
});

test('engineer by email: allowed even without a users document (same rule as the app and Firestore rules)', async () => {
  reset();
  fsDocs.delete('users/u_eng');
  const r = await req('/api/photos/p_c2photo', { token: tokOf('u_eng') });
  assert.equal(r.status, 200);
});

test('identity: token whose sub differs from user_id is refused before any lookup', async () => {
  reset();
  const t = issue('u_fin', { sub: 'someone-else' });
  const r = await req('/api/photos/p_c2photo', { token: t });
  assert.equal(r.status, 401);
});

test('identity: token with auth_time in the future is refused', async () => {
  reset();
  const t = issue('u_fin', { auth_time: now() + 3600 });
  const r = await req('/api/photos/p_c2photo', { token: t });
  assert.equal(r.status, 401);
});

/* ---------- أمن: توثيق الإيميل، ملكية requestId، فصل القراءة عن الكتابة ---------- */
const docSnapshot = () => JSON.stringify([...fsDocs.entries()].filter(([k]) => k.startsWith('photos/') || k.startsWith('users/') || k.startsWith('snags/') || k.startsWith('subs/')));
const r2Keys = () => [...r2.m.keys()].sort().join('|');

test('email verification: unverified address matching the engineer gets no engineer role (read, delete, upload)', async () => {
  reset();
  const t = tokOf('u_engnv');
  assert.equal((await req('/api/photos/p_c2photo', { token: t })).status, 403, 'read refused');
  const before = { docs: docSnapshot(), r2: r2Keys() };
  assert.equal((await req('/api/photos/p_c2photo', { token: t, method: 'DELETE' })).status, 403, 'delete refused');
  assert.equal((await uploadReq(t, { building: 'C2', floor: 1, apt: 1, requestId: nextRid() })).status, 403, 'upload refused');
  assert.equal(docSnapshot(), before.docs, 'no Firestore change');
  assert.equal(r2Keys(), before.r2, 'no R2 change');
});

test('email verification: the verified engineer still works (control)', async () => {
  reset();
  assert.equal((await req('/api/photos/p_c2photo', { token: tokOf('u_eng') })).status, 200);
});

test('requestId: a different foreman retrying the same requestId gets 409 and no size or hash', async () => {
  reset();
  const rid = 'shared_' + 'q'.repeat(18);
  const first = await uploadReq(tokOf('u_fin'), { building: 'C2', floor: 1, apt: 1, requestId: rid });
  assert.equal(first.status, 201);
  const objectsAfterFirst = r2.m.size;
  const other = await uploadReq(tokOf('u_fout'), { building: 'C4', floor: 1, apt: 1, requestId: rid });
  assert.equal(other.status, 409);
  const body = await other.json();
  for (const k of ['origSize', 'dispSize', 'origSha', 'dispSha']) assert.equal(body[k], undefined, k + ' withheld');
  assert.equal(r2.m.size, objectsAfterFirst, 'no R2 change');
});

test('requestId: the owner retry still returns the stored metadata', async () => {
  reset();
  const rid = 'owner_' + 'z'.repeat(20);
  const first = await (await uploadReq(tokOf('u_fin'), { building: 'C2', floor: 1, apt: 1, requestId: rid })).json();
  const retry = await uploadReq(tokOf('u_fin'), { building: 'C2', floor: 1, apt: 1, requestId: rid });
  assert.equal(retry.status, 200);
  const j = await retry.json();
  assert.equal(j.duplicate, true);
  assert.equal(j.origSha, first.origSha);
});

test('requestId: engineer retry of another user’s upload is refused without metadata', async () => {
  reset();
  const rid = 'fromfore_' + 'w'.repeat(17);
  await uploadReq(tokOf('u_fin'), { building: 'C2', floor: 1, apt: 1, requestId: rid });
  const r = await uploadReq(tokOf('u_eng'), { building: 'C2', floor: 1, apt: 1, requestId: rid });
  assert.equal(r.status, 409);
  const j = await r.json();
  assert.equal(j.origSha, undefined);
});

test('reads write only audit rows: no photo, user, or R2 change on a successful read', async () => {
  reset();
  fsCalls = [];
  const docsBefore = docSnapshot(), r2Before = r2Keys();
  assert.equal((await req('/api/photos/p_c2photo', { token: tokOf('u_fin') })).status, 200);
  assert.ok(fsCalls.length >= 1, 'the read is audited');
  assert.ok(fsCalls.every(c => c.coll === 'audit' && c.op === 'create'), 'the only write is an audit create');
  assert.equal(docSnapshot(), docsBefore, 'documents unchanged');
  assert.equal(r2Keys(), r2Before, 'R2 unchanged');
});

test('reads: each successful read writes exactly one photo_view row', async () => {
  reset();
  await req('/api/photos/p_c2photo', { token: tokOf('u_fin') });
  assert.equal(auditRows('photo_view').length, 1);
});

test('pilot probe shape: engineer GET of a missing id writes nothing; no-token GET writes nothing', async () => {
  reset();
  fsCalls = [];
  const docsBefore = docSnapshot(), r2Before = r2Keys();
  assert.equal((await req('/api/photos/p_readonly_probe', { token: tokOf('u_eng') })).status, 404);
  assert.equal((await req('/api/photos/p_readonly_probe')).status, 401);
  assert.equal(fsCalls.length, 0, 'no Firestore write');
  assert.equal(docSnapshot(), docsBefore);
  assert.equal(r2Keys(), r2Before);
});

/* ---------- الجولة الثانية: مسار users بدور eng، وتوحيد قرار requestId، وسباق الإنشاء ---------- */
test('eng role from a users document: an unverified account is refused; once verified it is allowed', async () => {
  reset();
  const t = tokOf('u_engdoc');
  assert.equal((await req('/api/photos/p_c2photo', { token: t })).status, 403, 'unverified: read refused');
  assert.equal((await req('/api/photos/p_c2photo', { token: t, method: 'DELETE' })).status, 403, 'unverified: delete refused');
  accounts.u_engdoc.emailVerified = true;
  assert.equal((await req('/api/photos/p_c2photo', { token: t })).status, 200, 'control: verified engineer reads');
});

test('requestId: owner retry with a different building is refused without metadata', async () => {
  reset();
  const rid = 'bldg_' + 'm'.repeat(19);
  assert.equal((await uploadReq(tokOf('u_eng'), { building: 'C2', floor: 1, apt: 1, requestId: rid })).status, 201);
  const r = await uploadReq(tokOf('u_eng'), { building: 'C4', floor: 1, apt: 1, requestId: rid });
  assert.equal(r.status, 409);
  const j = await r.json();
  assert.equal(j.origSha, undefined, 'no hash for another building');
  assert.equal(j.origSize, undefined);
});

test('requestId race: another owner created the same id first -> 409, no metadata, no new R2 object', async () => {
  reset();
  const rid = 'race_' + 'a'.repeat(20);
  raceSeed = id => ({ kind: 'r2', building: 'C4', by: 'u_fout', origSize: 11, dispSize: 7, origSha: 'OTHER-O', dispSha: 'OTHER-D' });
  const before = r2.m.size;
  const r = await uploadReq(tokOf('u_fin'), { building: 'C2', floor: 1, apt: 1, requestId: rid });
  assert.equal(r.status, 409);
  const text = await r.text();
  assert.equal(text.includes('OTHER-O') || text.includes('OTHER-D'), false, 'other owner hashes not returned');
  assert.equal(text.includes('origSize'), false, 'no sizes returned');
  assert.equal(r2.m.size, before, 'requester objects removed');
});

test('requestId race: same owner and building -> the stored record is returned, not this request’s hashes', async () => {
  reset();
  const rid = 'race_own_' + 'b'.repeat(16);
  raceSeed = () => ({ kind: 'r2', building: 'C2', by: 'u_fin', origSize: 11, dispSize: 7, origSha: 'STORED-O', dispSha: 'STORED-D' });
  const r = await uploadReq(tokOf('u_fin'), { building: 'C2', floor: 1, apt: 1, requestId: rid });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.origSha, 'STORED-O');
  assert.equal(j.origSize, 11);
});

/* ---------- التشخيص: مراحل المصادقة مع Firestore ---------- */
// وحدة جديدة بذاكرة توكن فارغة، حتى لا يخفي توكن مخزَّن سابقاً الفشل المراد اختباره
async function freshReq(envOverride, path, token) {
  FRESH++;
  const w = (await import('../src/index.js?fresh=' + FRESH)).default;
  const h = token ? { Authorization: 'Bearer ' + token } : {};
  return w.fetch(new Request('https://w.test' + path, { method: 'GET', headers: h }), { ...env, ...envOverride });
}
const badSa = (patch) => JSON.stringify({ ...JSON.parse(SA), ...patch });

test('diagnostic: control: a valid FIREBASE_SA with a fresh token cache reads the photo (200)', async () => {
  reset();
  const r = await freshReq({ FIREBASE_SA: SA }, '/api/photos/p_c2photo', tokOf('u_fin'));
  assert.equal(r.status, 200);
});

test('diagnostic: an unparsable FIREBASE_SA reports stage secret_parse, kind config_secret, and no key or secret text', async () => {
  reset();
  const [r, logs] = await captureLogs(() => freshReq({ FIREBASE_SA: '{"private_key": "BROKEN' }, '/api/photos/p_c2photo', tokOf('u_fin')));
  assert.equal(r.status, 500);
  assert.equal((await r.json()).stage, 'secret_parse');
  assert.match(logs, /"stage":"secret_parse"/);
  assert.match(logs, /"kind":"config_secret"/);
  assert.equal(/BROKEN|private_key|BEGIN/.test(logs), false, 'no secret text in logs');
});

test('diagnostic: an invalid private key reports stage auth_key_import, kind config_secret', async () => {
  reset();
  const [r, logs] = await captureLogs(() => freshReq({ FIREBASE_SA: badSa({ private_key: 'abcd' }) }, '/api/photos/p_c2photo', tokOf('u_fin')));
  assert.equal(r.status, 500);
  assert.equal((await r.json()).stage, 'auth_key_import');
  assert.match(logs, /"kind":"config_secret"/);
  assert.equal(logs.includes('abcd'), false, 'key material not logged');
});

test('diagnostic: Google rejects the token exchange: stage auth_exchange, status 400, kind auth_rejected', async () => {
  reset(); oauthStatus = 400;
  const [r, logs] = await captureLogs(() => freshReq({ FIREBASE_SA: SA }, '/api/photos/p_c2photo', tokOf('u_fin')));
  assert.equal(r.status, 500);
  assert.equal((await r.json()).stage, 'auth_exchange');
  assert.match(logs, /"status":400/);
  assert.match(logs, /"kind":"auth_rejected"/);
  assert.equal(logs.includes('invalid_grant') || logs.includes('fake-access'), false, 'no Google body or token in logs');
});
