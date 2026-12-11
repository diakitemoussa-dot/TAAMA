/* ==========================================================
   NOUVELLE MAISON DE TAPAMA (laboratoire) + BARRAGE DU SEUIL DE DJENNÉ
   ----------------------------------------------------------
   • assets/models/maison-tapama.glb (blender/djenne-placement-maison.blend) : maison de terre et de bambou, intérieurs aménagés sur 3 niveaux,
     jardin, bassins. Déjà dans le repère du jeu (aucune transformation) : posée là où l'a placée l'utilisateur dans Blender.
     Le cercle jaune du labo est dans la maison (app/labo-position.js).
   • assets/models/barrage-djenne.glb (blender/gen_barrage.py) : chaussée surélevée sur piles qui traverse le Bani : le pick-up passe sans toucher l'eau.
   • COLLISIONS : CHAQUE maillage des deux modèles est ajouté aux colliders (joueur, voiture), y compris les meubles, rambardes et poteaux.
   • EAU DES BASSINS : même matière que le fleuve (vaguelettes animées, couleur du Bani, reflet du ciel) via River.makePondMaterial().
   • AMPOULES : matériau « Lampe » + halos + quelques vraies lumières qui s'allument à la tombée de la nuit (hauteur du soleil, comme city-lights.js).
   API : window.LaboBarrage { loaded, house, dam, nightLevel, lamps }.
   ========================================================== */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { detectQuality } from './device-quality.js?v=10';
import { LABO_MOVE, moveLabo } from './labo-position.js?v=3';
import { sharedDraco } from './draco-shared.js?v=1';

const M = window.MosqueScene;
const BASE = 'assets/models/';
const DRACO = 'assets/vendor/three/examples/jsm/libs/draco/';
const URL_HOUSE = BASE + 'maison-tapama.glb?v=8', URL_DAM = BASE + 'barrage-djenne.glb?v=3', URL_INFO = BASE + 'maison-tapama.json?v=5';
const POOL = { low: 0, mid: 2, high: 3 };                           // vraies lumières selon la qualité
const state = { house: null, dam: null, lamps: [], level: -1, ready: 0 };

/* ---------- 0 = plein jour … 1 = nuit noire (même règle que les lampadaires de la ville) ---------- */
function nightLevel() {
  let e = window.DayCycle && typeof window.DayCycle.sunElevation === 'number' ? window.DayCycle.sunElevation : null;
  if (e === null) { const h = window.DayCycle ? window.DayCycle.now() : 12; return (h >= 18.4 || h < 5.6) ? 1 : 0; }
  const t = Math.min(1, Math.max(0, (5 - e) / 9));
  return t * t * (3 - 2 * t);
}

/* ---------- collisions : tous les maillages, quelques-uns par image (le calcul des arbres BVH ne fige pas le jeu) ---------- */
function registerColliders(meshes, label) {
  let tries = 0, i = 0;
  const go = () => {
    const sm = window.SanctuaryMode && window.SanctuaryMode.vehicle;
    if (!sm || !sm.colliders() || !sm.colliders()._done) { if (tries++ < 400) setTimeout(go, 500); return; }
    const chunk = () => {
      for (let k = 0; k < 3 && i < meshes.length; k++, i++) {
        const o = meshes[i]; o.userData.solidHouse = true;
        if (o.geometry && !o.geometry.boundsTree && o.geometry.computeBoundsTree) o.geometry.computeBoundsTree();
        sm.addCollider(o);
      }
      if (i < meshes.length) setTimeout(chunk, 16); else console.log('[' + label + ']', meshes.length, 'maillages solides ajoutés aux collisions');
    };
    chunk();
  };
  go();
}

/* ---------- halo des ampoules ---------- */
function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,236,190,1)'); grad.addColorStop(0.18, 'rgba(255,200,120,0.55)'); grad.addColorStop(0.5, 'rgba(255,160,70,0.14)'); grad.addColorStop(1, 'rgba(255,140,50,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; return tex;
}

