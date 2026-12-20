import test from 'node:test';
import assert from 'node:assert/strict';
import { accessFor, profileToCreate } from '../auth-gate.mjs';

const ENG = { isEng: true };
const NOT_ENG = { isEng: false };

test('unverified engineer gets no engineer privilege (verify screen)', () => {
  assert.equal(accessFor({ ...ENG, emailVerified: false, profile: null }).state, 'verify');
  assert.equal(accessFor({ ...ENG, emailVerified: false, profile: { role: 'eng' } }).state, 'verify');
});

test('verified engineer gets engineer role', () => {
  assert.equal(accessFor({ ...ENG, emailVerified: true, profile: null }).state, 'eng');
});

test('unverified new account (no profile) must verify first', () => {
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: false, profile: null }).state, 'verify');
});

test('unverified pending account must verify before it can be approved', () => {
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: false, profile: { role: 'pending' } }).state, 'verify');
});

test('unverified blocked account stays on verify screen until verified', () => {
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: false, profile: { role: 'blocked' } }).state, 'verify');
});

test('existing unverified foreman keeps access (rules do not require verification for foremen)', () => {
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: false, profile: { role: 'fore' } }).state, 'fore');
});

test('existing unverified active viewer keeps viewer access', () => {
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: false, profile: { role: 'viewer', active: true } }).state, 'viewer');
});

test('existing unverified viewer that was removed or disabled is blocked', () => {
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: false, profile: { role: 'viewer', removed: true } }).state, 'blocked');
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: false, profile: { role: 'viewer', active: false } }).state, 'blocked');
});

test('an unverified account with the engineer email never becomes fore/viewer via legacy path', () => {
  assert.equal(accessFor({ ...ENG, emailVerified: false, profile: { role: 'viewer', active: true } }).state, 'verify');
  assert.equal(accessFor({ ...ENG, emailVerified: false, profile: { role: 'fore' } }).state, 'verify');
});

test('verified foreman, viewer, blocked, pending map as before', () => {
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: true, profile: { role: 'fore' } }).state, 'fore');
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: true, profile: { role: 'viewer', active: true } }).state, 'viewer');
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: true, profile: { role: 'viewer', removed: true } }).state, 'blocked');
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: true, profile: { role: 'blocked' } }).state, 'blocked');
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: true, profile: { role: 'pending' } }).state, 'pending');
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: true, profile: null }).state, 'pending');
});

test('manager role (mgr) without verification or profile behaves like pending, not engineer', () => {
  assert.equal(accessFor({ ...NOT_ENG, emailVerified: true, profile: { role: 'mgr' } }).state, 'pending');
});

test('invite flow: unverified invited user writes no profile (no viewer before verification)', () => {
  const invite = { role: 'viewer', active: true, name: 'Ali' };
  assert.equal(profileToCreate({ uid: 'u1', email: 'a@x.test', emailVerified: false, invite, pendingName: 'Ali', now: 1 }), null);
});

test('invite flow: verified invited user becomes viewer with invite name', () => {
  const invite = { role: 'viewer', active: true, name: 'Ali' };
  const p = profileToCreate({ uid: 'u1', email: 'A@X.test', emailVerified: true, invite, pendingName: 'Other', now: 5 });
  assert.equal(p.role, 'viewer');
  assert.equal(p.invited, true);
  assert.equal(p.name, 'Ali');
  assert.equal(p.email, 'a@x.test');
});

test('inactive or non-viewer invite does not grant viewer role', () => {
  assert.equal(profileToCreate({ uid: 'u', email: 'a@x.test', emailVerified: true, invite: { role: 'viewer', active: false }, now: 1 }).role, 'pending');
  assert.equal(profileToCreate({ uid: 'u', email: 'a@x.test', emailVerified: true, invite: { role: 'eng' }, now: 1 }).role, 'pending');
});

test('verified new registration without invite becomes pending with typed name', () => {
  const p = profileToCreate({ uid: 'u2', email: 'New@X.test', emailVerified: true, invite: null, pendingName: '  Sara ', now: 9 });
  assert.equal(p.role, 'pending');
  assert.equal(p.name, 'Sara');
  assert.equal(p.id, 'u2');
});

test('without a typed name the profile name falls back to the email prefix', () => {
  const p = profileToCreate({ uid: 'u3', email: 'joe@x.test', emailVerified: true, invite: null, pendingName: '', now: 1 });
  assert.equal(p.name, 'joe');
});
