/* ==========================================================
   PIROGUES DU FLEUVE — logique pure (sans DOM ni Three.js, testable sous Node)
   ----------------------------------------------------------
   Des pirogues relient deux rives du fleuve. Ici : repérage d'une traversée (le plus long tronçon d'eau continu sur une ligne est-ouest),
   emplacement des pontons et des points d'embarquement, trajet doux d'une rive à l'autre (arc léger + vitesse qui monte puis redescend),
   tangage / roulis / ballottement, et durées.
   Repère du jeu : x vers l'est, z vers le sud ; cap (yaw) = atan2(dx, dz), l'avant d'un objet regarde vers +Z local.
   ========================================================== */

export const CRUISE = 3.0;               // m/s : vitesse moyenne d'une traversée
export const RETURN_SPEED = 2.6;         // m/s : la pirogue vide revient plus doucement
export const MIN_TRIP = 14;              // s : durée minimale (traversées très courtes)
export const BOAT_LENGTH = 7.2;          // m
export const DOCK_INSET = 3.0;           // m : le centre de la pirogue amarrée est ainsi à l'intérieur de l'eau, l'étrave près de la berge
export const STAND_OUT = 3.4;            // m : le joueur attend sur la berge à cette distance du bord de l'eau
export const BOARD_RADIUS = 7.0;         // m : on peut monter si on est à moins de cette distance de la pirogue amarrée
export const ARC = 0.035;                // flèche de l'arc du trajet (fraction de la longueur) : la pirogue se laisse un peu porter par le courant

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Courbe très douce (dérivée nulle au départ et à l'arrivée) : la pirogue démarre et s'arrête sans à-coup. */
export const smootherstep = (x) => { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); };

/** Durée (s) d'une traversée de `len` mètres à la vitesse moyenne `speed`. */
export const tripDuration = (len, speed = CRUISE) => Math.max(MIN_TRIP, len / speed);

/** Plus long tronçon d'eau continu sur la ligne z = const, de x0 à x1. isWater(x, z) → booléen. Renvoie { a, b } (bords de l'eau) ou null. */
export function longestWaterRun(isWater, x0, x1, z, step = 1) {
  let best = null, cur = null;
  for (let x = x0; x <= x1; x += step) {
    if (isWater(x, z)) { if (!cur) cur = { a: x, b: x }; else cur.b = x; }
    else if (cur) { if (!best || cur.b - cur.a > best.b - best.a) best = cur; cur = null; }
  }
  if (cur && (!best || cur.b - cur.a > best.b - best.a)) best = cur;
  return best;
}

/** Les deux pontons d'une traversée est-ouest : { west, east }, chacun { boat: {x,z}, stand: {x,z}, yaw } ; yaw = cap de la pirogue QUAND ELLE PART de ce ponton. */
export function dockPoints(run, z) {
  const west = { boat: { x: run.a + DOCK_INSET, z }, stand: { x: run.a - STAND_OUT, z }, yaw: Math.PI / 2 };       // part vers l'est (+x)
  const east = { boat: { x: run.b - DOCK_INSET, z }, stand: { x: run.b + STAND_OUT, z }, yaw: -Math.PI / 2 };      // part vers l'ouest (−x)
  return { west, east };
}

/** Position et cap d'un point du trajet A → B, u ∈ [0, 1] (déjà adouci). Un arc léger sur le côté évite la ligne droite trop mécanique. */
export function routePoint(a, b, u, out = {}) {
  const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1, ux = dx / L, uz = dz / L, px = -uz, pz = ux;
  const amp = L * ARC, off = amp * Math.sin(Math.PI * u), doff = amp * Math.PI * Math.cos(Math.PI * u) / L;      // décalage latéral et sa pente
  out.x = a.x + dx * u + px * off;
  out.z = a.z + dz * u + pz * off;
  out.yaw = Math.atan2(ux + px * doff, uz + pz * doff);
  out.len = L;
  return out;
}