/* ---------- pose de la maison sur le sol ----------
   Le modèle (maison + jardin de 116 × 126 m) a été cuit sur l'ancien terrain, puis déplacé d'un seul bloc : sur le nouveau terrain il flottait par endroits
   (jusqu'à 3 m) et s'enfonçait ailleurs. On le pose proprement :
   1. sous la maison (emprise de la dalle + 22 m) il reste rigide, juste remonté / descendu pour que le sol de la maison touche le point le plus haut du terrain ;
   2. plus loin, chaque sommet (herbe, feuillage, bambous, allées, bassins…) est déplacé verticalement pour suivre le terrain réel, avec un fondu doux
      sur 22 m : le jardin épouse le sol au lieu de flotter.
   Retourne lift(x, z) : décalage vertical appliqué en un point du monde (pour les ampoules). */
function seatHouse(root) {
  const none = { dy: 0, lift: () => 0 };
  try {
    const sols = []; M.scene.traverse((o) => { if (o.isMesh && /^Sol_/.test(o.name)) sols.push(o); });
    const garden = []; root.traverse((o) => { if (o.isMesh && /Herbe_Jardin/i.test(o.name)) garden.push(o); });
    let dalle = null; root.traverse((o) => { if (!dalle && o.isMesh && /Dalle/i.test(o.name)) dalle = o; });
    if (!sols.length || !garden.length || !dalle) return none;
    root.updateMatrixWorld(true);
    const bb = new THREE.Box3(); garden.forEach((g) => bb.expandByObject(g));
    const dbox = new THREE.Box3().setFromObject(dalle), cx = (dbox.min.x + dbox.max.x) / 2, cz = (dbox.min.z + dbox.max.z) / 2;
    const CELL = 3, nx = Math.ceil((bb.max.x - bb.min.x) / CELL) + 1, nz = Math.ceil((bb.max.z - bb.min.z) / CELL) + 1;
    const rc = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o3 = new THREE.Vector3();
    const top = bb.max.y + 30;
    const diff = new Float32Array(nx * nz).fill(NaN);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = bb.min.x + i * CELL, z = bb.min.z + j * CELL;
      rc.set(o3.set(x, top, z), down); rc.far = top - bb.min.y + 40;
      const hg = rc.intersectObjects(garden, false); if (!hg.length) continue;
      const hs = rc.intersectObjects(sols, false); if (!hs.length) continue;
      diff[j * nx + i] = hs[0].point.y - hg[0].point.y;                               // > 0 : le sol est au-dessus du jardin (enterré) ; < 0 : le jardin flotte
    }
    for (let pass = 0; pass < 8; pass++) {                                               // cellules sans mesure (bassins, trous) : valeur des voisines
      const nxt = diff.slice();
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        if (!Number.isNaN(diff[j * nx + i])) continue;
        let s = 0, n = 0; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue; const v = diff[jj * nx + ii]; if (!Number.isNaN(v)) { s += v; n++; } }
        if (n) nxt[j * nx + i] = s / n;
      }
      diff.set(nxt);
    }
    for (let k = 0; k < diff.length; k++) if (Number.isNaN(diff[k])) diff[k] = 0;
    const CORE = 22, FADE = 22, sm = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
    let dy = -Infinity;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { if (Math.hypot(bb.min.x + i * CELL - cx, bb.min.z + j * CELL - cz) <= CORE) dy = Math.max(dy, diff[j * nx + i]); }
    if (!Number.isFinite(dy)) dy = 0;
    const field = (x, z) => {                                                            // déplacement vertical (hors décalage rigide) au point monde (x, z)
      const gx = (x - bb.min.x) / CELL, gz = (z - bb.min.z) / CELL;
      if (gx < 0 || gz < 0 || gx > nx - 1 || gz > nz - 1) return 0;
      const i = Math.min(nx - 2, Math.floor(gx)), j = Math.min(nz - 2, Math.floor(gz)), fx = gx - i, fz = gz - j;
      const d = diff[j * nx + i] * (1 - fx) * (1 - fz) + diff[j * nx + i + 1] * fx * (1 - fz) + diff[(j + 1) * nx + i] * (1 - fx) * fz + diff[(j + 1) * nx + i + 1] * fx * fz;
      const edge = Math.min(gx, gz, nx - 1 - gx, nz - 1 - gz) * CELL;                    // au bord du jardin : on revient à 0 (raccord avec le terrain)
      return sm((Math.hypot(x - cx, z - cz) - CORE) / FADE) * (d - dy + 0.03) * sm(edge / 6);
    };
    root.position.y += dy; root.updateMatrixWorld(true);
    const seen = new Set(), v = new THREE.Vector3(); let moved = 0;
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry || seen.has(o.geometry)) return; seen.add(o.geometry);
      const pa = o.geometry.attributes.position; if (!pa) return;
      const mw = o.matrixWorld; let any = false;
      for (let k = 0; k < pa.count; k++) {
        v.fromBufferAttribute(pa, k).applyMatrix4(mw);
        const d = field(v.x, v.z); if (Math.abs(d) < 1e-3) continue;
        pa.setY(k, pa.getY(k) + d); any = true;                                          // la racine n'a qu'une rotation autour de Y : le haut reste le haut en local
      }
      if (any) { pa.needsUpdate = true; o.geometry.computeBoundingBox(); o.geometry.computeBoundingSphere(); if (o.geometry.boundsTree && o.geometry.disposeBoundsTree) o.geometry.disposeBoundsTree(); moved++; }
    });
    console.log('[MAISON-TAPAMA] posée sur le sol : maison ' + (dy >= 0 ? '+' : '') + dy.toFixed(2) + ' m · ' + moved + ' maillages épousent le terrain');
    return { dy, lift: (x, z) => dy + field(x, z) };
  } catch (e) { console.warn('[MAISON-TAPAMA] pose au sol ignorée :', e); return none; }
}

