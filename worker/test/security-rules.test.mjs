// فحص قواعد Firestore دون أي اتصال. لا يكتفي بوجود نص في الملف:
// - يستخرج جسم كل دالة بمطابقة الأقواس نفسها، لا بنافذة نصية.
// - يقيّم تعبير isEng() وقراءة invites بقيم توكن تجريبية (موثّق/غير موثّق، إيميل مهندس/غير مهندس).
// - يتحقق من hasInvite بتقسيم جسمها إلى شروط "و" على المستوى الأعلى، فيتأكد أن شرط التوثيق شرط مستقل وليس داخل "أو".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
const ENG = ['sigmasur7@gmail.com', 'wissamabdnwry@gmail.com'];

function fnBody(name) {
  const start = rules.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} must exist`);
  const open = rules.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < rules.length; i++) {
    if (rules[i] === '{') depth++;
    else if (rules[i] === '}') { depth--; if (depth === 0) return rules.slice(open + 1, i); }
  }
  throw new Error('unterminated function ' + name);
}
function returnExpr(name) {
  const m = /return\s+([\s\S]*?);\s*$/.exec(fnBody(name).trim());
  assert.ok(m, `${name} must return an expression`);
  return m[1].replace(/\s+/g, ' ').trim();
}
// تقسيم على && بمستوى الأقواس صفر فقط (أي الشروط المرتبطة مباشرة بالتعبير كله)
function topConjuncts(expr) {
  const out = []; let depth = 0, cur = '';
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (depth === 0 && expr.startsWith('&&', i)) { out.push(cur.trim()); cur = ''; i++; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}
// ترجمة تعبير القواعد إلى JS محدود، ثم تقييمه بسياق توكن تجريبي
function toJs(expr) {
  let s = expr;
  if (s.includes('isEng()')) s = s.replace(/isEng\(\)/g, () => '(' + toJs(returnExpr('isEng')) + ')');
  s = s.replace(/request\.auth\.token\.email\.lower\(\)/g, '__TOK_EMAIL__');
  s = s.replace(/request\.auth\.token\.email_verified/g, '__TOK_VERIFIED__');
  s = s.replace(/request\.auth\.token\.email in \[([^\]]*)\]/g, '[$1].includes(__TOK_EMAIL__)');
  s = s.replace(/request\.auth\.token\.email/g, '__TOK_EMAIL__');
  s = s.replace(/request\.auth\.uid/g, '__TOK_UID__');
  s = s.replace(/\bsigned\(\)/g, '__SIGNED__');
  s = s.replace(/(?<![.\w])email(?!\w)/g, '__DOC_EMAIL__');
  return s.replace(/__TOK_EMAIL__/g, 'ctx.email').replace(/__TOK_VERIFIED__/g, 'ctx.verified')
    .replace(/__TOK_UID__/g, 'ctx.uid').replace(/__SIGNED__/g, '(ctx.uid != null)').replace(/__DOC_EMAIL__/g, 'ctx.docEmail');
}
function evaluate(expr, ctx) {
  return Boolean(new Function('ctx', 'return (' + toJs(expr) + ');')(ctx));
}
const ctx = ({ uid = 'u1', verified = false, email = '', docEmail = '' } = {}) =>
  ({ uid, verified, email, docEmail });

test('isEng(): the verified clause is a top-level condition of the expression', () => {
  assert.ok(topConjuncts(returnExpr('isEng')).includes('request.auth.token.email_verified == true'));
});

test('isEng(): engineer email with a verified address is allowed', () => {
  assert.equal(evaluate(returnExpr('isEng'), ctx({ verified: true, email: ENG[0] })), true);
});

test('isEng(): engineer email WITHOUT verification is refused (fail case)', () => {
  assert.equal(evaluate(returnExpr('isEng'), ctx({ verified: false, email: ENG[0] })), false);
  assert.equal(evaluate(returnExpr('isEng'), ctx({ verified: false, email: ENG[1] })), false);
});

test('isEng(): verified address that is not an engineer is refused', () => {
  assert.equal(evaluate(returnExpr('isEng'), ctx({ verified: true, email: 'someone@x.test' })), false);
});

test('isEng(): unsigned requests are refused', () => {
  assert.equal(evaluate(returnExpr('isEng'), ctx({ uid: null, verified: true, email: ENG[0] })), false);
});

test('hasInvite(): email_verified is a top-level condition, not inside an “or”', () => {
  const parts = topConjuncts(returnExpr('hasInvite'));
  assert.ok(parts.includes('request.auth.token.email_verified == true'), 'verification conjunct');
  assert.ok(parts.some(p => /role == 'viewer'/.test(p)), 'viewer role conjunct kept');
  assert.ok(parts.some(p => /exists\(/.test(p)), 'invite existence kept');
});

// قراءة الدعوات: نستخرج تعبير allow read من كتلة match /invites
const invitesRead = (() => {
  const i = rules.indexOf('match /invites/{email}');
  assert.ok(i >= 0, 'invites block must exist');
  const m = /allow read: if ([^;]+);/.exec(rules.slice(i, i + 600));
  assert.ok(m, 'invites read rule must exist');
  return m[1].replace(/\s+/g, ' ').trim();
})();

test('invites read: a verified invitee reads their own invite (no regression for real viewers)', () => {
  assert.equal(evaluate(invitesRead, ctx({ uid: 'v1', verified: true, email: 'viewer@x.test', docEmail: 'viewer@x.test' })), true);
});

test('invites read: an unverified address cannot read an invite for that address (fail case)', () => {
  assert.equal(evaluate(invitesRead, ctx({ uid: 'v1', verified: false, email: 'viewer@x.test', docEmail: 'viewer@x.test' })), false);
});

test('invites read: a verified user cannot read an invite for someone else', () => {
  assert.equal(evaluate(invitesRead, ctx({ uid: 'v1', verified: true, email: 'viewer@x.test', docEmail: 'other@x.test' })), false);
});

test('invites read: verified engineer keeps access; unverified engineer address does not', () => {
  assert.equal(evaluate(invitesRead, ctx({ verified: true, email: ENG[0], docEmail: 'other@x.test' })), true);
  assert.equal(evaluate(invitesRead, ctx({ verified: false, email: ENG[0], docEmail: 'other@x.test' })), false);
});
