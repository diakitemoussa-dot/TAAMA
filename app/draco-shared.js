/* ==========================================================
   DÉCODEUR DRACO PARTAGÉ — un seul DRACOLoader pour tout le jeu
   ----------------------------------------------------------
   Chaque DRACOLoader crée son propre pool de workers et télécharge à nouveau le décodeur (wasm + wrapper, 90 Ko).
   Le jeu en créait une dizaine : sur le réseau mobile, ces téléchargements se disputaient la file et le décodeur
   arrivait avec plusieurs secondes de retard. Tous les modules prennent maintenant celui-ci.
   ========================================================== */
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

export const DRACO_PATH = 'assets/vendor/three/examples/jsm/libs/draco/';
let shared = null;
export function sharedDraco() {
  if (!shared) { shared = new DRACOLoader(); shared.setDecoderPath(DRACO_PATH); }
  return shared;
}
