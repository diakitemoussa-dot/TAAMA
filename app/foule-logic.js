/* ==========================================================
   FOULE DE DJENNÉ — logique pure (sans DOM ni Three.js, testable sous Node)
   ----------------------------------------------------------
   Des passants décoratifs marchent sur les rues du jeu (graphe routier assets/data/routes-djenne-voiture.json, repère du jeu).
   Ils n'ont aucune collision et aucun effet sur le jeu. Ici : le graphe de marche, le choix de la rue suivante, l'avance
   d'un marcheur, les points d'apparition autour de la caméra et le nombre de passants selon la qualité de l'appareil.
   ========================================================== */

/** Nombre de passants par palier de qualité (un seul dessin pour toute la foule : le coût vient surtout des triangles). */
export const CROWD_SIZE = { low: 10, mid: 22, high: 40 };
export const crowdSize = (level) => CROWD_SIZE[level] ?? CROWD_SIZE.mid;

/** Rayons (m) autour de la caméra : apparition entre MIN et MAX, retrait au-delà de LEAVE. */
export const SPAWN_MIN = 38, SPAWN_MAX = 150, LEAVE = 190;
export const WALK_SPEED = [0.9, 1.6];          // m/s
export const SIDE_OFFSET = 1.9;                // m : on marche sur le bord de la piste, pas au milieu (la voiture roule au centre)
export const MAX_EDGE = 160;                   // m : on ignore les très longs tronçons (routes lointaines)

/** Graphe de marche : seuls les tronçons secs (classe 0) et de longueur raisonnable. `edges` = [[a, b, classe?], …]. */
export function buildWalkGraph(nodes, edges) {
  const adj = Array.from({ length: nodes.length }, () => []);
  for (const [a, b, cls = 0] of edges) {
    if (cls > 0) continue;
    if (Math.hypot(nodes[a][0] - nodes[b][0], nodes[a][1] - nodes[b][1]) > MAX_EDGE) continue;
    adj[a].push(b); adj[b].push(a);
  }
  return adj;
}

/** Grille de cases (cell m) des nœuds utilisables : sert à trouver vite des points d'apparition autour d'une position. */
export function buildNodeGrid(nodes, adj, cell = 40) {
  const grid = new Map();
  nodes.forEach((p, i) => {
    if (!adj[i].length) return;
    const key = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell);
    let l = grid.get(key); if (!l) { l = []; grid.set(key, l); } l.push(i);
  });
  return { cell, grid };
}

/** Nœuds dont la distance à (x, z) est entre rMin et rMax. */
export function nodesInRing(g, nodes, x, z, rMin, rMax) {
  const out = [], c = g.cell, span = Math.ceil(rMax / c), cx = Math.floor(x / c), cz = Math.floor(z / c);
  for (let i = -span; i <= span; i++) for (let j = -span; j <= span; j++) {
    const l = g.grid.get((cx + i) + ',' + (cz + j)); if (!l) continue;
    for (const n of l) { const d = Math.hypot(nodes[n][0] - x, nodes[n][1] - z); if (d >= rMin && d <= rMax) out.push(n); }
  }
  return out;
}

/** Prochain nœud : pas de demi-tour sauf en cul-de-sac. rnd() ∈ [0,1[. */
export function nextNode(adj, cur, prev, rnd = Math.random) {
  const all = adj[cur]; if (!all || !all.length) return -1;
  const opts = all.length > 1 ? all.filter((n) => n !== prev) : all;
  return opts[Math.min(opts.length - 1, Math.floor(rnd() * opts.length))];
}

/** Nouveau marcheur posé sur le tronçon (a → b). `side` = ±1 (côté de la piste). */
export function makeWalker(a, b, nodes, rnd = Math.random) {
  const A = nodes[a], B = nodes[b], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
  return {
    a, b, prev: -1, s: rnd() * L, len: L,
    speed: WALK_SPEED[0] + rnd() * (WALK_SPEED[1] - WALK_SPEED[0]),
    side: rnd() < 0.5 ? -1 : 1, pause: 0, phase: rnd() * 6.283,
  };
}

/** Fait avancer le marcheur de dt secondes (peut changer de tronçon, s'arrêter un moment). Renvoie false si bloqué (cul-de-sac isolé). */
export function advanceWalker(w, dt, nodes, adj, rnd = Math.random) {
  if (w.pause > 0) { w.pause -= dt; return true; }
  w.s += w.speed * dt;
  w.phase += w.speed * dt * 4.6;                         // une foulée ≈ 1,35 m
  let guard = 4;
  while (w.s >= w.len && guard-- > 0) {
    const n = nextNode(adj, w.b, w.a, rnd); if (n < 0) return false;
    const over = w.s - w.len;
    w.prev = w.a; w.a = w.b; w.b = n;
    const A = nodes[w.a], B = nodes[w.b]; w.len = Math.max(0.5, Math.hypot(B[0] - A[0], B[1] - A[1])); w.s = over;
    if (rnd() < 0.06) { w.pause = 1.5 + rnd() * 5; }     // s'arrête de temps en temps (discussion, regard)
  }
  return true;
}

