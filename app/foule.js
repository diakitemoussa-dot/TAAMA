/* ==========================================================
   FOULE DE DJENNÉ — habitants décoratifs qui marchent dans les rues (aucun modèle 3D : tout est modélisé par le code)
   ----------------------------------------------------------
   • Quatre silhouettes, chacune un maillage lisse (surfaces calculées, normales lissées) :
     0 homme en grand boubou et turban · 3 homme en boubou, kofia et barbe · 1 femme en pagne, haut et foulard · 2 femme à la bassine sur la tête.
     Anatomie réaliste : tête sculptée (arcades, nez, pommettes, lèvres, menton, orbites, yeux, sourcils, oreilles), cou, épaules, bras à coude,
     jambes à genou, mains à doigts, pieds (babouches pointues / sandales). Vêtements avec plis, broderie du plastron, galons, bandes de pagne,
     bijoux (collier, boucles, bracelets), cheveux courts ou foulard noué. Teints, tenues et tailles tirés au hasard (adultes et enfants).
   • Un seul dessin par silhouette (InstancedMesh) ; la marche (hanches, genoux, épaules, coudes, rebond) est animée dans le vertex shader.
   • Ils suivent le graphe routier (foule-logic.js), apparaissent hors du champ de vue entre 38 et 150 m de la caméra et disparaissent
     au-delà de 190 m. Nombre et finesse du modèle selon la qualité de l'appareil.
   • Règles : ils ne traversent pas les murs (maisons, bibliothèque, labo de Tapama, mosquée : un rayon devant eux, demi-tour si un mur barre la route) ;
     devant la voiture ils sautent ou s'écartent ; si elle les touche, ils tombent, restent au sol un moment puis se relèvent ;
     ils rentrent chez eux peu à peu à partir de 23 h et ressortent à partir de 5 h (foule-logic.js : crowdPresence).
   • ?nofoule=1 dans l'adresse : désactivée. window.Foule : état (count, active, meshes).
   ========================================================== */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as L from './foule-logic.js?v=5';

const M = window.MosqueScene;
const S = { ready: false, n: 0, meshes: [], walkers: [], nodes: null, adj: null, grid: null, sols: null, hy: new Map(), t: 0, level: 'mid', rays: 0, tris: 0 };
const DETAIL = { low: 0.55, mid: 0.8, high: 1 };                // finesse des surfaces par palier de qualité
const KINDS = [0, 3, 1, 2];                                      // ordre des silhouettes attribuées aux emplacements (moitié hommes, moitié femmes)

/* ---------- Outils de modélisation ---------- */
const TAU = Math.PI * 2, INK = 0x2a1a0f, GOLD = 0xd4a94e, LEATHER = 0xb8863e, HAIR = 0x1b120d;
const G = (a, b) => Math.exp(-(a * a + b * b));

/** Donne à une géométrie ses attributs de couleur fixe, de partie animée (aPart) et de teinte (aTint : 0 fixe · 1 tenue · 2 haut/coiffe · 3 peau). */
function finish(g, { part = 0, tint = 0, color = 0xffffff }) {
  if (g.attributes.uv) g.deleteAttribute('uv');
  const n = g.attributes.position.count, c = new THREE.Color(color), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
  g.setAttribute('aTint', new THREE.BufferAttribute(new Float32Array(n).fill(tint), 1));
  return g;
}
/** Primitive (sphère, capsule, tore…) placée : rotation, échelle, position. */
function prim(geo, o = {}) {
  const { x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0 } = o;
  if (rx) geo.rotateX(rx); if (rz) geo.rotateZ(rz);
  geo.scale(sx, sy, sz); geo.translate(x, y, z);
  return finish(geo, o);
}
/** Surface paramétrée : f(u, v) → [x, y, z], u et v dans [0, 1] ; wrap = u se referme (tube). Normales lissées. */
function grid(nu, nv, f, wrap) {
  const cols = wrap ? nu : nu + 1, pos = new Float32Array(cols * (nv + 1) * 3), idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i < cols; i++) { const p = f(i / nu, j / nv), k = (j * cols + i) * 3; pos[k] = p[0]; pos[k + 1] = p[1]; pos[k + 2] = p[2]; }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const i1 = wrap ? (i + 1) % nu : i + 1, a = j * cols + i, b = j * cols + i1, c = (j + 1) * cols + i, d = (j + 1) * cols + i1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const ring = (y, rx, rz = rx, cx = 0, cz = 0) => ({ y, rx, rz, cx, cz });
