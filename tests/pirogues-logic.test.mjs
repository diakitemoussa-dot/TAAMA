import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../app/pirogues-logic.js';

test('smootherstep : bornes, milieu et dérivées nulles aux extrémités', () => {
  assert.equal(P.smootherstep(-1), 0);
  assert.equal(P.smootherstep(2), 1);
  assert.ok(Math.abs(P.smootherstep(0.5) - 0.5) < 1e-9);
  assert.ok(P.smootherstep(0.01) < 2e-5);
});

test('tripDuration : proportionnelle à la longueur, avec un minimum', () => {
  assert.equal(P.tripDuration(3), P.MIN_TRIP);
  assert.ok(Math.abs(P.tripDuration(300, 3) - 100) < 1e-9);
});

test('longestWaterRun : choisit le plus long tronçon d\'eau continu', () => {
  const water = (x) => (x >= 10 && x <= 20) || (x >= 40 && x <= 90);
  const r = P.longestWaterRun((x) => water(x), 0, 120, 0, 1);
  assert.deepEqual(r, { a: 40, b: 90 });
  assert.equal(P.longestWaterRun(() => false, 0, 10, 0), null);
  assert.deepEqual(P.longestWaterRun(() => true, 0, 10, 0), { a: 0, b: 10 });
});

test('dockPoints : pirogues dans l\'eau, joueur sur la berge, caps opposés', () => {
  const d = P.dockPoints({ a: 100, b: 300 }, 50);
  assert.ok(d.west.boat.x > 100 && d.west.stand.x < 100);
  assert.ok(d.east.boat.x < 300 && d.east.stand.x > 300);
  assert.ok(Math.abs(d.west.yaw - Math.PI / 2) < 1e-9 && Math.abs(d.east.yaw + Math.PI / 2) < 1e-9);
});

test('routePoint : part de A, arrive en B, cap vers l\'est pour un trajet ouest → est', () => {
  const a = { x: 0, z: 0 }, b = { x: 200, z: 0 };
  const p0 = P.routePoint(a, b, 0), p1 = P.routePoint(a, b, 1), pm = P.routePoint(a, b, 0.5);
  assert.ok(Math.abs(p0.x) < 1e-9 && Math.abs(p0.z) < 1e-9);
  assert.ok(Math.abs(p1.x - 200) < 1e-9 && Math.abs(p1.z) < 1e-9);
  assert.ok(Math.abs(pm.z) > 1, 'arc latéral au milieu');
  assert.ok(Math.abs(pm.z) < 0.05 * 200);
  assert.ok(Math.abs(P.routePoint(a, b, 0.2).yaw - Math.PI / 2) < 0.5);
});

test('rideProgress : douce au départ et à l\'arrivée, rapide au milieu, monotone', () => {
  const T = 60;
  assert.ok(P.rideProgress(0, T).v < 0.01);
  assert.ok(P.rideProgress(T, T).v < 0.01 && P.rideProgress(T, T).done);
  assert.ok(P.rideProgress(T / 2, T).v > 0.98);
  let prev = -1;
  for (let t = 0; t <= T; t += 1) { const u = P.rideProgress(t, T).u; assert.ok(u >= prev); prev = u; }
});

test('bob : amplitudes bornées (pas de mouvements brusques)', () => {
  for (let t = 0; t < 60; t += 0.37) {
    const m = P.bob(t, 0.3, 1);
    assert.ok(Math.abs(m.heave) < 0.15 && Math.abs(m.roll) < 0.1 && Math.abs(m.pitch) < 0.06);
  }
});

test('canBoard et poleStroke', () => {
  assert.ok(P.canBoard(0, 0, 3, 4, 6) && !P.canBoard(0, 0, 30, 40, 6));
  for (let p = 0; p <= 1.001; p += 0.05) assert.ok(Math.abs(P.poleStroke(p)) <= 0.5 + 1e-9);
  assert.ok(Math.abs(P.poleStroke(0) - P.poleStroke(1)) < 0.12, 'le geste boucle');
});

test('driveStep : accélère en douceur, tourne, et reste dans l\'eau', () => {
  const water = (x) => x < 50;                                  // la rive est en x = 50
  const s = { x: 0, z: 0, yaw: Math.PI / 2, v: 0 };             // cap vers l'est (+x)
  for (let i = 0; i < 60; i++) P.driveStep(s, { thr: 1, steer: 0 }, 0.1, water);
  assert.ok(s.v > 2 && s.v <= P.DRIVE.vmax + 1e-9 && s.x > 5);
  for (let i = 0; i < 400; i++) P.driveStep(s, { thr: 1, steer: 0 }, 0.1, water);
  assert.ok(s.x + P.DRIVE.lead <= 50 + 1e-9, 'ne dépasse pas la rive');
  assert.ok(s.blocked && Math.abs(s.v) < 0.1, 'à la rive il s\'arrête');
  const y0 = s.yaw; P.driveStep(s, { thr: 0, steer: 1 }, 0.5, water);
  assert.ok(s.yaw > y0, 'pivote même à l\'arrêt');
  const r = { x: 0, z: 0, yaw: 0, v: 0 }; for (let i = 0; i < 40; i++) P.driveStep(r, { thr: -1, steer: 0 }, 0.1, () => true);
  assert.ok(r.v < 0 && r.v >= -P.DRIVE.reverse - 1e-9, 'recul lent');
});

test('ringPoints : du plus proche au plus loin', () => {
  const pts = P.ringPoints(10, 10, 3, 6, 1.5, 8);
  assert.equal(pts.length, 3 * 8);
  assert.ok(pts[0].r === 3 && pts[pts.length - 1].r === 6);
  assert.ok(Math.abs(Math.hypot(pts[5].x - 10, pts[5].z - 10) - pts[5].r) < 1e-9);
});