/** Position (x, z), cap (yaw, radians) et fraction f du tronçon pour un marcheur ; décalé sur le côté de la piste. */
export function walkerPose(w, nodes, out = {}) {
  const A = nodes[w.a], B = nodes[w.b], dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz) || 1;
  const f = Math.min(1, Math.max(0, w.s / w.len)), ux = dx / L, uz = dz / L;
  out.x = A[0] + dx * f - uz * SIDE_OFFSET * w.side;
  out.z = A[1] + dz * f + ux * SIDE_OFFSET * w.side;
  out.yaw = Math.atan2(ux, uz);                           // le personnage regarde vers +Z local
  out.f = f;
  return out;
}

/** Vrai si (x, z) est dans le cône de vue de la caméra (pour ne pas faire apparaître quelqu'un sous les yeux du joueur). */
export function inView(camX, camZ, fwdX, fwdZ, x, z, maxDist = 110, minDot = 0.45) {
  const dx = x - camX, dz = z - camZ, d = Math.hypot(dx, dz);
  if (d > maxDist || d < 1e-6) return d < 1e-6;
  return (dx * fwdX + dz * fwdZ) / d / (Math.hypot(fwdX, fwdZ) || 1) > minDot;
}

/** Palettes de tenues (boubous, pagnes, turbans, couvre-chefs) et de teints : couleurs sobres, terre et indigo de la région. */
export const ROBES = [0x2f4a7a, 0x3b5f8f, 0xc9b27a, 0xe8dcc0, 0x7a3b2a, 0x9a6a3a, 0x4e6b45, 0xd4a94e, 0x6d4a7a, 0xb85a3a, 0xeeeeee, 0x23364f];
export const WRAPS = [0xe8dcc0, 0x2a1a0f, 0xa23a22, 0xd4a94e, 0x3b5f8f, 0xffffff];
export const SKINS = [0x5a3825, 0x6b4630, 0x7a5238, 0x8a5e40, 0x9a6c4a];

/* ==========================================================
   HEURES DE LA NUIT — les habitants rentrent chez eux à partir de 23 h et ressortent à partir de 5 h
   ========================================================== */
/** Part de la foule présente à l'heure h (0-24) : 1 le jour ; elle fond de 23 h à 0 h 30 ; personne jusqu'à 5 h ; elle revient de 5 h à 6 h 30. */
export function crowdPresence(h) {
  h = ((h % 24) + 24) % 24;
  if (h >= 23) return Math.max(0, 1 - (h - 23) / 1.5);
  if (h < 0.5) return Math.max(0, (0.5 - h) / 1.5);
  if (h < 5) return 0;
  if (h < 6.5) return (h - 5) / 1.5;
  return 1;
}
/** Un habitant est dehors si la présence dépasse son seuil personnel thr ∈ [0,1[ : ils rentrent un par un, pas tous d'un coup. */
export const isOutside = (presence, thr) => presence > thr;

/* ==========================================================
   RÉACTION À LA VOITURE — esquive, chute, relevé (sans DOM ni Three.js)
   ----------------------------------------------------------
   car = { x, z, yaw, speed } (yaw : le devant de la voiture est (sin yaw, cos yaw) ; speed < 0 en marche arrière).
   Un piéton devant la voiture saute ou fait un pas de côté ; si elle l'atteint quand même, il tombe, reste au sol un moment, puis se relève.
   Un marcheur porte w.rx = null | { type:'dodge', … } | { type:'fall', … }.
   ========================================================== */
export const CAR_BOX = { halfW: 1.0, halfL: 2.8 };     // demi-largeur et demi-longueur du pick-up (m)
export const FALL_T = 0.75, LIE_T = [2.5, 4.0], RISE_T = 1.2;       // chute, temps au sol (aléatoire), relevé (s)
export const DODGE = { out: 0.45, hold: 1.5, back: 1.1, dist: 2.7, hop: 0.5 };   // pas de côté, attente, retour (s) ; distance et hauteur du saut (m)
const smooth = (u) => { u = Math.min(1, Math.max(0, u)); return u * u * (3 - 2 * u); };
const easeOut = (u) => { u = Math.min(1, Math.max(0, u)); return 1 - (1 - u) * (1 - u); };

/** Position (x, z) dans le repère de la voiture : fwd = vers l'avant, lat = vers la droite (m). */
export function carFrame(car, x, z, out = {}) {
  const dx = x - car.x, dz = z - car.z, s = Math.sin(car.yaw), c = Math.cos(car.yaw);
  out.fwd = dx * s + dz * c; out.lat = dx * c - dz * s; return out;
}