const cr = (a, b, c, d, t) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
const KEYS = ['y', 'cx', 'cz', 'rx', 'rz'];
function sampleRings(R, v) {                                    // interpolation lisse (Catmull-Rom) le long des anneaux
  const n = R.length - 1, x = Math.min(Math.max(v, 0), 1) * n, i = Math.min(n - 1, Math.floor(x)), t = x - i, gk = (k) => R[Math.max(0, Math.min(n, k))], o = {};
  for (const k of KEYS) o[k] = cr(gk(i - 1)[k], gk(i)[k], gk(i + 1)[k], gk(i + 2)[k], t);
  return o;
}
function atY(R, y) {                                            // anneau interpolé à la hauteur y (anneaux du haut vers le bas)
  const n = R.length - 1; let i = 0; while (i < n - 1 && y < R[i + 1].y) i++;
  const span = R[i].y - R[i + 1].y || 1e-6;
  return sampleRings(R, (i + (R[i].y - y) / span) / n);
}
/** Tube lissé : anneaux (du haut vers le bas) ; fx / fz : plis en fonction de l'angle t et de la hauteur y. */
function loft(R, nu, nv, fx = null, fz = null) {
  return grid(nu, nv, (u, v) => {
    const r = sampleRings(R, v), t = u * TAU;
    return [r.cx + r.rx * (1 + (fx ? fx(t, r.y) : 0)) * Math.sin(t), r.y, r.cz + r.rz * (1 + (fx ? fx(t, r.y) : 0) + (fz ? fz(t, r.y) : 0)) * Math.cos(t)];
  }, true);
}
/** Calotte d'ellipsoïde (cheveux, foulard) : la lisière basse dépend de l'angle (yBot(t)). */
function cap(hx, hy, hz, cy, cz, yBot, nu, nv, fold = null, s = 1) {
  return grid(nu, nv, (u, v) => {
    const t = u * TAU, phMax = Math.acos(Math.max(-1, Math.min(1, (yBot(t) - cy) / (hy * s)))), ph = v * phMax, k = 1 + (fold ? fold(t, v) : 0);
    return [hx * s * k * Math.sin(ph) * Math.sin(t), cy + hy * s * k * Math.cos(ph), cz + hz * s * k * Math.sin(ph) * Math.cos(t)];
  }, true);
}

