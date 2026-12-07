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
