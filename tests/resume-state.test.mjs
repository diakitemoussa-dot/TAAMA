import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSnapshot } from '../app/resume-state.js';

const now = Date.UTC(2026, 11, 6);
const ok = { v: 1, t: now - 60000, pos: [174.7, 12.4, 33], yaw: 1.2, car: { x: 10, y: 5, z: 20, yaw: 0.5 }, driving: true, hour: 25.5 };

test('instantané valide : conservé, heure ramenée dans 0–24', () => {
  const s = sanitizeSnapshot(ok, now);
  assert.deepEqual(s.pos, [174.7, 12.4, 33]);
  assert.equal(s.driving, true);
  assert.equal(s.hour, 1.5);
  assert.equal(s.car.x, 10);
});
test('au volant sans voiture connue : redevient à pied', () => {
  const s = sanitizeSnapshot({ ...ok, car: null }, now);
  assert.equal(s.driving, false);
  assert.equal(s.car, null);
});
test('rejette : mauvaise version, trop vieux, position absurde, valeurs non numériques', () => {
  assert.equal(sanitizeSnapshot({ ...ok, v: 2 }, now), null);
  assert.equal(sanitizeSnapshot({ ...ok, t: now - 31 * 24 * 3600 * 1000 }, now), null);
  assert.equal(sanitizeSnapshot({ ...ok, pos: [1e6, 5, 0] }, now), null);
  assert.equal(sanitizeSnapshot({ ...ok, pos: [1, NaN, 2] }, now), null);
  assert.equal(sanitizeSnapshot({ ...ok, pos: ['a', 1, 2] }, now), null);
  assert.equal(sanitizeSnapshot(null, now), null);
  assert.equal(sanitizeSnapshot('x', now), null);
});
test('voiture invalide ignorée, joueur gardé', () => {
  const s = sanitizeSnapshot({ ...ok, car: { x: 'z', y: 1, z: 2, yaw: 0 } }, now);
  assert.equal(s.car, null);
  assert.deepEqual(s.pos, [174.7, 12.4, 33]);
});

test('orientation : angle de caméra et inclinaison conservés ; anciens instantanés sans ces champs acceptés', () => {
  const s = sanitizeSnapshot({ ...ok, camYaw: 0.7, pitch: -0.2 }, now);
  assert.equal(s.camYaw, 0.7); assert.equal(s.pitch, -0.2);
  const old = sanitizeSnapshot(ok, now);
  assert.equal(old.camYaw, ok.yaw); assert.equal(old.pitch, null);
});

test('labo : rouvert seulement si l\'instantané le dit (lab 1 ou 2), sinon 0', () => {
  assert.equal(sanitizeSnapshot(ok, now).lab, 0);                       // ancien instantané ou joueur dans le monde : pas de labo
  assert.equal(sanitizeSnapshot({ ...ok, lab: 1 }, now).lab, 1);
  assert.equal(sanitizeSnapshot({ ...ok, lab: 2 }, now).lab, 2);
  assert.equal(sanitizeSnapshot({ ...ok, lab: 7 }, now).lab, 0);
  assert.equal(sanitizeSnapshot({ ...ok, lab: 'open' }, now).lab, 0);
});
