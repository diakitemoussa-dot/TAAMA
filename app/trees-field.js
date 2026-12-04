/* ==========================================================
   ARBRES DE DJENNÉ — remplace les arbres du modèle de la ville par les arbres de app/trees.js
   ----------------------------------------------------------
   Les anciens arbres (Arbres_T_* proches, Arbres_F_* lointains de djenne-ville-leger.glb, plus les 16 Arbre_NN de la
   mosquée) n'ont aucun fichier de positions. Chaque arbre y est une suite de 6 triangles de tronc (même couleur de sommet
   que le 1er triangle du maillage) puis 12 triangles de feuillage,
   dans l'ordre du fichier : on relit donc ses emplacements, sa hauteur et son rayon directement dans la géométrie
   (≈ 5 100 arbres, ~0,1 s), une seule fois après le chargement de la ville.
   • Nouveaux arbres : TreeField (3 espèces, 3 niveaux de détail, vent, ombres, instanciés), mis à jour à chaque image
     avec la position de la caméra.
   • Anciens maillages : masqués (visible = false) mais gardés dans la scène : le drone les utilise toujours comme
     obstacles (le raycast ignore « visible »), donc les collisions restent aux mêmes endroits. Le joueur à pied ne
     heurtait pas les arbres avant et ne les heurte pas plus maintenant.
   • ?oldtrees=1 dans l'adresse : garde les anciens arbres (comparaison).
   Arbres procéduraux : mrdoob/slop-newyork (MIT), voir LICENCE_slop-newyork.txt.
   ========================================================== */
import * as THREE from 'three';
import { TreeField } from './trees.js?v=1';

const M = window.MosqueScene;
const TRUNK_TRIS = 6, CROWN_TRIS = 12;          // un arbre = 18 triangles consécutifs
const EPS = 0.015;                              // tolérance sur la couleur de sommet des troncs

/** Lit les arbres du modèle : renvoie { data: Float32Array [x,y,z,hTronc,hCouronne,rayon]×n, n, meshes } (repère monde). */
export function extractTrees(scene) {
  scene.updateMatrixWorld(true);
  const rows = [], meshes = [];
  const a = new THREE.Vector3();
  scene.traverse((o) => {
    if (!o.isMesh || !/^Arbres?_/i.test(o.name || '') || !o.geometry || !o.geometry.index) return;
    meshes.push(o);
    const g = o.geometry, ia = g.index.array, pos = g.attributes.position, col = g.attributes.color;
    const nT = ia.length / 3, m = o.matrixWorld;
    const world = (vi, out) => out.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi)).applyMatrix4(m);
    const tc = col ? col.getX(ia[0]) : 0;               // couleur du tronc : celle du 1er triangle (0,20 ville, 0,35 arbres de la mosquée)
    const isTrunk = (t) => col && Math.abs(col.getX(ia[t * 3]) - tc) < EPS;
    for (let t = 0; t + TRUNK_TRIS + CROWN_TRIS <= nT; ) {
      if (!isTrunk(t)) { t++; continue; }
      let k = 0; while (k < TRUNK_TRIS && isTrunk(t + k)) k++;
      if (k !== TRUNK_TRIS || isTrunk(t + TRUNK_TRIS)) { t += Math.max(1, k); continue; }   // pas un arbre de 6 + 12 : ignoré
      let sx = 0, sz = 0, n = 0, yMin = 1e9, yMax = -1e9;
      for (let i = t * 3; i < (t + TRUNK_TRIS) * 3; i++) { world(ia[i], a); sx += a.x; sz += a.z; n++; if (a.y < yMin) yMin = a.y; if (a.y > yMax) yMax = a.y; }
      const x = sx / n, z = sz / n;
      let cTop = -1e9, rad = 0;
      for (let i = (t + TRUNK_TRIS) * 3; i < (t + TRUNK_TRIS + CROWN_TRIS) * 3; i++) {
        world(ia[i], a); if (a.y > cTop) cTop = a.y; const d = Math.hypot(a.x - x, a.z - z); if (d > rad) rad = d;
      }
      const hTrunk = Math.max(1.5, yMax - yMin), hCrown = Math.max(2.5, cTop - yMax);
      rows.push(x, yMin, z, hTrunk, hCrown, Math.min(6, Math.max(1.8, rad)));
      t += TRUNK_TRIS + CROWN_TRIS;
    }
  });
  return { data: Float32Array.from(rows), n: rows.length / 6, meshes };
}

let field = null, done = false, tries = 0;
M?.addFrameHook(() => {
  if (!done) {
    if (++tries % 20 !== 0 || !M.loaded || !M.newCity) return;
    done = true;
    if (/[?&]oldtrees=1/.test(location.search)) return;
    try {
      const t0 = performance.now();
      const { data, n, meshes } = extractTrees(M.scene);
      if (!n) { console.warn('[Arbres] aucun arbre lu dans le modèle : anciens arbres conservés'); return; }
      let level = 'mid'; try { level = (window.Quality && window.Quality.level) || 'mid'; } catch (_) {}
      field = new TreeField(M.scene, { shadows: level !== 'low' });
      field.setTrees(data, n);
      for (const o of meshes) { o.visible = false; o.castShadow = false; }
      window.TreeFieldInfo = { n, ms: Math.round(performance.now() - t0), shadows: level !== 'low' };
      console.log(`[Arbres] ${n} arbres (TreeField) à la place des ${meshes.length} maillages du modèle — ${Math.round(performance.now() - t0)} ms`);
    } catch (e) { console.warn('[Arbres] échec, anciens arbres conservés :', e); done = true; }
    return;
  }
  if (field && M.camera) { const p = M.camera.position; field.update(p.x, p.z); }
});

window.TreeFieldApi = { get field() { return field; }, extractTrees };
