/* Choix du personnage jouable : « femme » (personnage de Taama, Draco, export Blender : tools/build-player-femme.mjs) ou « homme » (Sahel).
   Même squelette (noms d'os `mixamorig…`) et mêmes noms de clips : seul le fichier GLB change. Choix mémorisé dans le navigateur (défaut : femme).
   Changer de personnage émet `hero:change` : le menu 3D et le jeu en cours rechargent le modèle (voir character-viewer.js, sanctuary-mode.js, vehicle.js). */
const KEY = 'taama.hero';
const FILES = { femme: 'assets/models/personnage-femme.glb?v=5', homme: 'assets/models/personnage-sahel.glb?v=2' };
const CAR_FILES = { femme: 'assets/models/personnage-voiture-anim-femme.glb?v=1', homme: 'assets/models/personnage-voiture-anim-sahel.glb?v=2' };
export function getHero() { try { return localStorage.getItem(KEY) === 'homme' ? 'homme' : 'femme'; } catch (_) { return 'femme'; } }
export function setHero(h) {
  const v = h === 'homme' ? 'homme' : 'femme';
  const changed = v !== getHero();
  try { localStorage.setItem(KEY, v); } catch (_) {}
  if (changed) window.dispatchEvent(new CustomEvent('hero:change', { detail: { hero: v } }));
  return v;
}
export const heroUrl = (h = getHero()) => FILES[h] || FILES.femme;
export const heroCarUrl = (h = getHero()) => CAR_FILES[h] || CAR_FILES.femme;
window.Hero = { get: getHero, set: setHero, url: heroUrl, carUrl: heroCarUrl };
