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
