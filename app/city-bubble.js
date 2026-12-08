/* ==========================================================
   BULLE DE CHARGEMENT AUTOUR DU JOUEUR (rayon 400 m)
   ----------------------------------------------------------
   La ville v2 (djenne-ville-leger.glb) arrive en gros blocs de 900 m : une bulle de 400 m n'en masquerait presque rien.
   Au chargement, chaque maison (`Bat_*`) est donc découpée en cases de CELL m (par triangle, selon son centre) :
   même matériau, mêmes attributs, même nom + suffixe `_cX_Y` (les modules qui repèrent les maisons par leur nom, façades, style terre, colliders…, continuent de les trouver).
   Ensuite, toutes les 250 ms, seules les cases dont l'emprise est à moins de RADIUS m de la caméra restent affichées ; les autres sont masquées
   (`visible = false` : plus de dessin, plus d'ombre). Marge de HYST m avant de masquer une case déjà affichée : pas de clignotement au bord du cercle.
   Les collisions n'en dépendent pas (les raycasts ignorent `visible`). Sol, fleuve et mosquée restent toujours affichés.
   La bulle n'agit que dans le sanctuaire (partie en cours) ; au menu et hors partie, la ville est entière.
   Réglages : window.CityBubble.setRadius(m) ; désactivation : ?bubble=0 dans l'adresse.
   ========================================================== */
import * as THREE from 'three';

export const RADIUS = 400;      // m — rayon de la bulle autour du joueur
const CELL = 100;               // m — taille d'une case de ville
const HYST = 50;                // m — marge avant de masquer une case déjà affichée
const PERIOD = 250;             // ms — fréquence de mise à jour

let cells = [];                 // { mesh, box: Box3 monde }
let radius = RADIUS;
let enabled = true;
let timer = 0;
const stats = { cells: 0, shown: 0, tris: 0, shownTris: 0 };

/** Découpe les maisons (`Bat_*`) de `city` en cases de CELL m. À appeler après le chargement de la ville, avant son ajout à la scène. */
export function splitCityCells(city) {
  city.updateMatrixWorld(true);
  const list = [];
  city.traverse((o) => { if (o.isMesh && /^Bat_/i.test(o.name || '') && o.geometry && o.geometry.attributes.position) list.push(o); });
  const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let made = 0;
  for (const mesh of list) {
    const g = mesh.geometry, pos = g.attributes.position, index = g.index;
    const triCount = (index ? index.count : pos.count) / 3;
    const buckets = new Map();
    const at = (t, k) => (index ? index.getX(t * 3 + k) : t * 3 + k);
    for (let t = 0; t < triCount; t++) {
      a.fromBufferAttribute(pos, at(t, 0)); b.fromBufferAttribute(pos, at(t, 1)); c.fromBufferAttribute(pos, at(t, 2));
      v.copy(a).add(b).add(c).multiplyScalar(1 / 3).applyMatrix4(mesh.matrixWorld);
      const key = Math.floor(v.x / CELL) + '_' + Math.floor(v.z / CELL);
      let arr = buckets.get(key); if (!arr) { arr = []; buckets.set(key, arr); }
      arr.push(t);
    }
    if (buckets.size <= 1) continue;                                             // une seule case : rien à découper
    const parent = mesh.parent;
    for (const [key, tris] of buckets) {
      // sommets de la case : on ne recopie que ceux qui servent, indices remappés
      const remap = new Map(), idx = [];
      for (const t of tris) for (let k = 0; k < 3; k++) {
        const old = at(t, k); let n = remap.get(old);
        if (n === undefined) { n = remap.size; remap.set(old, n); }
        idx.push(n);
      }
      const ng = new THREE.BufferGeometry();
      for (const name of Object.keys(g.attributes)) {
        const src = g.attributes[name], size = src.itemSize, arr = new src.array.constructor(remap.size * size);
        for (const [old, n] of remap) for (let k = 0; k < size; k++) arr[n * size + k] = src.array[old * size + k];
        ng.setAttribute(name, new THREE.BufferAttribute(arr, size, src.normalized));
      }
      ng.setIndex(new THREE.BufferAttribute(remap.size > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
      ng.computeBoundingSphere(); ng.computeBoundingBox();
      const m = new THREE.Mesh(ng, mesh.material);
      m.name = `${mesh.name}_c${key}`;
      m.position.copy(mesh.position); m.quaternion.copy(mesh.quaternion); m.scale.copy(mesh.scale);
      m.castShadow = mesh.castShadow; m.receiveShadow = mesh.receiveShadow; m.renderOrder = mesh.renderOrder;
      m.userData = { ...mesh.userData };
      parent.add(m); made++;
    }
    parent.remove(mesh); g.dispose();
  }
  city.updateMatrixWorld(true);
  return made;
}

/** Enregistre les cases de ville (maisons découpées) de la scène. */
function collect(scene) {
  cells = [];
  scene.traverse((o) => {
    if (!o.isMesh || !/^Bat_.*_c-?\d+_-?\d+$/i.test(o.name || '') || !o.geometry) return;
    o.updateWorldMatrix(true, false);
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const tris = (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
    cells.push({ mesh: o, box: o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld), tris });
  });
  stats.cells = cells.length; stats.tris = cells.reduce((s, c) => s + c.tris, 0);
}

function distXZ(box, p) {
  const dx = Math.max(box.min.x - p.x, 0, p.x - box.max.x), dz = Math.max(box.min.z - p.z, 0, p.z - box.max.z);
  return Math.hypot(dx, dz);
}

function update(camera) {
  const sm = window.SanctuaryMode;
  const on = enabled && sm && sm.isActive && sm.isActive();
  let shown = 0, shownTris = 0;
  for (const c of cells) {
    let vis = true;
    if (on) { const d = distXZ(c.box, camera.position); vis = c.mesh.visible ? d <= radius + HYST : d <= radius; }
    if (c.mesh.visible !== vis) c.mesh.visible = vis;
    if (vis) { shown++; shownTris += c.tris; }
  }
  stats.shown = shown; stats.shownTris = shownTris;
}

/** Démarre la bulle (une fois la ville ajoutée à la scène). */
export function startBubble(scene, camera) {
  if (new URLSearchParams(location.search).get('bubble') === '0') enabled = false;
  collect(scene);
  clearInterval(timer);
  timer = setInterval(() => update(camera), PERIOD);
  update(camera);
}

window.CityBubble = {
  setRadius: (m) => { if (m > 50) radius = m; update(window.MosqueScene && window.MosqueScene.camera ? window.MosqueScene.camera : { position: new THREE.Vector3() }); },
  enable: (on) => { enabled = !!on; },
  enabled: () => enabled,
  radius: () => radius,
  stats: () => ({ ...stats, radius, enabled }),
};
