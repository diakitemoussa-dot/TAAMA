import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../app/foule-logic.js';

const nodes = [[0, 0], [10, 0], [20, 0], [10, 10], [500, 0]];
const edges = [[0, 1], [1, 2], [1, 3, 0], [2, 4], [0, 3, 1]];
const adj = L.buildWalkGraph(nodes, edges);

test('graphe : ni gué ni tronçon trop long', () => {
  assert.deepEqual(adj[0], [1]);
  assert.ok(!adj[2].includes(4));
  assert.deepEqual(adj[4], []);
});
test('nextNode : pas de demi-tour sauf en cul-de-sac', () => {
  for (let i = 0; i < 20; i++) assert.notEqual(L.nextNode(adj, 1, 0), 0);
  assert.equal(L.nextNode(adj, 0, 1), 1);
  assert.equal(L.nextNode(adj, 4, -1), -1);
});
test('marcheur : avance, change de tronçon, reste sur le graphe', () => {
  const w = L.makeWalker(0, 1, nodes); w.s = 0; w.speed = 5; w.side = 1;
  for (let i = 0; i < 400; i++) { assert.ok(L.advanceWalker(w, 0.1, nodes, adj, () => 0.99)); assert.ok(adj[w.a].includes(w.b)); }
});
test('pose : décalée sur le côté de la piste, cap le long du tronçon', () => {
  const w = { a: 0, b: 1, s: 5, len: 10, side: 1 }, p = L.walkerPose(w, nodes);
  assert.ok(Math.abs(p.x - 5) < 1e-9); assert.ok(Math.abs(Math.abs(p.z) - L.SIDE_OFFSET) < 1e-9);
  assert.ok(Math.abs(p.yaw - Math.PI / 2) < 1e-9);
});
test('anneau d\'apparition et nombre par qualité', () => {
  const g = L.buildNodeGrid(nodes, adj, 40);
  const r = L.nodesInRing(g, nodes, 0, 0, 5, 15); assert.deepEqual(r.sort(), [1, 3]);
  assert.ok(L.crowdSize('low') < L.crowdSize('mid') && L.crowdSize('mid') < L.crowdSize('high'));
});
test('inView : devant oui, derrière non', () => {
  assert.equal(L.inView(0, 0, 1, 0, 50, 0), true);
  assert.equal(L.inView(0, 0, 1, 0, -50, 0), false);
});

/* ---------- nuit : les habitants rentrent à 23 h et ressortent à 5 h ---------- */
test('présence : jour = tous, 23 h → 0 h 30 = ils rentrent, nuit = personne, 5 h → 6 h 30 = ils ressortent', () => {
  assert.equal(L.crowdPresence(12), 1);
  assert.equal(L.crowdPresence(22.9), 1);
  assert.equal(L.crowdPresence(23), 1);
  assert.ok(L.crowdPresence(23.5) < 1 && L.crowdPresence(23.5) > 0.4);
  assert.ok(L.crowdPresence(24) < L.crowdPresence(23.5));
  assert.equal(L.crowdPresence(0.5), 0);
  assert.equal(L.crowdPresence(3), 0);
  assert.equal(L.crowdPresence(5), 0);
  assert.ok(L.crowdPresence(5.5) > 0 && L.crowdPresence(5.5) < 1);
  assert.equal(L.crowdPresence(6.5), 1);
  assert.equal(L.crowdPresence(27), L.crowdPresence(3));       // l'heure est prise modulo 24
});
test('présence : ils rentrent un par un (seuil personnel), jamais personne de nuit', () => {
  assert.equal(L.isOutside(0, 0.001), false);
  assert.equal(L.isOutside(1, 0.999), true);
  const p = L.crowdPresence(23.7), dehors = [0.1, 0.3, 0.5, 0.7, 0.9].filter((t) => L.isOutside(p, t)).length;
  assert.ok(dehors > 0 && dehors < 5);
});

