/** Le cercle jaune du labo de Tapama : app/labo-position.js doit rester identique au centre du cylindre exporté de Blender (assets/models/maison-tapama.json). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LABO, LABO_BASE, LABO_MOVE, LABO_HAUTEUR, moveLabo } from '../app/labo-position.js';

const info = JSON.parse(fs.readFileSync(new URL('../assets/models/maison-tapama.json', import.meta.url), 'utf8'));

test('LABO_BASE = cercle du modèle de la maison de Tapama ; LABO = ce cercle après le déplacement décidé dans Blender', () => {
  assert.deepEqual([LABO_BASE.x, LABO_BASE.y, LABO_BASE.z], info.cercle);
  assert.deepEqual([LABO.x, LABO.y, LABO.z], moveLabo(info.cercle));
  assert.equal(LABO.r, 1.8);
  assert.ok(LABO_HAUTEUR > 2 && LABO_HAUTEUR < 4);
});
test('le cercle est dans la maison (à moins de 25 m de son centre, la maison est grande) et les ampoules sont exportées', () => {
  const [mx, , mz] = moveLabo(info.maison);                                                 // la maison suit le même déplacement que le cercle
  assert.ok(Math.hypot(LABO.x - mx, LABO.z - mz) < 25);
  assert.ok(info.lampes.length >= 20);
  for (const p of info.lampes) { const q = moveLabo(p); assert.ok(p.length === 3 && Math.hypot(q[0] - mx, q[2] - mz) < 60); }
});
test('le déplacement du labo est un mouvement rigide (distances conservées)', () => {
  const a = moveLabo([0, 0, 0]), b = moveLabo([30, 5, -40]);
  assert.ok(Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) - Math.hypot(30, 5, 40)) < 1e-9);
  assert.ok(Math.abs(LABO_MOVE.yaw) < Math.PI);
});
test('les deux modèles existent et sont en Draco', () => {
  for (const f of ['maison-tapama.glb', 'barrage-djenne.glb']) {
    const b = fs.readFileSync(new URL('../assets/models/' + f, import.meta.url));
    assert.equal(b.toString('utf8', 0, 4), 'glTF'); assert.ok(b.includes('KHR_draco_mesh_compression'));
  }
});
