/* ==========================================================
   MAISON DE TERRE — bibliothèque en terre inspirée de la mosquée de Djenné
   ----------------------------------------------------------
   Modèle : assets/models/maison-terre.glb (source : blender/maison-terre-bibliotheque.blend).
   Placée à la position choisie dans Blender (repère « Bibliotheque »), droite sur une plateforme de terre, à la place de la base NÉANTIS
   qui est masquée (voir neantis-base.js : la logique de la base reste en mémoire).
   API : window.MaisonTerre { loaded, root, position }.
   ========================================================== */
import * as THREE from 'three';
import { LIB } from './maison-terre-zone.js?v=1';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { sharedDraco } from './draco-shared.js?v=1';

const M = window.MosqueScene;
const URL = 'assets/models/maison-terre.glb?v=3';
const DRACO = 'assets/vendor/three/examples/jsm/libs/draco/';
const SPOT = { x: LIB.x, z: LIB.z };               // repère « Bibliotheque » placé dans Blender (voir maison-terre-zone.js)
const YAW = LIB.yaw;                              // rotation du repère (0,7° dans Blender, même sens autour de la verticale dans le jeu)
const FOOT = { w: LIB.w, d: LIB.d };            // emprise du sol de la maison (dalle, en m)
const WATER_Y = -12;                              // niveau du fleuve : la maison ne doit pas être posée dans l'eau

const state = { solid: 0, loaded: false, root: null, position: new THREE.Vector3(), requested: false };

/* Hauteur du sol sous l'emprise de la maison : on échantillonne une grille sur la dalle (orientée comme la maison)
   et on prend la médiane. Ainsi la maison ne s'enfonce pas dans la terre d'un côté ni ne flotte de l'autre. */
function footprintGround(cx, cz) {
  const meshes = [];
  M.scene.traverse((o) => { if (o.isMesh && o.visible && !/^Fleuve|Glow|Points|Halo|Maison|Livre|Arbre|Plante/i.test(o.name)) meshes.push(o); });
  const ray = new THREE.Raycaster();
  const cs = Math.cos(YAW), sn = Math.sin(YAW);
  const pts = [];                                   // [lx, lz, y] dans le repère de la maison
  for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
    const lx = (i / 6 - 0.5) * FOOT.w, lz = (j / 6 - 0.5) * FOOT.d;
    const x = cx + lx * cs + lz * sn, z = cz - lx * sn + lz * cs;
    ray.set(new THREE.Vector3(x, 400, z), new THREE.Vector3(0, -1, 0));
    const hit = ray.intersectObjects(meshes, false)[0];
    if (hit) pts.push([lx, lz, hit.point.y]);
  }
  if (!pts.length) return { y: 0, bx: 0, bz: 0, tilt: null, spread: 0, min: 0, max: 0 };
  // plan moyen y = a + bx·lx + bz·lz (moindres carrés) : la maison épouse la pente au lieu de s'enfoncer d'un côté
  let n = pts.length, sx = 0, sz = 0, sxx = 0, szz = 0, sxz = 0, sy = 0, sxy = 0, szy = 0;
  for (const [x, z, y] of pts) { sx += x; sz += z; sxx += x * x; szz += z * z; sxz += x * z; sy += y; sxy += x * y; szy += z * y; }
  const A = [[n, sx, sz], [sx, sxx, sxz], [sz, sxz, szz]], B = [sy, sxy, szy];
  const sol = solve3(A, B) || [sy / n, 0, 0];
  const [a0, bx, bz] = sol;
  const ys = pts.map((p) => p[2]).sort((u, v) => u - v);
  return { y: a0, bx, bz, tilt: Math.hypot(bx, bz) * 180 / Math.PI, spread: ys[ys.length - 1] - ys[0], min: ys[0], max: ys[ys.length - 1] };
}

function solve3(A, B) {                             // système 3×3 par élimination de Gauss
  const M3 = A.map((r, i) => [...r, B[i]]);
  for (let c = 0; c < 3; c++) {
    let piv = c; for (let r = c + 1; r < 3; r++) if (Math.abs(M3[r][c]) > Math.abs(M3[piv][c])) piv = r;
    [M3[c], M3[piv]] = [M3[piv], M3[c]];
    if (Math.abs(M3[c][c]) < 1e-9) return null;
    for (let r = 0; r < 3; r++) if (r !== c) { const f = M3[r][c] / M3[c][c]; for (let k = c; k < 4; k++) M3[r][k] -= f * M3[c][k]; }
  }
  return [0, 1, 2].map((i) => M3[i][3] / M3[i][i]);
}

/* Collisions : murs, intérieur (mezzanine, escalier), dalle, mobilier et étagères sont des obstacles pour le joueur à pied.
   Les torons, tapis, livres, plantes et arbres n'en sont pas. Le sanctuaire construit sa liste une seule fois : on ajoute ici
   les maillages de la maison dès que cette liste existe (SanctuaryMode.vehicle.addCollider, avec calcul du BVH). */
const SOLID = /^(Maison_Terre|Interieur_Terre|Escalier_Marches|Dalle|Mobilier|Etageres)/;
function registerColliders(root) {
  const todo = [];
  root.traverse((o) => { if (!o.isMesh) return; for (let p = o; p; p = p.parent) if (SOLID.test(p.name || '')) { o.userData.solidHouse = true; todo.push(o); return; } });
  let tries = 0;
  const go = () => {
    const sm = window.SanctuaryMode && window.SanctuaryMode.vehicle;
    if (!sm || !sm.colliders() || !sm.colliders()._done) { if (tries++ < 200) setTimeout(go, 500); return; }
    for (const o of todo) {
      if (o.geometry && !o.geometry.boundsTree && o.geometry.computeBoundsTree) o.geometry.computeBoundsTree();
      sm.addCollider(o);
    }
    state.solid = todo.length;
    console.log('[MAISON-TERRE]', todo.length, 'maillages solides ajoutés aux collisions');
  };
  go();
}