/* ---------- voiture : esquive, chute, relevé ---------- */
const car = { x: 0, z: 0, yaw: 0, speed: 12 };           // roule vers +Z
test('voiture : danger devant, aucun danger derrière, sur le côté ou à l\'arrêt', () => {
  assert.equal(L.carThreat(car, 0.3, 12), 'dodge');
  assert.equal(L.carThreat(car, 1.9, 10), 'dodge');       // piéton au bord de la piste : il s'écarte aussi
  assert.equal(L.carThreat(car, 0.2, 1.5), 'hit');
  assert.equal(L.carThreat(car, 0, -12), null);           // derrière elle
  assert.equal(L.carThreat(car, 6, 10), null);            // loin sur le côté
  assert.equal(L.carThreat({ ...car, speed: 0.5 }, 0.2, 1.5), null);   // presque arrêtée : pas de danger
  assert.equal(L.carThreat({ ...car, speed: -8 }, 0, -10), 'dodge');    // marche arrière : le danger est derrière
});
test('esquive : il s\'écarte du côté où il se trouve, revient, puis marche', () => {
  const w = { px: 1.5, pz: 10, rx: null };
  L.startDodge(w, car, () => 0.9);                        // pas de saut (rnd ≥ 0,5)
  assert.equal(w.rx.type, 'dodge'); assert.ok(w.rx.ux > 0.9);          // vers la droite (+X)
  const p = {}; let walk = true;
  for (let t = 0; t < 0.6; t += 0.05) { walk = L.updateReaction(w, 0.05); L.reactionPose(w, p); }
  assert.ok(p.ox > 2.0 && p.tilt === 0); assert.equal(walk, false);     // écarté, arrêté
  for (let t = 0; t < 1.5; t += 0.05) walk = L.updateReaction(w, 0.05);
  assert.equal(walk, true);                                              // retour : il peut remarcher
  for (let t = 0; t < 2; t += 0.05) L.updateReaction(w, 0.05);
  assert.equal(w.rx, null); L.reactionPose(w, p); assert.equal(p.ox, 0);
});
test('esquive : le saut s\'élève puis retombe', () => {
  const w = { px: 0.1, pz: 10, rx: null }; L.startDodge(w, car, () => 0.1);   // saut
  assert.equal(w.rx.hop, true);
  const p = {}; let max = 0; for (let t = 0; t < 0.7; t += 0.02) { L.updateReaction(w, 0.02); L.reactionPose(w, p); max = Math.max(max, p.oy); }
  assert.ok(max > 0.3 && max <= L.DODGE.hop + 1e-9); assert.ok(p.oy < 0.05);
});
test('chute : poussé dans le sens de la voiture, tombe à plat, reste au sol, se relève, remarche', () => {
  const w = { px: 0.2, pz: 1.5, rx: null }; L.startFall(w, car, () => 0.5);
  assert.equal(w.rx.type, 'fall'); assert.ok(w.rx.dz > 0.9);            // poussé vers +Z
  const p = {}; let walk = false, flat = 0, seenDown = false;
  let t = 0;
  while (w.rx && t < 20) {
    walk = L.updateReaction(w, 0.02); t += 0.02; if (!w.rx) break;
    L.reactionPose(w, p); if (p.tilt > Math.PI / 2 - 1e-6) flat++; seenDown = seenDown || p.down;
    assert.equal(walk, false);                                         // il ne marche pas pendant la chute
    assert.ok(p.tilt >= -1e-9 && p.tilt <= Math.PI / 2 + 1e-9);
  }
  assert.ok(seenDown && flat > 100);                                     // au moins 2 s étendu
  assert.ok(t > L.FALL_T + L.LIE_T[0] + L.RISE_T - 0.05 && t < L.FALL_T + L.LIE_T[1] + L.RISE_T + 0.1);
  assert.equal(w.rx, null);
});
test('chute : la bascule est continue (pas de saut d\'une image à l\'autre)', () => {
  const w = { px: 0, pz: 1, rx: null }; L.startFall(w, car, () => 0.5);
  const p = {}; let prev = 0;
  while (w.rx) { L.updateReaction(w, 1 / 60); if (!w.rx) break; L.reactionPose(w, p); assert.ok(Math.abs(p.tilt - prev) < 0.15); prev = p.tilt; }
});
test('chute : l\'axe de bascule envoie la tête vers le sens de la voiture', () => {
  const w = { px: 0, pz: 1, rx: null }; L.startFall(w, car, () => 0.5);
  w.rx.t = L.FALL_T + 0.1; const p = {}; L.reactionPose(w, p);
  // bascule de +90° de la verticale autour de (ax,0,az) = (dz,0,−dx) : la tête part vers (dx,0,dz), le sens de la voiture
  assert.ok(Math.abs(p.ax - w.rx.dz) < 1e-9 && Math.abs(p.az + w.rx.dx) < 1e-9);
});
test('demi-tour : même point, direction inverse, même côté de la piste', () => {
  const n = [[0, 0], [10, 0]], w = { a: 0, b: 1, s: 3, len: 10, side: 1 };
  const before = L.walkerPose(w, n, {}); const bx = before.x, bz = before.z;
  L.turnBack(w);
  assert.equal(w.a, 1); assert.equal(w.b, 0);
  const after = L.walkerPose(w, n, {}); assert.ok(Math.abs(after.x - bx) < 1e-9 && Math.abs(after.z - bz) < 1e-9);
});
