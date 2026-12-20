// منطق تصنيف البنايات حسب القسم (Structures / Finish) وحساب الإنجاز لكل قسم.
// وحدة نقية بلا اعتماد على Firebase أو DOM. كل بناية تتبع قسماً واحداً فقط، ولا يوجد خيار Both.

export const SECTIONS = Object.freeze(['structures', 'finish']);

// القيمة الصالحة الوحيدة هي أحد القسمين. أي قيمة أخرى (أو غياب القيمة) تعني "غير مصنفة".
export function normalizeSection(value) {
  return SECTIONS.includes(value) ? value : null;
}

// يقسم قائمة البنايات إلى ثلاث مجموعات. كل بناية تظهر في مجموعة واحدة فقط.
// sectionOf(code) يعيد القيمة المخزنة للبناية، أو undefined/null إن لم تُصنَّف.
export function groupBuildings(codes, sectionOf) {
  const out = { structures: [], finish: [], unclassified: [] };
  const seen = new Set();
  for (const code of codes) {
    if (seen.has(code)) continue; // حماية من تكرار رمز البناية
    seen.add(code);
    const s = normalizeSection(sectionOf(code));
    if (s) out[s].push(code);
    else out.unclassified.push(code);
  }
  return out;
}

// يجمع إحصائيات قسم واحد من معلومات البنايات.
// infoOf(code) يعيد { done, snag, pend, ready, items } كما تعيدها bInfo في التطبيق.
// floors و apts و checklistTotal: أبعاد البناية الواحدة (16 و4 و62 في النسخة الحالية).
// الإنجاز = البنود المنجزة / (عدد البنايات × الطوابق × الشقق × البنود). null إن لم تكن هناك بنايات.
export function sectionProgress(codes, infoOf, { floors, apts, checklistTotal }) {
  const totals = { buildings: codes.length, apartments: 0, done: 0, ready: 0, waitingRepair: 0, waitingInspection: 0, items: 0 };
  for (const code of codes) {
    const i = infoOf(code);
    totals.done += i.done;
    totals.ready += i.ready;
    totals.waitingRepair += i.snag;
    totals.waitingInspection += i.pend;
    totals.items += i.items;
  }
  totals.apartments = codes.length * floors * apts;
  const possible = totals.apartments * checklistTotal;
  totals.pct = possible > 0 ? Math.round((totals.items / possible) * 100) : null;
  return totals;
}
