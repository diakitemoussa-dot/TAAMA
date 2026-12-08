/* ==========================================================
   ITINÉRAIRES DE DJENNÉ — logique pure (sans DOM ni Three.js, testable sous Node)
   Graphe routier : assets/data/routes-djenne-voiture.json = { n: [[est, nord], …], e: [[a, b] ou [a, b, classe], …] } (mètres réels par
   rapport à la Grande Mosquée). Extrait d'OpenStreetMap (Documents\Djenne3D\osm\djenne.osm) PUIS filtré par tools/analyze-roads.mjs :
   ne restent que les tronçons que la voiture du jeu peut vraiment prendre (pas de maison du modèle 3D en travers, pas d'eau profonde, pas
   de pente excessive). `classe` (omise = 0) : 0 route sèche, 1 gué peu profond (< 0,8 m), 2 gué profond (jusqu'à 1,3 m : voiture ralentie).
   Plus court chemin par A*, avec un surcoût pour les gués : on préfère toujours les routes sèches.
   ========================================================== */
export const PLACES = [
  { id: 'mosquee', name: 'Grande Mosquée de Djenné', short: 'Grande Mosquée', e: 0, n: 0, kind: 'mosquee', info: 'Plus grand édifice en banco du monde (UNESCO).' },
  { id: 'marche', name: 'Place devant la mosquée', short: 'Marché', e: 54.8, n: 1.7, kind: 'marche', approx: true, info: 'Face à la mosquée : là où le joueur apparaît pour la première fois dans le jeu (PLAYER_SPAWN de sanctuary-mode.js).' },
  { id: 'ecole', name: 'École FA AID', short: 'École FA AID', e: 715, n: -82, kind: 'ecole', info: 'École du quartier nord-est.' },
  { id: 'barrage', name: 'Barrage du Seuil de Djenné', short: 'Barrage', e: 595, n: 114, kind: 'barrage', info: 'Ouvrage sur le Bani, au nord-est de la ville.' },
  { id: 'tonombo', name: 'Tonombo', short: 'Tonombo', e: 832, n: 172, kind: 'site', info: 'Site archéologique voisin de Djenné.' },
  { id: 'stade', name: 'Stade Koïkoumboro', short: 'Stade', e: 1221, n: 16, kind: 'stade', info: 'Stade de la ville.' },
  { id: 'kaniana', name: 'Kaniana', short: 'Kaniana', e: -1618, n: 816, kind: 'site', info: 'Site archéologique, au nord-ouest.' },
  { id: 'hambarketolo', name: 'Hambarkétolo', short: 'Hambarkétolo', e: 1600, n: -1008, kind: 'site', info: 'Site archéologique, au sud-est.' },
  { id: 'djennodjeno', name: 'Djenné-Djenno', short: 'Djenné-Djenno', e: 1655, n: -1669, kind: 'site', info: 'Plus ancienne ville connue d’Afrique subsaharienne (UNESCO).' },
];

/** Surcoût d'un tronçon (fois sa longueur) selon sa classe d'eau : 0 sec, 1 gué peu profond, 2 gué profond.
 *  Le gué peu profond (< 0,8 m) est praticable par la voiture : on ne le pénalise plus fortement,
 *  sinon le routeur fait de grands détours pour l'éviter et l'itinéraire s'allonge inutilement. */
export const WET_COST = [0, 0.25, 2.0];

/* Bâtiments : grille (cellules de `cell` m, repère réel) des murs de la ville, fournie par assets/data/bati-djenne.json.
   Un tronçon qui traverse une cellule de mur n'est pas praticable : l'itinéraire contourne les bâtiments. */
/* SHORTCUTS = false par défaut : les raccourcis en ligne droite ne connaissent que la grille des murs (4 m) et traversaient donc maisons, arbres, poteaux et autres objets.
   L'itinéraire suit uniquement le graphe routier déjà filtré pour la voiture (tools/analyze-roads.mjs). */