/* ---------- Une silhouette ---------- */
// kind : 0 homme (turban) · 3 homme (kofia + barbe) · 1 femme · 2 femme à la bassine. d : finesse (0,5–1).
export function buildFigureGeometry(kind = 0, d = 1) {
  const D = (n) => Math.max(6, Math.round(n * d)), P = [];
  const man = kind === 0 || kind === 3, add = (g) => { P.push(g); return g; };
  const HC = 1.625, SIDES = [1, -1];

  /* tête sculptée */
  const hx = 0.078, hy = 0.115, hz = 0.098;
  add(finish(grid(D(32), D(34), (u, v) => {
    const th = u * TAU, ph = v * Math.PI, ux = Math.sin(ph) * Math.sin(th), uy = Math.cos(ph), uz = Math.sin(ph) * Math.cos(th);
    let sx = 1, sz = 1; if (uy < 0) { const k = Math.pow(-uy, 1.25); sx = 1 - 0.30 * k; sz = 1 - 0.22 * k; }
    const x = hx * ux * sx, y = hy * uy; let z = hz * uz * sz * (uz < 0 ? 1.06 : 1);
    if (uy < -0.55 && uz > 0) z += 0.012 * ((-uy - 0.55) / 0.45) * uz;               // menton avancé
    const w = Math.max(0, uz) ** 2, ax = Math.abs(x);
    z += w * (0.030 * G(x / 0.017, (y + 0.012) / 0.036)                             // arête du nez
      + 0.011 * G((ax - 0.018) / 0.010, (y + 0.036) / 0.012)                        // ailes du nez
      + 0.008 * G(x / 0.052, (y - 0.036) / 0.013)                                   // arcades sourcilières
      - 0.007 * G((ax - 0.034) / 0.016, (y - 0.018) / 0.012)                        // orbites
      + 0.006 * G((ax - 0.056) / 0.02, (y + 0.02) / 0.026)                          // pommettes
      + 0.008 * G(x / 0.024, (y + 0.057) / 0.009)                                   // lèvre supérieure
      + 0.010 * G(x / 0.027, (y + 0.071) / 0.010)                                   // lèvre inférieure
      - 0.004 * G(x / 0.032, (y + 0.0635) / 0.004)                                  // pli de la bouche
      + 0.008 * G(x / 0.02, (y + 0.099) / 0.016));                                  // menton
    return [x, HC + y, z];
  }, true), { part: 1, tint: 3 }));
  for (const s of SIDES) {
    add(prim(new THREE.SphereGeometry(0.0115, 10, 8), { x: s * 0.034, y: HC + 0.02, z: 0.0745, part: 1, color: 0xf0e6d0 }));         // globe de l'œil
    add(prim(new THREE.SphereGeometry(0.0068, 8, 6), { x: s * 0.034, y: HC + 0.02, z: 0.0818, part: 1, color: 0x2a1a10 }));         // iris
    add(prim(new THREE.SphereGeometry(0.0036, 6, 5), { x: s * 0.034, y: HC + 0.02, z: 0.0868, part: 1, color: 0x050302 }));         // pupille
    add(prim(new THREE.SphereGeometry(0.01, 8, 6), { x: s * 0.034, y: HC + 0.0285, z: 0.0775, sx: 1.25, sy: 0.45, sz: 1, part: 1, tint: 3 }));   // paupière
    add(prim(new THREE.SphereGeometry(0.01, 8, 6), { x: s * 0.037, y: HC + 0.046, z: 0.083, sx: 2.7, sy: 0.5, sz: 0.7, rz: s * -0.16, part: 1, color: HAIR }));   // sourcil
    add(prim(new THREE.SphereGeometry(0.02, 10, 8), { x: s * 0.0795, y: HC - 0.004, z: -0.006, sx: 0.35, sy: 1.25, sz: 0.7, part: 1, tint: 3 }));   // oreille
  }
  add(finish(loft([ring(1.545, 0.047, 0.05, 0, 0.012), ring(1.49, 0.05, 0.054, 0, 0.01), ring(1.42, 0.056, 0.06), ring(1.37, 0.075, 0.075)], D(14), D(10)), { tint: 3 }));   // cou

  /* cheveux (hommes) : calotte courte et frisée, plus basse sur les côtés et la nuque */
  if (man) add(finish(cap(hx, hy, hz, HC, 0, (t) => 1.69 - 0.115 * (1 - Math.cos(t)) / 2 + 0.01, D(32), D(12), (t, v) => 0.012 * Math.sin(t * 23 + v * 40), 1.045), { part: 1, color: HAIR }));
  if (kind === 3) add(finish(grid(D(20), D(10), (u, v) => {                                // barbe : mâchoire et menton
    const t = (u - 0.5) * 2.5, ph = Math.PI * (0.58 + v * 0.38), ux = Math.sin(ph) * Math.sin(t), uy = Math.cos(ph), uz = Math.sin(ph) * Math.cos(t);
    const k = Math.pow(Math.max(0, -uy), 1.25), s = 1.055 + 0.012 * Math.sin(u * 50 + v * 20);
    return [hx * ux * (1 - 0.30 * k) * s, HC + hy * uy * s, hz * uz * (1 - 0.22 * k) * s + (uy < -0.55 ? 0.012 * ((-uy - 0.55) / 0.45) * uz : 0)];
  }, false), { part: 1, color: 0x2e2a27 }));

  /* ===== vêtements du haut du corps ===== */
  let bodyR = null, fold = null;
  if (man) {
    bodyR = [ring(1.50, 0.09, 0.085), ring(1.46, 0.105, 0.092), ring(1.425, 0.165, 0.108), ring(1.37, 0.2, 0.122), ring(1.22, 0.198, 0.132), ring(1.02, 0.205, 0.14),
      ring(0.84, 0.23, 0.162), ring(0.62, 0.262, 0.19), ring(0.40, 0.29, 0.214), ring(0.375, 0.294, 0.218)];
    fold = (t, y) => 0.03 * Math.sin(t * 9 + y * 2.5) * Math.min(1, Math.max(0, 1.25 - y) / 0.9);
    add(finish(loft(bodyR, D(34), D(30), fold), { tint: 1 }));                                // grand boubou
    add(finish(loft([ring(1.515, 0.089, 0.084), ring(1.495, 0.093, 0.088), ring(1.468, 0.108, 0.1)], D(20), 3), { tint: 2 }));   // col
    const bp = (t0, t1, y0, y1, k, color, nu = 8, nv = 3) => add(finish(grid(nu, nv, (u, v) => {         // plaque posée sur la surface du boubou
      const t = t0 + (t1 - t0) * u, y = y0 + (y1 - y0) * v, r = atY(bodyR, y), m = (1 + fold(t, y)) * k;
      return [r.cx + r.rx * m * Math.sin(t), y, r.cz + r.rz * m * Math.cos(t)];
    }, false), { color }));
    bp(-0.34, 0.34, 1.405, 1.04, 1.012, GOLD, 10, 6);                                              // plastron brodé
    for (const y of [1.36, 1.29, 1.22, 1.15, 1.08]) bp(-0.34, 0.34, y, y - 0.013, 1.018, INK, 10, 1);   // bandes brodées
    bp(-0.012, 0.012, 1.405, 1.04, 1.018, INK, 1, 4);
    for (const t of [-0.35, 0.35]) bp(t - 0.012, t + 0.012, 1.405, 1.04, 1.018, INK, 1, 4);
    add(finish(grid(D(34), 2, (u, v) => { const y = 0.455 - v * 0.08, r = atY(bodyR, y), m = (1 + fold(u * TAU, y)) * 1.012, t = u * TAU; return [r.cx + r.rx * m * Math.sin(t), y, r.cz + r.rz * m * Math.cos(t)]; }, true), { tint: 2 }));   // galon du bas
  } else {
    // pagne (jupe droite nouée), ceinture, haut ajusté avec poitrine, écharpe en travers
    bodyR = [ring(1.03, 0.15, 0.112), ring(0.96, 0.185, 0.14), ring(0.86, 0.2, 0.152), ring(0.65, 0.205, 0.155), ring(0.40, 0.205, 0.155), ring(0.32, 0.21, 0.158)];
    fold = (t, y) => 0.018 * Math.sin(t * 3 + y * 9);
    add(finish(loft(bodyR, D(30), D(16), fold), { tint: 1 }));
    for (const y of [0.50, 0.57, 0.64]) add(finish(grid(D(30), 1, (u, v) => { const yy = y + 0.014 - v * 0.028, r = atY(bodyR, yy), m = 1 + fold(u * TAU, yy) + 0.012, t = u * TAU; return [r.cx + r.rx * m * Math.sin(t), yy, r.cz + r.rz * m * Math.cos(t)]; }, true), { color: INK }));
    add(finish(grid(D(30), 2, (u, v) => { const yy = 0.385 - v * 0.065, r = atY(bodyR, yy), m = 1 + fold(u * TAU, yy) + 0.012, t = u * TAU; return [r.cx + r.rx * m * Math.sin(t), yy, r.cz + r.rz * m * Math.cos(t)]; }, true), { tint: 2 }));   // bande du bas
    add(finish(loft([ring(1.06, 0.16, 0.122), ring(1.02, 0.164, 0.126), ring(0.98, 0.17, 0.13)], D(24), 2), { color: GOLD }));                       // ceinture
    const blouseR = [ring(1.425, 0.078, 0.072), ring(1.40, 0.15, 0.1), ring(1.34, 0.175, 0.115), ring(1.27, 0.168, 0.122), ring(1.16, 0.145, 0.105), ring(1.03, 0.152, 0.113)];
    add(finish(loft(blouseR, D(30), D(14), null, (t, y) => 0.15 * Math.max(0, Math.cos(t)) * Math.exp(-(((y - 1.27) / 0.055) ** 2))), { tint: 2 }));   // haut ajusté
    add(finish(grid(8, D(10), (u, v) => {                                                      // pagne en écharpe, de l'épaule droite à la hanche gauche
      const c = u - 0.5, bx = 0.14 - 0.26 * v, by = 1.395 - 0.36 * v, x = bx + c * 0.075, y = by - c * 0.054, r = atY(blouseR, y);
      return [x, y, r.cz + r.rz * Math.sqrt(Math.max(0, 1 - (x / r.rx) ** 2)) * 1.1 + 0.014];
    }, false), { tint: 1 }));
    add(prim(new THREE.CapsuleGeometry(0.03, 0.16, 3, 8), { x: 0.2, y: 0.84, z: 0.08, rz: 0.22, rx: -0.2, tint: 1 }));                                 // nœud du pagne
    add(prim(new THREE.CapsuleGeometry(0.026, 0.13, 3, 8), { x: 0.17, y: 0.82, z: 0.1, rz: -0.18, rx: -0.3, tint: 1 }));
    add(finish(torusRing(0.082, 0.006, 1.395, 0.9), { color: GOLD }));                                                                                // collier
    for (const s of SIDES) add(prim(new THREE.SphereGeometry(0.009, 8, 6), { x: s * 0.0805, y: HC - 0.034, z: 0.002, part: 1, color: GOLD }));         // boucles d'oreilles
  }

  /* ===== bras (épaule y 1,40 · coude y 1,12), manches, mains ===== */
  for (const s of SIDES) {
    const up = s > 0 ? 4 : 5, lo = s > 0 ? 8 : 9, ex = (y) => s * (0.2 + (1.4 - y) * 0.12);
    if (man) {
      const sleeveUp = [ring(1.425, 0.058, 0.058, s * 0.17), ring(1.40, 0.066, 0.066, s * 0.19), ring(1.30, 0.07, 0.07, s * 0.2), ring(1.12, 0.074, 0.074, s * 0.205)];
      const sleeveLo = [ring(1.12, 0.074, 0.074, s * 0.205), ring(1.02, 0.082, 0.082, s * 0.209), ring(0.93, 0.094, 0.094, s * 0.213), ring(0.865, 0.104, 0.104, s * 0.216)];
      const sf = (t, y) => 0.025 * Math.sin(t * 6 + y * 14);
      add(finish(loft(sleeveUp, D(20), D(8), sf), { part: up, tint: 1 }));
      add(finish(loft(sleeveLo, D(24), D(8), sf), { part: lo, tint: 1 }));
      add(finish(loft([ring(0.886, 0.106, 0.106, s * 0.216), ring(0.862, 0.107, 0.107, s * 0.216), ring(0.84, 0.104, 0.104, s * 0.216)], D(24), 2), { part: lo, tint: 2 }));   // bord de manche
    } else {
      add(finish(loft([ring(1.42, 0.052, 0.052, s * 0.19), ring(1.30, 0.045, 0.045, s * 0.205), ring(1.12, 0.037, 0.037, s * 0.215)], D(14), D(6)), { part: up, tint: 3 }));   // bras nu
      add(finish(loft([ring(1.415, 0.056, 0.056, s * 0.19), ring(1.34, 0.055, 0.055, s * 0.2), ring(1.25, 0.056, 0.056, s * 0.208)], D(16), 4), { part: up, tint: 2 }));      // manche courte
    }
    // avant-bras et main
    const fx0 = s * (man ? 0.205 : 0.215);
    add(finish(loft([ring(1.12, 0.037, 0.037, fx0), ring(1.0, 0.031, 0.031, fx0 + s * 0.007), ring(0.89, 0.025, 0.025, fx0 + s * 0.013), ring(0.86, 0.023, 0.023, fx0 + s * 0.015)], D(14), D(6)), { part: lo, tint: 3 }));
    const hxp = fx0 + s * 0.016;
    add(finish(loft([ring(0.865, 0.026, 0.0135, hxp), ring(0.83, 0.037, 0.017, hxp), ring(0.785, 0.036, 0.0155, hxp), ring(0.765, 0.031, 0.012, hxp)], D(12), 4), { part: lo, tint: 3 }));   // paume
    [[-0.0225, 0.062], [-0.0075, 0.071], [0.0075, 0.066], [0.0225, 0.052]].forEach(([fxo, len]) => {                          // doigts légèrement repliés
      add(prim(new THREE.CapsuleGeometry(0.0085, len, 3, 6), { x: hxp + fxo, y: 0.765 - len / 2 - 0.004, z: 0.006, rx: -0.2, part: lo, tint: 3 }));
    });
    add(prim(new THREE.CapsuleGeometry(0.0098, 0.05, 3, 6), { x: hxp - s * 0.04, y: 0.8, z: 0.012, rz: s * 0.55, rx: -0.25, part: lo, tint: 3 }));   // pouce
    if (!man) add(prim(new THREE.TorusGeometry(0.03, 0.0065, 6, 14), { x: fx0 + s * 0.011, y: 0.905, rx: Math.PI / 2, part: lo, color: GOLD }));       // bracelet
  }

  /* ===== jambes (genou y 0,50 · hanche y 0,90) et pieds ===== */
  for (const s of SIDES) {
    const code = s > 0 ? 6 : 7, lx = s * 0.085;
    add(finish(loft([ring(0.53, 0.056, 0.06, lx), ring(0.44, 0.05, 0.056, lx), ring(0.34, 0.053, 0.059, lx, -0.004), ring(0.2, 0.04, 0.042, lx), ring(0.105, 0.031, 0.033, lx), ring(0.07, 0.03, 0.032, lx)], D(14), D(10)), { part: code, tint: 3 }));
    if (man) {                                                                                                                                           // babouche pointue en cuir
      add(prim(new THREE.SphereGeometry(1, 12, 8), { x: lx, y: 0.036, z: 0.05, sx: 0.047, sy: 0.034, sz: 0.125, part: code, color: LEATHER }));
      add(prim(new THREE.CylinderGeometry(0.002, 0.03, 0.085, 10), { x: lx, y: 0.036, z: 0.17, rx: Math.PI / 2 + 0.2, part: code, color: LEATHER }));
      add(prim(new THREE.SphereGeometry(1, 12, 6), { x: lx, y: 0.01, z: 0.05, sx: 0.045, sy: 0.01, sz: 0.15, part: code, color: 0x5a3a20 }));
    } else {                                                                                                                                             // pied nu en sandale à lanières
      add(prim(new THREE.SphereGeometry(1, 12, 8), { x: lx, y: 0.045, z: 0.05, sx: 0.036, sy: 0.03, sz: 0.11, part: code, tint: 3 }));
      add(prim(new THREE.SphereGeometry(1, 10, 6), { x: lx, y: 0.035, z: 0.15, sx: 0.034, sy: 0.018, sz: 0.04, part: code, tint: 3 }));
      add(prim(new THREE.SphereGeometry(1, 12, 6), { x: lx, y: 0.012, z: 0.06, sx: 0.04, sy: 0.009, sz: 0.125, part: code, color: 0x4a3322 }));
      add(prim(new THREE.BoxGeometry(0.07, 0.008, 0.022), { x: lx, y: 0.062, z: 0.08, part: code, color: 0x4a3322 }));
    }
  }

  /* ===== coiffes : calottes qui épousent le crâne (le crâne se rétrécit vers le haut : une coiffe d'anneaux larges flotterait) ===== */
  const rim = (front, back) => (t) => front - (front - back) * (1 - Math.cos(t)) / 2;       // lisière basse : au front, plus bas sur les côtés et la nuque
  if (kind === 0) {                                                                                                                                      // turban enroulé
    add(finish(cap(hx, hy, hz, HC, 0, rim(1.712, 1.63), D(36), D(18),
      (t, v) => 0.2 * (1 - v) ** 2 + 0.022 * Math.sin(t * 2 + v * 16) + 0.01 * Math.sin(t * 7 + v * 5), 1.2), { part: 1, tint: 2 }));
    add(prim(new THREE.CapsuleGeometry(0.027, 0.2, 3, 8), { x: -0.098, y: 1.58, z: -0.03, rz: 0.1, part: 1, tint: 2 }));                                 // bout du turban qui pend sur le côté
  }
  if (kind === 3) {                                                                                                                                      // kofia brodée, posée sur le haut du crâne
    const sK = 1.065;
    add(finish(cap(hx, hy, hz, HC, 0, rim(1.705, 1.688), D(32), D(12), (t, v) => 0.05 * (1 - v) ** 3, sK), { part: 1, tint: 2 }));
    add(finish(grid(D(32), 2, (u, v) => {                                                                                                                // bandeau doré, sur la même surface
      const t = u * TAU, y = 1.742 - v * 0.022, ph = Math.acos((y - HC) / (hy * sK));
      return [hx * sK * 1.01 * Math.sin(ph) * Math.sin(t), y, hz * sK * 1.01 * Math.sin(ph) * Math.cos(t)];
    }, true), { part: 1, color: GOLD }));
  }
  if (!man) {                                                                                                                                            // foulard noué (visage dégagé)
    add(finish(cap(hx, hy, hz, HC, 0, rim(1.715, 1.58), D(34), D(14), (t, v) => 0.012 * Math.sin(t * 5 + v * 9), 1.075), { part: 1, tint: 2 }));
    add(prim(new THREE.SphereGeometry(0.046, 10, 8), { y: 1.668, z: -0.112, sx: 1, sy: 0.85, sz: 0.9, part: 1, tint: 2 }));                              // nœud arrière
    add(prim(new THREE.CapsuleGeometry(0.016, 0.085, 3, 6), { x: -0.035, y: 1.69, z: -0.15, rz: 0.7, rx: 0.5, part: 1, tint: 2 }));
    add(prim(new THREE.CapsuleGeometry(0.016, 0.075, 3, 6), { x: 0.04, y: 1.693, z: -0.15, rz: -0.6, rx: 0.4, part: 1, tint: 2 }));
  }
  if (kind === 2) {                                                                                                                                      // bassine garnie de fruits, sur un coussin de tissu
    add(prim(new THREE.TorusGeometry(0.085, 0.03, 8, 16), { y: 1.775, rx: Math.PI / 2, part: 1, tint: 2 }));
    add(finish(loft([ring(1.93, 0.3), ring(1.88, 0.26), ring(1.82, 0.14), ring(1.795, 0.09)], D(30), 5), { part: 1, color: 0xc9a974 }));
    add(prim(new THREE.TorusGeometry(0.3, 0.014, 6, 24), { y: 1.93, rx: Math.PI / 2, part: 1, color: 0xe2cb9a }));
    [[0, 0, 0xb85a3a], [0.1, 0.07, 0xd4a94e], [-0.1, 0.06, 0x6b8f4a], [0.04, -0.11, 0xa23a22], [-0.09, -0.08, 0xd4a94e], [0.16, -0.03, 0x6b8f4a], [-0.16, 0, 0xb85a3a]]
      .forEach(([dx, dz, c]) => add(prim(new THREE.SphereGeometry(0.075, 10, 8), { x: dx, y: 1.97, z: dz, part: 1, color: c })));
  }

  const g = mergeGeometries(P, false);
  g.computeBoundingSphere();
  return g;
}
function torusRing(r, tube, y, sz) { const g = new THREE.TorusGeometry(r, tube, 6, 18); g.rotateX(Math.PI / 2); g.scale(1, 1, sz); g.translate(0, y, 0.004); return g; }