/** Avancement adouci d'une traversée de durée T à l'instant t : { u (position le long du trajet), v (vitesse relative 0..1) }. */
export function rideProgress(t, T) {
  const x = clamp01(t / T), u = smootherstep(x), e = 1e-3;
  const v = (smootherstep(x + e) - smootherstep(x - e)) / (2 * e) / 1.875;     // 1,875 = pente maximale de smootherstep : v vaut 1 en pleine vitesse
  return { u, v: Math.min(1, Math.max(0, v)), done: t >= T };
}

/** Mouvements d'une coque sur l'eau : ballottement vertical, roulis, tangage. t en s, seed décale la phase, speed ∈ [0, 1]. */
export function bob(t, seed = 0, speed = 0, out = {}) {
  const w = t * 1.15 + seed * 6.283;
  out.heave = 0.045 * Math.sin(w) + 0.018 * Math.sin(w * 2.3 + 1.1) - 0.03 * speed;
  out.roll = 0.028 * Math.sin(w * 0.83 + 0.7) + 0.012 * Math.sin(w * 1.9) + 0.02 * speed * Math.sin(t * 0.9 + seed);
  out.pitch = 0.016 * Math.sin(w * 0.67 + 2.0) + 0.012 * speed;                // le nez se relève un peu quand on avance
  return out;
}

/** Vrai si le joueur (px, pz) est assez près de la pirogue amarrée (bx, bz). */
export const canBoard = (px, pz, bx, bz, r = BOARD_RADIUS) => Math.hypot(px - bx, pz - bz) <= r;

/** Coup de perche : angle (rad) de la perche pour une phase donnée (0..1 = un coup) — plonge, pousse, se relève. */
export function poleStroke(phase) {
  const p = phase - Math.floor(phase);
  if (p < 0.55) return -0.5 + 0.9 * smootherstep(p / 0.55);                  // la perche plonge et pousse vers l'arrière
  return 0.4 - 0.9 * smootherstep((p - 0.55) / 0.45);                        // se relève et revient vers l'avant
}

/* ---------- Conduite libre (pirogue vide que le joueur pousse lui-même) ---------- */
export const DRIVE = { vmax: 3.8, reverse: 1.2, turn: 0.85, lead: 3.2 };

/**
 * Fait avancer une pirogue conduite : s = { x, z, yaw, v } (modifié et renvoyé), inp = { thr ∈ [−1, 1] (pousser / reculer), steer ∈ [−1, 1] (+1 = à gauche) }.
 * Vitesse qui monte et retombe en douceur ; la pirogue pivote même à l'arrêt (coups de perche) ; elle ne quitte jamais l'eau (isWater(x, z) → booléen) : à la rive elle ralentit et s'arrête.
 */
export function driveStep(s, inp, dt, isWater) {
  const thr = Math.max(-1, Math.min(1, inp.thr || 0)), st = Math.max(-1, Math.min(1, inp.steer || 0));
  const target = thr >= 0 ? thr * DRIVE.vmax : thr * DRIVE.reverse;
  const k = Math.abs(target) > Math.abs(s.v) ? 0.9 : 1.5;
  s.v += (target - s.v) * (1 - Math.exp(-k * dt));
  s.yaw += st * DRIVE.turn * Math.min(1, 0.3 + Math.abs(s.v) / 2.2) * dt;
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), nx = s.x + fx * s.v * dt, nz = s.z + fz * s.v * dt, lead = s.v >= 0 ? DRIVE.lead : -DRIVE.lead;
  if (isWater(nx, nz) && isWater(nx + fx * lead, nz + fz * lead)) { s.x = nx; s.z = nz; s.blocked = false; }
  else { s.v = Math.max(-0.08, Math.min(0.08, s.v * Math.exp(-12 * dt))); s.blocked = true; }
  return s;
}

/** Points de recherche d'une berge autour de (x, z) : anneaux de rayon rMin..rMax (pas rStep), n directions, du plus proche au plus loin. */
export function ringPoints(x, z, rMin = 3, rMax = 10, rStep = 1.5, n = 16) {
  const out = [];
  for (let r = rMin; r <= rMax + 1e-9; r += rStep) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: x + Math.sin(a) * r, z: z + Math.cos(a) * r, r, a }); }
  return out;
}