export function createRouter(data, blocked = null, SHORTCUTS = false) {
  const N = data.n, adj = Array.from({ length: N.length }, () => []);
  const WCELL = blocked ? blocked.cell : 4, WALLS = blocked ? blocked.set : null;
  const wallAt = (e, n) => WALLS !== null && WALLS.has(Math.floor(e / WCELL) + "," + Math.floor(n / WCELL));
  /** Ligne droite entre deux points sans mur (les 2 premiers et 2 derniers mètres sont ignorés : on part du bord de la rue). */
  const clearLine = (x0, y0, x1, y1) => {
    if (WALLS === null) return true;
    const L = Math.hypot(x1 - x0, y1 - y0), steps = Math.max(1, Math.ceil(L));
    for (let i = 0; i <= steps; i++) {
      const s = i / steps * L; if (s < 2 || L - s < 2) continue;
      const f = i / steps; if (wallAt(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f)) return false;
    }
    return true;
  };
  const adjFull = Array.from({ length: N.length }, () => []);                 // graphe complet : repli si le graphe sans murs n'atteint pas la destination
  for (const [a, b, cls = 0] of data.e) {
    const d = Math.hypot(N[a][0] - N[b][0], N[a][1] - N[b][1]);
    adjFull[a].push([b, d, cls]); adjFull[b].push([a, d, cls]);
    if (WALLS !== null && !clearLine(N[a][0], N[a][1], N[b][0], N[b][1])) continue;     // tronçon traversant un bâtiment : absent du graphe principal
    adj[a].push([b, d, cls]); adj[b].push([a, d, cls]);
  }
  /* Grille des tronçons (cases de 40 m) : distance d'un point à la route la plus proche, pour n'autoriser un raccourci que là où le terrain est
     proche d'une route (entre deux rues, pas à travers le fleuve ou le désert). */
  const ECELL = 40, egrid = new Map();
  data.e.forEach(([a, b], k) => {
    const L = Math.hypot(N[a][0] - N[b][0], N[a][1] - N[b][1]), st = Math.max(1, Math.ceil(L / 20));
    for (let q = 0; q <= st; q++) {
      const f = q / st, key = Math.floor((N[a][0] + (N[b][0] - N[a][0]) * f) / ECELL) + ',' + Math.floor((N[a][1] + (N[b][1] - N[a][1]) * f) / ECELL);
      let c = egrid.get(key); if (!c) { c = new Set(); egrid.set(key, c); } c.add(k);
    }
  });
  function roadDist(e, n, maxR) {
    let best = Infinity; const r = Math.ceil(maxR / ECELL), cx = Math.floor(e / ECELL), cy = Math.floor(n / ECELL);
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      const c = egrid.get((cx + dx) + ',' + (cy + dy)); if (!c) continue;
      for (const k of c) {
        const [a, b] = data.e[k], ax = N[a][0], ay = N[a][1], vx = N[b][0] - ax, vy = N[b][1] - ay, l2 = vx * vx + vy * vy;
        const t = l2 ? Math.max(0, Math.min(1, ((e - ax) * vx + (n - ay) * vy) / l2)) : 0;
        const d = Math.hypot(e - (ax + vx * t), n - (ay + vy * t)); if (d < best) best = d;
      }
    }
    return best;
  }
  /** Raccourcis : remplace des détours de la route par des lignes droites, tant que la ligne ne traverse aucun bâtiment, reste à moins de
   *  MAX_OFF m d'une route (terrain ouvert entre deux rues) et ne traverse pas de gué. Prend à chaque point le saut le plus lointain. */
  const MAX_OFF = 50, MAX_CUT = 320, MIN_SAVE = 12;
  const wetEdges = data.e.filter((x) => x[2] > 0);                              // gués : un raccourci passe toujours à plus de WET_KEEP m d'un gué (donc du fleuve)
  const WET_KEEP = 60;
  const nearWet = (e, n) => { for (const [a, b] of wetEdges) { const ax = N[a][0], ay = N[a][1], vx = N[b][0] - ax, vy = N[b][1] - ay, l2 = vx * vx + vy * vy, t = l2 ? Math.max(0, Math.min(1, ((e - ax) * vx + (n - ay) * vy) / l2)) : 0; if (Math.hypot(e - (ax + vx * t), n - (ay + vy * t)) < WET_KEEP) return true; } return false; };
  function shorten(pts, wetSeg) {
    const out = [pts[0]], cuts = []; let i = 0;
    const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    while (i < pts.length - 1) {
      let jBest = -1;
      for (let j = Math.min(pts.length - 1, i + 400); j >= i + 2; j--) {
        const rd = cum[j] - cum[i], dd = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
        if (rd - dd < MIN_SAVE || rd - dd < rd * 0.08 || dd > MAX_CUT) continue;
        let wet = false; for (let k = i; k < j; k++) if (wetSeg[k]) { wet = true; break; }
        if (wet || !clearLine(pts[i][0], pts[i][1], pts[j][0], pts[j][1])) continue;
        let ok = true; const st = Math.ceil(dd / 6);
        for (let q = 1; q < st && ok; q++) { const f = q / st; const qe = pts[i][0] + (pts[j][0] - pts[i][0]) * f, qn = pts[i][1] + (pts[j][1] - pts[i][1]) * f; if (roadDist(qe, qn, MAX_OFF + 1) > MAX_OFF || nearWet(qe, qn)) ok = false; }
        if (ok) { jBest = j; break; }
      }
      if (jBest < 0) { out.push(pts[i + 1]); i++; }
      else { cuts.push({ from: pts[i], to: pts[jBest], save: Math.round((cum[jBest] - cum[i]) - Math.hypot(pts[jBest][0] - pts[i][0], pts[jBest][1] - pts[i][1])), idx: out.length - 1 }); out.push(pts[jBest]); i = jBest; }
    }
    return { pts: out, cuts };
  }
  // grille pour trouver le nœud le plus proche
  const CELL = 120, grid = new Map();
  N.forEach((p, i) => { const k = Math.floor(p[0] / CELL) + ',' + Math.floor(p[1] / CELL); let cell = grid.get(k); if (!cell) { cell = []; grid.set(k, cell); } cell.push(i); });
  function nearest(e, n, maxR = 1000) {
    let best = -1, bd = Infinity;
    const r = Math.ceil(maxR / CELL), cx = Math.floor(e / CELL), cy = Math.floor(n / CELL);
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      const l = grid.get((cx + dx) + ',' + (cy + dy)); if (!l) continue;
      for (const i of l) { if (!adj[i].length) continue; const d = Math.hypot(N[i][0] - e, N[i][1] - n); if (d < bd) { bd = d; best = i; } }
    }
    return best < 0 ? null : { i: best, d: bd };
  }
  /** Tous les nœuds routiers à moins de R mètres : le départ peut être n'importe lequel d'entre eux (on prend le meilleur, vers la destination). */
  function near(e, n, R) {
    const out = [], r = Math.ceil(R / CELL), cx = Math.floor(e / CELL), cy = Math.floor(n / CELL);
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      const l = grid.get((cx + dx) + ',' + (cy + dy)); if (!l) continue;
      for (const i of l) { if (!adj[i].length) continue; const d = Math.hypot(N[i][0] - e, N[i][1] - n); if (d <= R) out.push({ i, d }); }
    }
    return out;
  }
  /** itinéraire { pts: [[e, n], …], length, roads, wet, deep } ; wet = mètres dans l'eau (gués), deep = dont gué profond ; ligne droite si le réseau n'est pas joignable. */
  function route(fe, fn, te, tn) {
    let C = near(fe, fn, 60).filter((c) => clearLine(fe, fn, N[c.i][0], N[c.i][1]));   // départ : accès routiers proches SANS mur entre la voiture et l'accès
    if (!C.length) { const A0 = nearest(fe, fn); C = A0 ? [A0] : []; }
    let B = nearest(te, tn);
    const endOk = near(te, tn, 60).filter((c) => clearLine(N[c.i][0], N[c.i][1], te, tn)).sort((x, y) => x.d - y.d)[0];
    if (endOk) B = endOk;
    const straight = () => ({ pts: [[fe, fn], [te, tn]], length: Math.hypot(te - fe, tn - fn), roads: false, wet: 0, deep: 0 });
    if (!C.length || !B) return straight();
    const h = (i) => Math.hypot(N[i][0] - N[B.i][0], N[i][1] - N[B.i][1]);
    const search = (G) => {
    const g = new Float64Array(N.length).fill(Infinity), prev = new Int32Array(N.length).fill(-1), done = new Uint8Array(N.length);
    const prevCls = new Uint8Array(N.length), prevLen = new Float64Array(N.length);
    const heap = [];
    const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const t = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let m = i; const a = 2 * i + 1, b = a + 1; if (a < heap.length && heap[a][0] < heap[m][0]) m = a; if (b < heap.length && heap[b][0] < heap[m][0]) m = b; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return t; };
    for (const c of C) { if (c.d < g[c.i]) { g[c.i] = c.d; push([c.d + h(c.i), c.i]); } }
    while (heap.length) {
      const [, u] = pop(); if (done[u]) continue; done[u] = 1;
      if (u === B.i) break;
      for (const [v, d, c] of G[u]) { const ng = g[u] + d * (1 + WET_COST[c]); if (ng < g[v]) { g[v] = ng; prev[v] = u; prevCls[v] = c; prevLen[v] = d; push([ng + h(v), v]); } }
    }
    if (!isFinite(g[B.i])) return null;
    const ids = [], wcls = []; let wet = 0, deep = 0;
    for (let i = B.i; i !== -1; i = prev[i]) { ids.push(i); wcls.push(prev[i] !== -1 ? prevCls[i] : 0); if (prev[i] !== -1 && prevCls[i] > 0) { wet += prevLen[i]; if (prevCls[i] === 2) deep += prevLen[i]; } }
    ids.reverse(); wcls.reverse();
    let pts = [[fe, fn], ...ids.map((i) => N[i]), [te, tn]];
    const wetSeg = [false, ...wcls.slice(1).map((c) => c > 0), false];            // segment k : pts[k] → pts[k+1] (le 1er et le dernier sont les raccords départ / arrivée)
    let length = 0; for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const base = length;
    let shortcuts = [];
    if (SHORTCUTS) { const sh = shorten(pts, wetSeg); pts = sh.pts; shortcuts = sh.cuts; length = 0; for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); }
    return { pts, length, roads: true, wet, deep, shortcuts, roadLength: base };
    };
    return search(adj) || search(adjFull) || straight();
  }
  return { route, nearest, nodes: N.length };
}