/* ---------- Matériau : couleurs par habitant + marche animée dans le vertex shader ---------- */
const VERT_DECL = `attribute float aPart; attribute float aTint; attribute vec3 iTint; attribute vec3 iTint2; attribute vec3 iSkin; attribute vec4 iAnim;
vec3 rotX( vec3 p, vec3 pv, float a, float w ) { float c = cos( a ), s = sin( a ); vec3 q = p - pv * w; return vec3( q.x, q.y * c - q.z * s, q.y * s + q.z * c ) + pv * w; }
vec3 poseP( vec3 p, float w ) {
  float ph = iAnim.x, wk = iAnim.y, amp = iAnim.z > 0.5 ? 0.2 : 0.34;
  int pt = int( aPart + 0.5 );
  if ( pt == 6 || pt == 7 ) {
    float side = pt == 6 ? 1.0 : -1.0, f = ph + ( pt == 6 ? 0.0 : 3.14159 );
    p = rotX( p, vec3( side * 0.085, 0.5, 0.0 ), max( 0.0, cos( f ) ) * 0.9 * wk * ( 0.5 + amp ), w );
    p = rotX( p, vec3( side * 0.085, 0.9, 0.0 ), sin( f ) * amp * wk, w );
  } else if ( pt >= 4 && pt <= 9 && pt != 6 && pt != 7 ) {
    bool left = ( pt == 4 || pt == 8 );
    float side = left ? 1.0 : -1.0, f = ph + ( left ? 0.0 : 3.14159 );
    if ( pt >= 8 ) p = rotX( p, vec3( side * 0.225, 1.12, 0.0 ), -( 0.14 + 0.3 * max( 0.0, sin( f ) * wk ) ), w );
    p = rotX( p, vec3( side * 0.2, 1.4, 0.0 ), -sin( f ) * 0.4 * wk, w );
  }
  return p;
}
`;
function patchMove(shader, withColor) {
  shader.vertexShader = VERT_DECL + shader.vertexShader
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = poseP( normal, 0.0 );')
    .replace('#include <begin_vertex>', 'vec3 transformed = poseP( position, 1.0 ); transformed.y += abs( sin( iAnim.x ) ) * 0.028 * iAnim.y;');
  if (withColor) shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>',
    '#include <color_vertex>\n vec3 base = color; if ( aTint > 2.5 ) base = iSkin; else if ( aTint > 1.5 ) base = iTint2; else if ( aTint > 0.5 ) base = iTint; vColor = base * iAnim.w * mix( 0.72, 1.0, smoothstep( 0.0, 0.8, position.y ) );');
}

