/**
 * Tests unitaires du repérage des détails de façades (fonctions pures).
 * Usage : node --test tests/facade-details.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { findRoofEdges, findOpenings, toronAlong } from '../app/facade-details-core.js';

/* Une maison : mur sud (z = 0, normale +z) de 6 m de long et 4 m de haut, avec une porte sombre 1 × 2 m au centre ; toit plat au-dessus
   (y = 4, normale +y) qui touche le mur par son arête haute. Deux triangles par quadrilatère. */
function quad(a, b, c, d, nrm, isDark) {      // a b c d : sommets dans l'ordre ; renvoie { tris, normals, dark }
  return { tris: [...a, ...b, ...c, ...a, ...c, ...d], normals: [...nrm, ...nrm], dark: [isDark ? 1 : 0, isDark ? 1 : 0] };
}
function build(parts) {
  const tris = [], normals = [], dark = [];
  for (const p of parts) { tris.push(...p.tris); normals.push(...p.normals); dark.push(...p.dark); }
  return { tris: new Float32Array(tris), normals: new Float32Array(normals), dark: new Uint8Array(dark) };
}
const house = () => build([
  quad([0, 0, 0], [6, 0, 0], [6, 4, 0], [0, 4, 0], [0, 0, 1], false),                  // mur
  quad([2.5, 0, 0], [3.5, 0, 0], [3.5, 2, 0], [2.5, 2, 0], [0, 0, 1], true),           // porte sombre
  quad([0, 4, 0], [6, 4, 0], [6, 4, -5], [0, 4, -5], [0, 1, 0], false),                // toit
]);

test('arête de toit : le haut du mur est repéré, avec la normale du mur', () => {
  const h = house(), edges = findRoofEdges(h.tris, h.normals, h.dark);
  assert.equal(edges.length, 1);
  const e = edges[0];
  assert.ok(Math.abs(e.y - 4) < 1e-6);
  assert.ok(Math.abs(Math.hypot(e.bx - e.ax, e.bz - e.az) - 6) < 1e-6);
  assert.equal(e.nz, 1);
});

test('arête de toit : un mur trop bas (ressaut de 0,5 m) est ignoré', () => {
  const low = build([
    quad([0, 3.5, 0], [6, 3.5, 0], [6, 4, 0], [0, 4, 0], [0, 0, 1], false),
    quad([0, 4, 0], [6, 4, 0], [6, 4, -5], [0, 4, -5], [0, 1, 0], false),
  ]);
  assert.equal(findRoofEdges(low.tris, low.normals, low.dark).length, 0);
});

test('arête de toit : mur non soudé au toit → son bord supérieur libre est repéré, pas l\'appui d\'une fenêtre', () => {
  const free = build([
    quad([0, 0, 0], [6, 0, 0], [6, 4, 0], [0, 4, 0], [0, 0, 1], false),
    quad([1, 2, 0], [2, 2, 0], [2, 3, 0], [1, 3, 0], [0, 0, 1], true),            // fenêtre : ses arêtes ne sont pas des bords de toit
  ]);
  const edges = findRoofEdges(free.tris, free.normals, free.dark);
  assert.equal(edges.length, 1);
  assert.ok(Math.abs(edges[0].y - 4) < 1e-6);
});

test('ouverture : la porte sombre est repérée (porte, pas fenêtre), centrée sur le mur', () => {
  const h = house(), o = findOpenings(h.tris, h.normals, h.dark);
  assert.equal(o.length, 1);
  assert.equal(o[0].door, true);
  assert.ok(Math.abs(o[0].w - 1) < 1e-6 && Math.abs(o[0].h - 2) < 1e-6);
  assert.ok(Math.abs(o[0].cx - 3) < 1e-6 && Math.abs(o[0].cy - 1) < 1e-6);
  assert.equal(o[0].nz, 1);
});

test('ouverture : une fenêtre basse (1 × 1 m) n\'est pas une porte ; deux fenêtres séparées = deux ouvertures', () => {
  const w = build([
    quad([0, 0, 0], [6, 0, 0], [6, 4, 0], [0, 4, 0], [0, 0, 1], false),
    quad([1, 2, 0], [2, 2, 0], [2, 3, 0], [1, 3, 0], [0, 0, 1], true),
    quad([4, 2, 0], [5, 2, 0], [5, 3, 0], [4, 3, 0], [0, 0, 1], true),
  ]);
  const o = findOpenings(w.tris, w.normals, w.dark);
  assert.equal(o.length, 2);
  assert.ok(o.every((x) => !x.door));
});

test('ouverture : une grande face sombre (8 m) n\'est pas une ouverture', () => {
  const big = build([quad([0, 0, 0], [8, 0, 0], [8, 3, 0], [0, 3, 0], [0, 0, 1], true)]);
  assert.equal(findOpenings(big.tris, big.normals, big.dark).length, 0);
});

test('toron : une poutre tous les ~0,95 m, sous le toit, longueurs variables mais stables', () => {
  const e = { ax: 0, az: 0, bx: 6, bz: 0, y: 4, nx: 0, nz: 1 };
  const a = toronAlong(e), b = toronAlong(e);
  assert.equal(a.length, 6);
  assert.ok(a.every((p) => Math.abs(p.y - 3.58) < 1e-9 && p.len >= 0.3 && p.len <= 0.5));
  assert.deepEqual(a, b);                                                   // déterministe
  assert.ok(new Set(a.map((p) => p.len.toFixed(3))).size > 1);              // pas toutes identiques
});
