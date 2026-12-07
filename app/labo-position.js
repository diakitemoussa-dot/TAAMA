/* ==========================================================
   LABORATOIRE DE TAPAMA — emplacement unique (repère du jeu : x = nord, y = hauteur, z = est ; le cercle est déplacé par LABO_MOVE)
   ----------------------------------------------------------
   La nouvelle maison de Tapama (assets/models/maison-tapama.glb, blender/djenne-placement-maison.blend) remplace l'ancien labo.
   Le cercle jaune est au centre du cylindre posé dans Blender : rez-de-chaussée, près de l'escalier intérieur.
   Source : assets/models/maison-tapama.json (clé « cercle »). Ce fichier ne fait que dupliquer ces trois nombres pour les modules qui en ont besoin
   avant le chargement du modèle (carte, itinéraire, déclencheur du labo, repère 3D). Rayon = PORTAL_RADIUS de sanctuary-mode.js.
   ========================================================== */
/** Position d'ORIGINE du cercle dans le fichier du modèle (maison-tapama.glb / maison-tapama.json : le modèle est « cuit » à cet endroit). */
export const LABO_BASE = { x: 118.451, y: 7.559, z: -857.185, r: 1.8 };   // placé dans Blender (Cercle_Labo_Tapama)
/** Déplacement du labo (maison, jardin, lampes, cercle) : décidé dans Blender (blender/djenne-placement-maison.blend), lu sur Maison_Bambou.
 *  Mouvement rigide du modèle d'origine : rotation de `yaw` autour de la verticale passant par l'origine du jeu, puis translation (x, y, z). */
export const LABO_MOVE = { yaw: 0.197568, x: 226.8339, y: 4.6, z: 896.7123 };
/** Applique le déplacement à un point [x, y, z] du modèle d'origine → nouveau point du jeu. */
export function moveLabo(p) {
  const c = Math.cos(LABO_MOVE.yaw), s = Math.sin(LABO_MOVE.yaw);
  return [p[0] * c + p[2] * s + LABO_MOVE.x, p[1] + LABO_MOVE.y, -p[0] * s + p[2] * c + LABO_MOVE.z];
}
const _c = moveLabo([LABO_BASE.x, LABO_BASE.y, LABO_BASE.z]);
export const LABO = { x: _c[0], y: _c[1], z: _c[2], r: LABO_BASE.r };   // cercle jaune, à son nouvel emplacement
/** Hauteur d'étage : on n'entre dans le cercle que si le joueur est au rez-de-chaussée (pas à l'étage juste au-dessus). */
export const LABO_HAUTEUR = 2.6;