/* ---------- Construction des maillages instanciés ---------- */
function build(kind, count) {
  const geo = buildFigureGeometry(kind, DETAIL[S.level] || 0.8);
  S.tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => patchMove(sh, true);
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
  const mk = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count) * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
  geo.setAttribute('iTint', mk(3)); geo.setAttribute('iTint2', mk(3)); geo.setAttribute('iSkin', mk(3)); geo.setAttribute('iAnim', mk(4));
  mesh.frustumCulled = false; mesh.name = 'Foule_Djenne_' + kind; mesh.userData.foule = true; mesh.userData.kind = kind;
  mesh.castShadow = false; mesh.receiveShadow = false;
  if (M.renderer && M.renderer.shadowMap && M.renderer.shadowMap.enabled && S.level === 'high') {         // ombres : même animation dans la passe de profondeur
    const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    dm.onBeforeCompile = (sh) => patchMove(sh, false);
    mesh.customDepthMaterial = dm; mesh.castShadow = true;
  }
  mesh.count = 0;
  return mesh;
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const tmpC = new THREE.Color();
function dress(w) {
  const g = S.meshes[w.k].geometry, i = w.i, set = (name, hex) => { tmpC.setHex(hex); g.attributes[name].setXYZ(i, tmpC.r, tmpC.g, tmpC.b); g.attributes[name].needsUpdate = true; };
  set('iTint', pick(L.ROBES)); set('iTint2', pick(L.WRAPS)); set('iSkin', pick(L.SKINS));
  w.bright = 0.85 + Math.random() * 0.3;
  w.scale = Math.random() < 0.14 ? 0.62 + Math.random() * 0.12 : 0.95 + Math.random() * 0.1;   // 14 % d'enfants
}

