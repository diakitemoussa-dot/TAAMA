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