/* ---------- la maison ---------- */
function setupHouse(gltf, info) {
  const root = gltf.scene; root.name = 'MaisonTapama';
  root.rotation.y = LABO_MOVE.yaw; root.position.set(LABO_MOVE.x, LABO_MOVE.y, LABO_MOVE.z);      // nouvel emplacement du labo (décidé dans Blender, voir labo-position.js) : le modèle est cuit à l'ancien endroit
  const seat = seatHouse(root);                                                                // pose au sol (avant les collisions : leurs arbres BVH sont calculés sur la forme finale)
  { // le mesh « Bat_Herbe_Jardin » (herbe du jardin) est retiré du jeu — après la pose au sol, qui s'appuie encore sur lui ; hors de `meshes` : ni ombre, ni collision
    const grass = []; root.traverse((o) => { if (o.isMesh && /Herbe_Jardin/i.test(o.name)) grass.push(o); });
    for (const g of grass) { if (g.parent) g.parent.remove(g); if (g.geometry) g.geometry.dispose(); }
  }
  const meshes = [], lampMats = new Set();
  root.traverse((o) => {
    if (!o.isMesh) return;
    meshes.push(o); o.userData.labo = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const water = /Eau/i.test(o.name);
    if (water && window.River && window.River.makePondMaterial) {                          // eau des bassins = eau du fleuve
      o.material = window.River.makePondMaterial(); o.renderOrder = 1; o.castShadow = false; o.receiveShadow = false; return;
    }
    for (const m of mats) {
      if (m.name === 'Lampe') { m.emissiveIntensity = 0; m.color = new THREE.Color(0x4a443a); lampMats.add(m); }      // ampoules éteintes le jour
      if (m.name === 'Verre') { m.depthWrite = false; m.roughness = 0.1; }
    }
    o.castShadow = !/Herbe|Verre|Panneau|Lampe|Allee|Rampe/i.test(o.name); o.receiveShadow = true;
  });
  M.scene.add(root); root.updateMatrixWorld(true);
  state.house = root; state.lampMats = [...lampMats];
  registerColliders(meshes, 'MAISON-TAPAMA');
  // ampoules : halos (un seul Points) + vraies lumières (pool)
  const lamps = (info.lampes || []).map((p) => { const w = new THREE.Vector3(...moveLabo(p)); w.y += seat.lift(w.x, w.z); return w; });     // les ampoules suivent la maison (et son nouveau niveau)
  state.lamps = lamps;
  const pos = new Float32Array(lamps.length * 3); lamps.forEach((p, i) => pos.set([p.x, p.y, p.z], i * 3));
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  state.glowMat = new THREE.PointsMaterial({ map: glowTexture(), size: 1.9, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff });
  state.glow = new THREE.Points(geo, state.glowMat); state.glow.frustumCulled = false; state.glow.raycast = () => {}; state.glow.visible = false; M.scene.add(state.glow);
  state.pool = [];
  const k = POOL[detectQuality()] ?? 3;
  for (let i = 0; i < k; i++) { const L = M.takeLight ? M.takeLight('point', 0xffb866, 0, 16, 2) : new THREE.PointLight(0xffb866, 0, 16, 2); L.castShadow = false; if (!L.parent) M.scene.add(L); state.pool.push(L); }
  console.log('[MAISON-TAPAMA] posée ·', meshes.length, 'maillages ·', lamps.length, 'ampoules');
}