/** 'hit' : la voiture est sur lui · 'dodge' : elle arrive vers lui · null : pas de danger. Voiture presque arrêtée = pas de danger. */
export function carThreat(car, x, z) {
  const v = Math.abs(car.speed); if (!(v > 1.2)) return null;
  const f = carFrame(car, x, z), ahead = f.fwd * (car.speed >= 0 ? 1 : -1);
  if (Math.abs(f.lat) < CAR_BOX.halfW + 0.25 && Math.abs(f.fwd) < CAR_BOX.halfL) return 'hit';
  if (Math.abs(f.lat) < CAR_BOX.halfW + 1.3 && ahead >= CAR_BOX.halfL && ahead < CAR_BOX.halfL + Math.max(4, v * 1.15)) return 'dodge';
  return null;
}

/** Le piéton s'écarte de la trajectoire (saut une fois sur deux). side = côté du piéton par rapport à la voiture. */
export function startDodge(w, car, rnd = Math.random) {
  const f = carFrame(car, w.px ?? 0, w.pz ?? 0), side = Math.abs(f.lat) < 0.2 ? (rnd() < 0.5 ? -1 : 1) : (f.lat >= 0 ? 1 : -1);
  w.rx = { type: 'dodge', t: 0, ux: Math.cos(car.yaw) * side, uz: -Math.sin(car.yaw) * side, hop: rnd() < 0.5 };
}
/** Même chose mais en choisissant la direction (ux, uz) — utilisé quand un mur bloque un côté. */
export function startDodgeDir(w, ux, uz, rnd = Math.random) { w.rx = { type: 'dodge', t: 0, ux, uz, hop: rnd() < 0.5 }; }

/** La voiture le heurte : il est poussé dans le sens de la marche, tombe, reste étendu, puis se relève. */
export function startFall(w, car, rnd = Math.random) {
  const sg = car.speed >= 0 ? 1 : -1, hx = Math.sin(car.yaw) * sg, hz = Math.cos(car.yaw) * sg;
  const f = carFrame(car, w.px ?? 0, w.pz ?? 0), sd = f.lat >= 0 ? 1 : -1;
  let dx = hx + 0.35 * Math.cos(car.yaw) * sd, dz = hz - 0.35 * Math.sin(car.yaw) * sd; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
  w.rx = { type: 'fall', t: 0, dx, dz, slide: Math.min(2.6, Math.max(0.8, 0.5 + 0.1 * Math.abs(car.speed))), lie: LIE_T[0] + rnd() * (LIE_T[1] - LIE_T[0]) };
}

/** Fait avancer la réaction de dt secondes. Renvoie true si le marcheur peut marcher (aucune réaction en cours, ou retour de l'esquive). */
export function updateReaction(w, dt) {
  const r = w.rx; if (!r) return true;
  r.t += dt;
  if (r.type === 'dodge') {
    const total = DODGE.out + DODGE.hold + DODGE.back;
    if (r.t >= total) { w.rx = null; return true; }
    return r.t >= DODGE.out + DODGE.hold;
  }
  if (r.t >= FALL_T + r.lie + RISE_T) { w.rx = null; return true; }
  return false;
}

/** Décalage (ox, oz, oy), inclinaison tilt (rad) autour de l'axe horizontal (ax, 0, az) ; tout à 0 sans réaction. */
export function reactionPose(w, out = {}) {
  out.ox = out.oz = out.oy = out.tilt = 0; out.ax = 1; out.az = 0; out.down = false;
  const r = w.rx; if (!r) return out;
  if (r.type === 'dodge') {
    const t = r.t, m = t < DODGE.out ? easeOut(t / DODGE.out) : t < DODGE.out + DODGE.hold ? 1 : 1 - smooth((t - DODGE.out - DODGE.hold) / DODGE.back);
    out.ox = r.ux * DODGE.dist * m; out.oz = r.uz * DODGE.dist * m;
    if (r.hop && t < DODGE.out + 0.1) out.oy = Math.sin(Math.PI * Math.min(1, t / (DODGE.out + 0.1))) * DODGE.hop;
    return out;
  }
  const u = Math.min(1, r.t / FALL_T), rise = (r.t - FALL_T - r.lie) / RISE_T;
  const slide = r.slide * easeOut(u);
  out.ox = r.dx * slide; out.oz = r.dz * slide; out.ax = r.dz; out.az = -r.dx; out.down = true;
  if (r.t < FALL_T) { out.tilt = (Math.PI / 2) * smooth(u); out.oy = Math.sin(Math.PI * u) * 0.3; }
  else if (rise <= 0) { out.tilt = Math.PI / 2; out.oy = 0.1; }
  else { out.tilt = (Math.PI / 2) * (1 - smooth(rise)); out.oy = 0.1 * (1 - smooth(rise)); }
  return out;
}

/** Demi-tour sur place (un mur barre la route) : même point, direction inverse, même côté de la piste. */
export function turnBack(w) {
  const t = w.a; w.a = w.b; w.b = t;
  w.s = Math.max(0, w.len - w.s); w.side = -w.side; w.prev = -1; w.pause = 0.3;
}