/* Plateforme de terre : la maison reste DROITE (jamais penchée). Son sol est posé au plus haut point du terrain sous elle ; la pente en dessous est
   comblée par une plateforme de banco, qui descend en talus doux (1 pour 3) jusqu'à rejoindre le sol naturel. Comme les vraies maisons de Djenné,
   posées sur un soubassement. Maillage construit une fois, ajouté aux collisions (le joueur monte le talus et entre de plain-pied). */
function buildPlatform(floorY, minY) {
  const cs = Math.cos(YAW), sn = Math.sin(YAW), FLAT = 1.2, SLOPE = 0.36, STEP = 2;
  const L = Math.min(LIB.talus, Math.max(5, (floorY - minY) / SLOPE + 4));                  // largeur du talus
  const hx = FOOT.w / 2 + FLAT + L, hz = FOOT.d / 2 + FLAT + L;
  const nx = Math.ceil((2 * hx) / STEP), nz = Math.ceil((2 * hz) / STEP), W = nx + 1;
  const pos = [], idx = [];
  // surface lisse : plat sous la maison, puis qui descend en talus (1 pour 3) dans toutes les directions. Elle continue SOUS le terrain : la plateforme
  // n'apparaît que là où elle dépasse le sol, et sa limite est la vraie ligne de rencontre (pas de bord net ni de rectangle).
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const lx = -hx + (i * 2 * hx) / nx, lz = -hz + (j * 2 * hz) / nz;
    const dx = Math.max(0, Math.abs(lx) - (FOOT.w / 2 + FLAT)), dz = Math.max(0, Math.abs(lz) - (FOOT.d / 2 + FLAT));
    pos.push(SPOT.x + lx * cs + lz * sn, floorY - 0.05 - Math.hypot(dx, dz) * SLOPE, SPOT.z - lx * sn + lz * cs);   // 5 cm sous le sol de la maison : pas de scintillement avec la dalle
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * W + i, b = a + 1, c = a + W, d = c + 1; idx.push(a, c, b, b, c, d); }   // sens anti-horaire vu d'en haut
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ color: 0xb59a74, roughness: 1, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat); mesh.name = 'Maison_Terre_Plateforme'; mesh.receiveShadow = true; mesh.castShadow = false;
  mesh.userData.maison = true; M.scene.add(mesh); mesh.updateMatrixWorld(true);
  return mesh;
}

function build(gltf) {
  const root = gltf.scene;
  const g = footprintGround(SPOT.x, SPOT.z);
  const floorY = g.max;                                                                      // sol de la maison = plus haut point du terrain sous l'emprise : jamais enterrée, jamais penchée
  root.position.set(SPOT.x, floorY, SPOT.z);
  root.rotation.set(0, YAW, 0);
  if (g.min < WATER_Y) console.warn("[MAISON-TERRE] une partie de l'emprise est sous l'eau");
  console.log('[MAISON-TERRE] sol', floorY.toFixed(2), 'm · dénivelé sous la maison', g.spread.toFixed(2), 'm (plateforme de', (floorY - g.min).toFixed(2), 'm au plus haut)');
  { // le mesh « Plantes » (jardin de la bibliothèque : palmiers, feuillages, pots) est retiré du jeu ; le reste de la maison ne change pas
    const garden = root.getObjectByName('Plantes');
    if (garden) { garden.traverse((o) => { if (o.isMesh) { o.geometry && o.geometry.dispose(); } }); garden.removeFromParent(); }
  }
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.userData.maison = true; } });
  M.scene.add(root);
  state.root = root; state.position.copy(root.position); state.loaded = true;
  root.updateMatrixWorld(true);
  registerColliders(root);
  try { const plat = buildPlatform(floorY, g.min); if (plat) { state.platform = plat; registerColliders(plat); } } catch (e) { console.warn('[MAISON-TERRE] plateforme :', e); }
  console.log('[MAISON-TERRE] placée', root.position.toArray().map((v) => Math.round(v)).join(', '));
}

/* Niveau de détail : l'intérieur (≈ 26 000 triangles allégés ; 220 000 avant : mezzanine, mobilier, étagères) n'est pas visible de loin à travers la porte et les claustras.
   On le masque au-delà de 170 m et on le réaffiche en dessous de 140 m (hystérésis : pas de clignotement) — de près, rien ne change. */
const LOD_HIDE = 170, LOD_SHOW = 140;
let lodN = 0, lodInt = null;
function lodTick() {
  if (!state.root || (++lodN % 20) !== 0) return;
  if (!lodInt) { lodInt = state.root.getObjectByName('Interieur_Terre') || false; }
  if (!lodInt) return;
  const d = Math.hypot(M.camera.position.x - state.position.x, M.camera.position.z - state.position.z);
  if (lodInt.visible && d > LOD_HIDE) lodInt.visible = false;
  else if (!lodInt.visible && d < LOD_SHOW) lodInt.visible = true;
}

let acc = 0;
M?.addFrameHook((dt) => {
  lodTick();
  if (state.requested) return;
  acc += dt;
  if (acc < 0.5 || !M.loaded || !M.newCity) return;
  state.requested = true;
  const draco = sharedDraco();
  const loader = new GLTFLoader(); loader.setDRACOLoader(draco);
  loader.load(URL, build, undefined, (e) => console.warn('[MAISON-TERRE] indisponible :', e));
});

window.MaisonTerre = { get loaded() { return state.loaded; }, get root() { return state.root; }, get position() { return state.position; }, get platform() { return state.platform || null; } };
