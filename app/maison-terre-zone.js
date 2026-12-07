/* ==========================================================
   BIBLIOTHÈQUE (maison de terre) — emplacement et zone réservée
   ----------------------------------------------------------
   Source unique de la position de la bibliothèque (repère « Bibliotheque » placé dans Blender, blender/djenne-placement-maison.blend ;
   repère du jeu : x = x, z = -y). Utilisé par maison-terre.js (pose du bâtiment) et par les arbres / lampadaires, qui évitent la zone :
   la maison est posée sur une plateforme de terre au talus doux, un arbre planté dessus serait enterré ou flotterait.
   ========================================================== */
export const LIB = { x: 30.22, z: 799.005, yaw: 0.0122, w: 28.5, d: 20.5, talus: 20 };   // w x d : emprise de la dalle (m) ; talus : largeur maximale du talus autour (m)

/** Vrai si (x, z) est dans la zone de la bibliothèque : emprise + talus + `extra` m (le rectangle suit l'orientation de la maison). */
export function inLibraryZone(x, z, extra = 0) {
  const dx = x - LIB.x, dz = z - LIB.z, cs = Math.cos(LIB.yaw), sn = Math.sin(LIB.yaw);
  const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
  return Math.abs(lx) <= LIB.w / 2 + LIB.talus + extra && Math.abs(lz) <= LIB.d / 2 + LIB.talus + extra;
}