export function formatDistance(m) { return m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(m / 10) * 10 + ' m'; }
export function etaMinutes(m, speed) { return Math.max(1, Math.round(m / speed / 60)); }

/** Longueurs cumulées d'une ligne brisée [[e,n],…] : { cum: [0, d1, …], total }. */
function cumsum(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { cum, total: cum[cum.length - 1] || 0 };
}

/**
 * Cherche des raccourcis sur un itinéraire : pour chaque paire de points (i, j)
 * de la ligne (j > i), compare la distance par la route (cum[j] - cum[i]) à la
 * distance en ligne droite (« à travers »). Retourne les coupes qui ferait gagner
 * au moins `minSave` mètres et `minPct` % par rapport à la route.
 *
 * @param {Array<[number,number]>} pts - points de l'itinéraire (répère {e, n} en mètres)
 * @param {Object} opts - { minSave (m), minPct (%), maxStep (m, ignore les sauts < maxStep) }
 * @returns {Array<{i, j, from, to, routeDist, directDist, save, pct}>} trié par économie décroissante
 */
export function findShortcuts(pts, opts = {}) {
  const { minSave = 25, minPct = 25, maxStep = 6 } = opts;
  if (!pts || pts.length < 3) return [];
  const { cum } = cumsum(pts);
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    for (let j = i + 2; j < pts.length; j++) {                    // au moins un sommet entre i et j
      const routeDist = cum[j] - cum[i];
      if (routeDist < maxStep) continue;
      const directDist = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
      const save = routeDist - directDist;
      const pct = routeDist > 0 ? (save / routeDist) * 100 : 0;
      if (save >= minSave && pct >= minPct && directDist < routeDist) {
        out.push({ i, j, from: pts[i], to: pts[j], routeDist: Math.round(routeDist), directDist: Math.round(directDist), save: Math.round(save), pct: Math.round(pct) });
      }
    }
  }
  out.sort((a, b) => b.save - a.save || b.pct - a.pct);
  return out;
}
