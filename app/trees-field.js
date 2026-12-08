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
import { TreeField } from './trees.js?v=2';
import { inLibraryZone } from './maison-terre-zone.js?v=1';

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
    const g = o.geometry, ia = g.index.array, pos = g.attributes.position, col = g.attributes.color;
    const nT = ia.length / 3, m = o.matrixWorld;
    const world = (vi, out) => out.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi)).applyMatrix4(m);
    if (!col || nT % (TRUNK_TRIS + CROWN_TRIS) !== 0) return;                       // un arbre = 18 triangles alignés
    meshes.push(o);                                                               // seuls les maillages relus sont masqués
    const triCol = (t) => col.getX(ia[t * 3]);
    // couleur du tronc : celle des suites de 6 triangles, la plus fréquente du maillage (0,20 ville ; 0,49 arbres de la mosquée)
    const counts = new Map();
    for (let t = 0; t < nT; t += TRUNK_TRIS + CROWN_TRIS) {
      for (let k = 0; k + TRUNK_TRIS <= TRUNK_TRIS + CROWN_TRIS; k++) {
        const c = triCol(t + k); let ok = true;
        for (let j = 1; j < TRUNK_TRIS; j++) if (Math.abs(triCol(t + k + j) - c) > EPS) { ok = false; break; }
        if (ok && (k + TRUNK_TRIS >= TRUNK_TRIS + CROWN_TRIS || Math.abs(triCol(t + k + TRUNK_TRIS) - c) > EPS) && (k === 0 || Math.abs(triCol(t + k - 1) - c) > EPS)) { const key = Math.round(c / EPS); counts.set(key, (counts.get(key) || 0) + 1); }
      }
    }
    let best = 0, bestN = 0; for (const [k, n] of counts) if (n > bestN) { best = k; bestN = n; }
    const tc = best * EPS;
    for (let u = 0; u < nT; u += TRUNK_TRIS + CROWN_TRIS) {
      let t0 = -1;
      for (let k = 0; k + TRUNK_TRIS <= TRUNK_TRIS + CROWN_TRIS && t0 < 0; k++) {
        let ok = true; for (let j = 0; j < TRUNK_TRIS; j++) if (Math.abs(triCol(u + k + j) - tc) > EPS * 1.5) { ok = false; break; }
        if (ok) t0 = u + k;
      }
      if (t0 < 0) continue;
      let sx = 0, sz = 0, n = 0, yMin = 1e9, yMax = -1e9;
      for (let i = t0 * 3; i < (t0 + TRUNK_TRIS) * 3; i++) { world(ia[i], a); sx += a.x; sz += a.z; n++; if (a.y < yMin) yMin = a.y; if (a.y > yMax) yMax = a.y; }
      const x = sx / n, z = sz / n;
      let cTop = -1e9, rad = 0;
      for (let t = u; t < u + TRUNK_TRIS + CROWN_TRIS; t++) {
        if (t >= t0 && t < t0 + TRUNK_TRIS) continue;
        for (let i = t * 3; i < t * 3 + 3; i++) { world(ia[i], a); if (a.y > cTop) cTop = a.y; const d = Math.hypot(a.x - x, a.z - z); if (d > rad) rad = d; }
      }
      const hTrunk = Math.max(1.5, yMax - yMin), hCrown = Math.max(2.5, cTop - yMax);
      rows.push(x, yMin, z, hTrunk, hCrown, Math.min(6, Math.max(1.8, rad)));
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
    if (/[?&]notrees=1/.test(location.search)) { M.scene.traverse((o) => { if (o.isMesh && /^Arbres_/i.test(o.name || '')) o.visible = false; }); return; }   // ?notrees=1 : aucun arbre (mesure de performance)
    try {
      const t0 = performance.now();
      const { data, n, meshes } = extractTrees(M.scene);
      if (!n) { console.warn('[Arbres] aucun arbre lu dans le modèle : anciens arbres conservés'); return; }
      let level = 'mid'; try { level = (window.Quality && window.Quality.level) || 'mid'; } catch (_) {}
      // pas d'arbre sur les pistes : on attend le tracé des routes (app/road-trace.js), 10 s au plus, puis on filtre
      const RT = window.RoadTrace;
      const wait = RT && RT.whenReady ? Promise.race([RT.whenReady, new Promise((r) => setTimeout(() => r(false), 10000))]) : Promise.resolve(false);
      wait.then((roads) => {
        let rows = data, count = n;
        if (roads && RT.onRoad) {
          const keep = [];
          for (let i = 0; i < n; i++) if (!RT.onRoad(data[i * 6], data[i * 6 + 2], 1.2 + data[i * 6 + 5] * 0.5)) keep.push(...data.subarray(i * 6, i * 6 + 6));
          rows = Float32Array.from(keep); count = keep.length / 6;
        }
        {                                                                      // pas d'arbre sur la plateforme de la bibliothèque (enterré ou flottant)
          const keep = [];
          for (let i = 0; i < count; i++) if (!inLibraryZone(rows[i * 6], rows[i * 6 + 2], 2)) keep.push(...rows.subarray(i * 6, i * 6 + 6));
          if (keep.length / 6 < count) { rows = Float32Array.from(keep); count = keep.length / 6; }
        }
        field = new TreeField(M.scene, { shadows: level !== 'low' });
        field.setTrees(rows, count);
        for (const o of meshes) { o.visible = false; o.castShadow = false; }
        window.TreeFieldInfo = { n: count, retiresDesRoutes: n - count, ms: Math.round(performance.now() - t0), shadows: level !== 'low' };
        console.log(`[Arbres] ${count} arbres (TreeField), ${n - count} retirés des routes — ${Math.round(performance.now() - t0)} ms`);
      });
    } catch (e) { console.warn('[Arbres] échec, anciens arbres conservés :', e); done = true; }
    return;
  }
  if (field && M.camera) {
    const p = M.camera.position, sm = window.SanctuaryMode;
    field.maxR = (sm && sm.isActive && sm.isActive() && window.CityBubble && window.CityBubble.enabled()) ? window.CityBubble.radius() : Infinity;   // en partie : seuls les arbres du rayon de la bulle (400 m) existent ; au menu : tous
    field.update(p.x, p.z);
  }
});

window.TreeFieldApi = { get field() { return field; }, extractTrees };
