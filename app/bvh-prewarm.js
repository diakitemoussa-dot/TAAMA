/* ==========================================================
   PRÉ-CALCUL DES COLLISIONS (BVH) EN ARRIÈRE-PLAN
   ----------------------------------------------------------
   Les modes Sanctuaire et Drone ont besoin d'une structure de collision (BVH, three-mesh-bvh) par maillage de la ville. La calculer au clic sur
   « GAME » / « SANCTUAIRE » figeait le jeu plusieurs secondes (un maillage de maisons = ~100 ms de calcul d'un seul bloc).
   Ce module la calcule AVANT, pendant que le joueur est au menu ou dans la cinématique : un maillage à la fois, uniquement quand le navigateur est
   au repos (requestIdleCallback), du plus petit au plus gros pour ne jamais bloquer longtemps d'affilée. Au clic, tout est déjà prêt.
   Les modules sanctuary-mode.js et drone-game.js sautent les maillages qui ont déjà un `boundsTree`.
   ?nobvhprewarm=1 : désactivé. window.BvhPrewarm.stats : état.
   ========================================================== */
import * as THREE from 'three';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;

const M = window.MosqueScene;
const SKIP = /Cloud|Sky|Sphere|^Piste_|^FacadeDetails_|^FacadeGlow_|^FacadeCones_/i;     // ni collisions ni utilité : jamais de BVH
const S = { queue: [], done: 0, total: 0, ms: 0, worst: 0, running: false, finished: false };

/** Vrai si ce maillage a besoin d'un BVH (visible dans les collisions des modes de jeu). */
export function needsBvh(o) {
  if (!o || !o.isMesh || !o.geometry || o.geometry.boundsTree) return false;
  if (SKIP.test(o.name || '')) return false;
  if (Object.prototype.hasOwnProperty.call(o, 'raycast')) return false;                  // raycast neutralisé (décor) : pas de collision
  return true;
}

function collect() {
  const list = [];
  M.scene.traverse((o) => { if (needsBvh(o)) list.push(o); });
  const tris = (o) => (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
  list.sort((a, b) => tris(a) - tris(b));                                                  // les petits d'abord
  S.queue = list; S.total += list.length;
}

function idle(cb) {
  if (window.requestIdleCallback) window.requestIdleCallback(cb, { timeout: 1500 });
  else setTimeout(() => cb({ timeRemaining: () => 8, didTimeout: true }), 60);
}

function step(deadline) {
  const t0 = performance.now();
  // un maillage par passage, deux si le premier était petit et qu'il reste de la place
  while (S.queue.length && (deadline.didTimeout ? performance.now() - t0 < 1 : deadline.timeRemaining() > 6 || performance.now() - t0 < 1)) {
    const o = S.queue.shift();
    if (!needsBvh(o)) continue;
    const a = performance.now();
    try { o.geometry.computeBoundsTree(); } catch (e) { console.warn('[BVH]', o.name, e && e.message); }
    const d = performance.now() - a; S.ms += d; S.worst = Math.max(S.worst, d); S.done++;
    if (d > 12) break;                                                                      // un gros maillage : on rend la main
  }
  if (S.queue.length) idle(step);
  else { S.running = false; S.finished = true; idle(() => { try { window.SanctuaryMode && window.SanctuaryMode.preload && window.SanctuaryMode.preload(); } catch (_) { /* facultatif */ } }); console.log(`[BVH] pré-calcul terminé : ${S.done} maillages, ${Math.round(S.ms)} ms au total, pire bloc ${Math.round(S.worst)} ms`); }
}

function install() {
  window.BvhPrewarm = { get stats() { return { fait: S.done, total: S.total, reste: S.queue.length, ms: Math.round(S.ms), pireBlocMs: Math.round(S.worst), termine: S.finished }; }, needsBvh };
  if (!M || !M.addFrameHook || /[?&]nobvhprewarm=1/.test(location.search)) return;
  let tries = 0, armed = 0;
  M.addFrameHook((dt) => {
    if (S.running || S.finished) return;
    if (++tries % 30 !== 0 || !M.loaded || !M.newCity) return;
    armed += 1; if (armed < 4) return;                                                       // ~2 s après l'arrivée de la ville : laisse d'abord le rendu démarrer
    S.running = true; collect(); idle(step);
  });
}
install();