/* ---------- Sol : hauteur du terrain aux nœuds du réseau (rayon vers le bas, une fois par nœud) ---------- */
const ray = new THREE.Raycaster(), DOWN = new THREE.Vector3(0, -1, 0), ORI = new THREE.Vector3();
function nodeY(n) {
  let y = S.hy.get(n); if (y !== undefined) return y;
  ORI.set(S.nodes[n][0], 300, S.nodes[n][1]); ray.set(ORI, DOWN); ray.far = 700; S.rays++;
  const h = ray.intersectObjects(S.sols, false); y = h.length ? h[0].point.y : NaN;
  S.hy.set(n, y); return y;
}
/* Hauteur du sol sous le marcheur lui-même (cases de 1,5 m, mises en cache) : le terrain entre deux nœuds n'est pas une droite,
   interpoler seulement entre les nœuds enfonçait les pieds dans le sol. */
const GCELL = 1.5, gy = new Map();
function groundY(x, z) {
  const key = Math.round(x / GCELL) * 100003 + Math.round(z / GCELL);
  let y = gy.get(key); if (y !== undefined) return y;
  if (gy.size > 30000) gy.clear();
  ORI.set(x, 300, z); ray.set(ORI, DOWN); ray.far = 700; S.rays++;
  const h = ray.intersectObjects(S.sols, false); y = h.length ? h[0].point.y : NaN;
  gy.set(key, y); return y;
}

