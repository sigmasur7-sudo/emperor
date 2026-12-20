import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTIONS, normalizeSection, groupBuildings, sectionProgress } from '../sections.mjs';

const DIMS = { floors: 16, apts: 4, checklistTotal: 62 };

// معلومات بناية افتراضية مبنية على الأبعاد أعلاه
const info = (items, done = 0, ready = 0, snag = 0) => {
  const apts = DIMS.floors * DIMS.apts;
  return { done, ready, snag, pend: apts - done - ready - snag, items };
};

test('only two sections exist and no Both value', () => {
  assert.deepEqual([...SECTIONS], ['structures', 'finish']);
  assert.equal(SECTIONS.includes('both'), false);
});

test('normalizeSection accepts only the two sections', () => {
  assert.equal(normalizeSection('structures'), 'structures');
  assert.equal(normalizeSection('finish'), 'finish');
  assert.equal(normalizeSection('both'), null);
  assert.equal(normalizeSection('Structures'), null);
  assert.equal(normalizeSection(''), null);
  assert.equal(normalizeSection(undefined), null);
  assert.equal(normalizeSection(null), null);
});

test('each building appears in exactly one group', () => {
  const map = { C2: 'structures', C4: 'finish', C6: 'structures' };
  const g = groupBuildings(['C2', 'C4', 'C6'], c => map[c]);
  assert.deepEqual(g.structures, ['C2', 'C6']);
  assert.deepEqual(g.finish, ['C4']);
  assert.deepEqual(g.unclassified, []);
  const all = [...g.structures, ...g.finish, ...g.unclassified];
  assert.equal(new Set(all).size, all.length);
});

test('unclassified buildings are kept out of both sections', () => {
  const g = groupBuildings(['C2', 'C4'], c => (c === 'C2' ? 'finish' : undefined));
  assert.deepEqual(g.finish, ['C2']);
  assert.deepEqual(g.structures, []);
  assert.deepEqual(g.unclassified, ['C4']);
});

test('invalid stored values count as unclassified, never as Both', () => {
  const g = groupBuildings(['C2', 'C4', 'C6'], c => ({ C2: 'both', C4: 'FINISH', C6: 7 })[c]);
  assert.deepEqual(g.unclassified, ['C2', 'C4', 'C6']);
  assert.deepEqual(g.structures, []);
  assert.deepEqual(g.finish, []);
});

test('duplicate building codes are counted once', () => {
  const g = groupBuildings(['C2', 'C2'], () => 'structures');
  assert.deepEqual(g.structures, ['C2']);
});

test('section progress is independent of the other section', () => {
  const infos = { C2: info(0), C4: info(DIMS.floors * DIMS.apts * DIMS.checklistTotal) };
  const s = sectionProgress(['C2'], c => infos[c], DIMS);
  assert.equal(s.pct, 0);
  const f = sectionProgress(['C4'], c => infos[c], DIMS);
  assert.equal(f.pct, 100);
});

test('section progress counts apartments by status', () => {
  const total = DIMS.floors * DIMS.apts * DIMS.checklistTotal;
  const p = sectionProgress(['C2'], () => info(total / 2, 10, 5, 3), DIMS);
  assert.equal(p.apartments, 64);
  assert.equal(p.done, 10);
  assert.equal(p.ready, 5);
  assert.equal(p.waitingRepair, 3);
  assert.equal(p.waitingInspection, 64 - 10 - 5 - 3);
  assert.equal(p.pct, 50);
});

test('empty section returns null percentage, not zero', () => {
  const p = sectionProgress([], () => info(0), DIMS);
  assert.equal(p.buildings, 0);
  assert.equal(p.pct, null);
});

test('overall progress equals the sum of section items, with no double counting', () => {
  const map = { C2: 'structures', C4: 'finish', C6: 'finish' };
  const items = { C2: 100, C4: 200, C6: 300 };
  const g = groupBuildings(['C2', 'C4', 'C6'], c => map[c]);
  const sSum = sectionProgress(g.structures, c => info(items[c]), DIMS).items
    + sectionProgress(g.finish, c => info(items[c]), DIMS).items;
  assert.equal(sSum, 100 + 200 + 300);
});