/* ---------- le barrage ---------- */
function setupDam(gltf) {
  const root = gltf.scene; root.name = 'BarrageDjenne'; const meshes = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    meshes.push(o); o.userData.labo = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) if (m.name === 'Barrage_Bois' && !o.geometry.attributes.color) m.color = new THREE.Color(0x6d4a28);   // poteaux : pas de couleurs de sommets
    o.castShadow = true; o.receiveShadow = true;
  });
  M.scene.add(root); root.updateMatrixWorld(true);
  state.dam = root;
  registerColliders(meshes, 'BARRAGE');
  console.log('[BARRAGE] posé ·', meshes.length, 'maillages');
}

/* ---------- chargement (quand la ville v2 est prête) ---------- */
let acc = 0, requested = false;
const assignLights = () => {
  const cam = M.camera.position; if (!state.pool.length || !state.lamps.length) return;
  const d = state.lamps.map((p, i) => [p.distanceToSquared(cam), i]).sort((a, b) => a[0] - b[0]);
  state.pool.forEach((L, j) => { const p = state.lamps[d[j][1]]; L.position.set(p.x, p.y - 0.15, p.z); });
};
let poolT = 0;
M?.addFrameHook((dt) => {
  if (!requested) {
    acc += dt;
    if (acc < 0.5 || !M.loaded || !M.newCity) return;
    requested = true;
    const draco = sharedDraco();
    const loader = new GLTFLoader(); loader.setDRACOLoader(draco);
    Promise.all([fetch(URL_INFO).then((r) => r.json()).catch(() => ({ lampes: [] })), loader.loadAsync(URL_HOUSE).catch((e) => { console.warn('[MAISON-TAPAMA] modèle indisponible :', e); return null; }),
      loader.loadAsync(URL_DAM).catch((e) => { console.warn('[BARRAGE] modèle indisponible :', e); return null; })]).then(([info, house, dam]) => {
      if (house) setupHouse(house, info);
      if (dam) setupDam(dam);
      state.ready = (house ? 1 : 0) + (dam ? 2 : 0);
    });
    return;
  }
  if (!state.house || !state.glowMat) return;
  const f = nightLevel();
  if (Math.abs(f - state.level) > 0.004) {                      // les ampoules s'allument à la tombée de la nuit
    state.level = f;
    for (const m of state.lampMats) { m.emissiveIntensity = 3.2 * f; m.color.setRGB(0.29 + 0.71 * f, 0.27 + 0.4 * f, 0.23 + 0.15 * f); }
    state.glowMat.opacity = 0.9 * f; state.glow.visible = f > 0.01;
    for (const L of state.pool) L.intensity = 24 * f;
  }
  if (f > 0.01 && state.pool.length) { poolT += dt; if (poolT > 0.3) { poolT = 0; assignLights(); } }
});

window.LaboBarrage = {
  get loaded() { return state.ready === 3; }, get house() { return state.house; }, get dam() { return state.dam; },
  get nightLevel() { return state.level; }, get lamps() { return state.lamps.length; },
};