const pose = {}, Q = new THREE.Quaternion(), V = new THREE.Vector3(), SC = new THREE.Vector3(), MAT = new THREE.Matrix4(), UP = new THREE.Vector3(0, 1, 0);
const fwd = new THREE.Vector3(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const RP = {}, TA = new THREE.Vector3(), Q2 = new THREE.Quaternion();

/* ---------- Murs : un rayon devant le marcheur contre les colliders du jeu (maisons Bat_*, bibliothèque, labo, mosquée…) ---------- */
const SKIP_OBS = /^Sol_|^Voiture_Collider|Plateforme|Tapis|land|^Cube015$|^Plane012$/i;      // sols et plateformes : on marche dessus
let obs = null, obsLen = -1;
function obstacles() {                                            // null tant que les colliders ne sont pas prêts (ouverture du jeu)
  const SM = window.SanctuaryMode, all = SM && SM.colliders && SM.colliders();
  if (!all || !all._done) return null;
  if (obsLen !== all.length) { obs = all.filter((o) => !SKIP_OBS.test(o.name || '')); obsLen = all.length; }
  return obs;
}
const wray = new THREE.Raycaster(), WO = new THREE.Vector3(), WD = new THREE.Vector3();
wray.firstHitOnly = true;
function wallAhead(x, y, z, dx, dz, dist) {
  const o = obstacles(); if (!o || !o.length) return false;
  WD.set(dx, 0, dz); wray.near = 0; wray.far = dist;
  for (const h of [0.55, 1.3]) { WO.set(x, y + h, z); wray.set(WO, WD); S.rays++; if (wray.intersectObjects(o, false).length) return true; }
  return false;
}
function carState() {
  const V = window.Vehicle; if (!V || !V.loaded || V.state !== 'drive') return null;
  const p = V.position; return { x: p.x, z: p.z, yaw: V.yaw, speed: V.speed };
}
function dodgeSafe(w, car) {                                      // s'écarte du côté libre ; si aucun côté n'est libre, il ne peut rien faire
  L.startDodge(w, car); const r = w.rx, gy0 = groundY(w.px, w.pz); if (!Number.isFinite(gy0)) return;
  if (wallAhead(w.px, gy0, w.pz, r.ux, r.uz, 3)) { if (!wallAhead(w.px, gy0, w.pz, -r.ux, -r.uz, 3)) { r.ux = -r.ux; r.uz = -r.uz; } else w.rx = null; }
}

function place(w) {                                              // matrice et animation de l'instance ; false si le sol est introuvable
  L.walkerPose(w, S.nodes, pose);
  const y0 = nodeY(w.a), y1 = nodeY(w.b); if (!Number.isFinite(y0) || !Number.isFinite(y1)) return false;
  const m = S.meshes[w.k];
  const rx = w.rx ? L.reactionPose(w, RP) : null;                // esquive ou chute : décalage, saut, inclinaison
  w.px = pose.x + (rx ? rx.ox : 0); w.pz = pose.z + (rx ? rx.oz : 0);
  Q.setFromAxisAngle(UP, pose.yaw); let gyy = groundY(w.px, w.pz); if (!Number.isFinite(gyy)) gyy = y0 + (y1 - y0) * pose.f;
  V.set(w.px, gyy + 0.03 + (rx ? rx.oy : 0), w.pz); SC.setScalar(w.scale);
  if (rx && rx.tilt > 0.001) { TA.set(rx.ax, 0, rx.az); Q2.setFromAxisAngle(TA, rx.tilt); Q.premultiply(Q2); }     // bascule autour des pieds
  MAT.compose(V, Q, SC); m.setMatrixAt(w.i, MAT);
  m.geometry.attributes.iAnim.setXYZW(w.i, w.phase, w.pause > 0 || !w.canWalk ? 0 : 1, w.kind === 1 || w.kind === 2 ? 1 : 0, w.bright);
  return true;
}

function spawn(w, cam) {
  M.camera.getWorldDirection(fwd);
  for (let tries = 0; tries < 8; tries++) {
    const ringN = L.nodesInRing(S.grid, S.nodes, cam.x, cam.z, L.SPAWN_MIN, L.SPAWN_MAX); if (!ringN.length) return false;
    const a = ringN[Math.floor(Math.random() * ringN.length)], nb = S.adj[a], b = nb[Math.floor(Math.random() * nb.length)];
    const nw = L.makeWalker(a, b, S.nodes);
    L.walkerPose(nw, S.nodes, pose);
    if (L.inView(cam.x, cam.z, fwd.x, fwd.z, pose.x, pose.z, L.SPAWN_MAX)) continue;           // pas devant les yeux du joueur
    if (!Number.isFinite(nodeY(a)) || !Number.isFinite(nodeY(b))) continue;
    const { k, i, kind } = w; Object.assign(w, nw, { k, i, kind, rx: null, canWalk: true, chk: Math.random() * 0.3 }); return true;
  }
  return false;
}

function update(dt) {
  const cam = M.camera.position, n = S.walkers.length;
  const presence = L.crowdPresence(window.DayCycle ? window.DayCycle.now() : 12);        // 0 la nuit (23 h → 5 h), 1 le jour
  const car = carState(), walls = obstacles();
  M.camera.getWorldDirection(fwd);
  let alive = 0;
  for (let q = 0; q < n; q++) {
    const w = S.walkers[q], m = S.meshes[w.k];
    const out = L.isOutside(presence, w.thr);
    if (!w.on) { if (out && S.t > w.retry && spawn(w, cam)) { dress(w); w.on = true; } else { w.retry = S.t + 1.5; continue; } }
    w.canWalk = L.updateReaction(w, dt);
    if ((w.canWalk && !L.advanceWalker(w, dt, S.nodes, S.adj)) || !place(w)) { w.on = false; m.setMatrixAt(w.i, ZERO); continue; }
    L.walkerPose(w, S.nodes, pose);
    const dc = Math.hypot(pose.x - cam.x, pose.z - cam.z);
    if (dc > L.LEAVE) { w.on = false; m.setMatrixAt(w.i, ZERO); continue; }
    if (!out && (dc > 70 || (dc > 25 && !L.inView(cam.x, cam.z, fwd.x, fwd.z, pose.x, pose.z, 150)))) { w.on = false; m.setMatrixAt(w.i, ZERO); continue; }   // il fait nuit : il rentre chez lui dès qu'on ne le voit plus
    if (car && Math.hypot(w.px - car.x, w.pz - car.z) < 40 && (!w.rx || w.rx.type === 'dodge')) {
      const th = L.carThreat(car, w.px, w.pz);
      if (th === 'hit') L.startFall(w, car);
      else if (th === 'dodge' && !w.rx && w.reflex) dodgeSafe(w, car);
      else if (!th) w.reflex = Math.random() > 0.12;                // 12 % des piétons sont pris par surprise
    }
    if (walls && w.canWalk && !w.rx && (w.chk -= dt) <= 0) {        // un mur devant ? demi-tour
      w.chk = 0.2 + Math.random() * 0.1;
      const gy0 = groundY(pose.x, pose.z);
      if (Number.isFinite(gy0) && wallAhead(pose.x, gy0, pose.z, Math.sin(pose.yaw), Math.cos(pose.yaw), 0.8 + w.speed * 0.5)) { L.turnBack(w); w.chk = 1.2; }
    }
    alive++;
  }
  for (const m of S.meshes) { m.instanceMatrix.needsUpdate = true; m.geometry.attributes.iAnim.needsUpdate = true; }
  S.alive = alive;
}

async function init() {
  const CM = window.CityMap; if (!CM || !CM.realToGame) return false;
  const res = await fetch('assets/data/routes-djenne-voiture.json?v=4'); if (!res.ok) return false;
  const data = await res.json();
  S.nodes = data.n.map((p) => { const g = CM.realToGame(p[0], p[1]); return [g.x, g.z]; });
  S.adj = L.buildWalkGraph(S.nodes, data.e); S.grid = L.buildNodeGrid(S.nodes, S.adj);
  return true;
}

let started = false, tries = 0;
if (M && M.addFrameHook && !/[?&]nofoule=1/.test(location.search)) {
  M.addFrameHook((dt) => {
    if (!started) {
      if (++tries % 30 !== 0 || !M.loaded || !M.newCity || !M.warm) return;          // après le chargement complet : ne ralentit pas l'écran de chargement
      S.sols = []; M.scene.traverse((o) => { if (o.isMesh && /^Sol_/.test(o.name || '')) S.sols.push(o); });
      if (!S.sols.length || !window.CityMap) return;
      started = true;
      try { S.level = (window.Quality && window.Quality.level) || 'mid'; } catch (_) { /* palier par défaut */ }
      init().then((ok) => {
        if (!ok) { console.warn('[Foule] réseau routier indisponible'); return; }
        S.n = L.crowdSize(S.level);
        const slots = Array.from({ length: S.n }, (_, q) => KINDS[q % KINDS.length]);
        const cap = KINDS.map((k) => slots.filter((s) => s === k).length), fill = [0, 0, 0, 0];
        S.meshes = KINDS.map((k, idx) => { const m = build(k, cap[idx]); M.scene.add(m); return m; });
        S.walkers = slots.map((kind) => { const k = KINDS.indexOf(kind); return { k, i: fill[k]++, kind, on: false, retry: 0, scale: 1, bright: 1, thr: Math.random(), rx: null, canWalk: true, reflex: true, chk: Math.random() * 0.3, px: 0, pz: 0 }; });
        for (const m of S.meshes) m.count = cap[S.meshes.indexOf(m)];
        S.ready = true; console.log('[Foule]', S.n, 'habitants (qualité', S.level + ') ·', Math.round(S.tris), 'triangles de modèles');
      }).catch((e) => console.warn('[Foule]', e));
      return;
    }
    if (!S.ready) return;
    const d = Math.min(dt, 0.1); S.t += d; update(d);
  });
}

window.Foule = { get ready() { return S.ready; }, get count() { return S.n; }, get active() { return S.alive || 0; }, get meshes() { return S.meshes; }, get rays() { return S.rays; }, get tris() { return S.tris; }, buildFigureGeometry };
