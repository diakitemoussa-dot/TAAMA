/* ==========================================================
   DÉTAILS DE FAÇADES — logique pure (testée sous Node : tests/facade-details.test.mjs)
   ----------------------------------------------------------
   Les maisons du jeu sont des volumes simples (murs plats, ouvertures = faces presque noires). Ce module repère, dans les triangles d'un
   groupe de maisons (coordonnées MONDE), où poser les détails de l'architecture de Djenné :
     • arêtes de toit : arête commune à un mur et à un toit → les « toron » (poutres de bois qui dépassent du mur) et les gargouilles ;
     • ouvertures : groupes de triangles sombres d'un même mur → portes et fenêtres (encadrements de bois).
   Entrée : tris = Float32Array de 9 nombres par triangle (3 sommets x, y, z), dark = Uint8Array (1 = face sombre : porte / fenêtre),
            normals = Float32Array de 3 nombres par triangle (normale du triangle, vers l'extérieur).
   Aucune dépendance à three.js.
   ========================================================== */

const QUANT = 0.02;       // m : deux sommets à moins de 2 cm sont le même point

function vkey(x, y, z) { return Math.round(x / QUANT) + ',' + Math.round(y / QUANT) + ',' + Math.round(z / QUANT); }

/** Trie les triangles : mur (normale presque horizontale), toit (normale vers le haut), et indexe sommets / arêtes. */
function index(tris, normals) {
  const n = tris.length / 9, ids = new Map(), vid = new Int32Array(n * 3), kind = new Uint8Array(n);   // kind : 1 mur, 2 toit
  const point = (i, c) => [tris[i * 9 + c * 3], tris[i * 9 + c * 3 + 1], tris[i * 9 + c * 3 + 2]];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const p = point(i, c), k = vkey(p[0], p[1], p[2]);
      let id = ids.get(k); if (id === undefined) { id = ids.size; ids.set(k, id); }
      vid[i * 3 + c] = id;
    }
    const ny = normals[i * 3 + 1];
    kind[i] = Math.abs(ny) < 0.2 ? 1 : (ny > 0.7 ? 2 : 0);
  }
  return { n, vid, kind, point };
}

/**
 * Arêtes de toit : segments horizontaux communs à un mur (non sombre, d'au moins `minWallH` de haut) et à un toit.
 * Renvoie [{ ax, az, bx, bz, y, nx, nz }] : extrémités, hauteur, normale du mur (sortante).
 */
export function findRoofEdges(tris, normals, dark, { minWallH = 1.2, minLen = 1.2 } = {}) {
  const { n, vid, kind, point } = index(tris, normals);
  const edges = new Map();         // "a_b" (a < b) -> { wall: tri | -1, roof: bool, walls: nb de murs, dark: bool }
  for (let i = 0; i < n; i++) {
    if (kind[i] === 0) continue;
    for (let e = 0; e < 3; e++) {
      const a = vid[i * 3 + e], b = vid[i * 3 + (e + 1) % 3], key = a < b ? a + '_' + b : b + '_' + a;
      let rec = edges.get(key); if (!rec) { rec = { wall: -1, roof: false, walls: 0, dark: false, ea: e, eb: (e + 1) % 3 }; edges.set(key, rec); }
      if (kind[i] === 2) rec.roof = true;
      else if (dark[i]) rec.dark = true;
      else { rec.wall = i; rec.walls++; rec.ea = e; rec.eb = (e + 1) % 3; }
    }
  }
  const out = [];
  for (const rec of edges.values()) {
    if (rec.wall < 0) continue;
    if (!rec.roof) {
      // Murs non soudés au toit : bord supérieur libre = arête horizontale d'un seul mur, tout en haut de son triangle, sans ouverture contre elle.
      if (rec.walls !== 1 || rec.dark) continue;
      const w = rec.wall, ya = tris[w * 9 + rec.ea * 3 + 1], yb = tris[w * 9 + rec.eb * 3 + 1];
      const top = Math.max(tris[w * 9 + 1], tris[w * 9 + 4], tris[w * 9 + 7]);
      if (Math.abs(ya - top) > 0.05 || Math.abs(yb - top) > 0.05) continue;
    }
    const i = rec.wall, A = point(i, rec.ea), B = point(i, rec.eb);
    if (Math.abs(A[1] - B[1]) > 0.05) continue;                                    // arête horizontale seulement
    if (Math.hypot(A[0] - B[0], A[2] - B[2]) < minLen) continue;
    const ys = [tris[i * 9 + 1], tris[i * 9 + 4], tris[i * 9 + 7]];
    if (Math.max(...ys) - Math.min(...ys) < minWallH) continue;                    // petit ressaut, pas un vrai mur
    out.push({ ax: A[0], az: A[2], bx: B[0], bz: B[2], y: (A[1] + B[1]) / 2, nx: normals[i * 3], nz: normals[i * 3 + 2], h: Math.max(...ys) - Math.min(...ys) });
  }
  return out;
}

/**
 * Ouvertures : triangles sombres d'un mur, regroupés par sommets communs. Gardés si la taille d'une porte ou d'une fenêtre.
 * Renvoie [{ cx, cy, cz, nx, nz, w, h, bottom, door }] (centre, normale sortante, largeur, hauteur, bas, porte ?).
 */
export function findOpenings(tris, normals, dark, { minW = 0.4, maxW = 2.6, minH = 0.5, maxH = 3.4 } = {}) {
  const { n, vid, kind, point } = index(tris, normals);
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const members = [];
  for (let i = 0; i < n; i++) {
    if (!dark[i] || kind[i] !== 1) continue;
    members.push(i);
    for (let c = 0; c < 3; c++) if (!parent.has(vid[i * 3 + c])) parent.set(vid[i * 3 + c], vid[i * 3 + c]);
    union(vid[i * 3], vid[i * 3 + 1]); union(vid[i * 3 + 1], vid[i * 3 + 2]);
  }
  const groups = new Map();
  for (const i of members) { const r = find(vid[i * 3]); let g = groups.get(r); if (!g) { g = []; groups.set(r, g); } g.push(i); }
  const out = [];
  for (const g of groups.values()) {
    let nx = 0, nz = 0; for (const i of g) { nx += normals[i * 3]; nz += normals[i * 3 + 2]; }
    const nl = Math.hypot(nx, nz); if (nl < 1e-6) continue; nx /= nl; nz /= nl;
    const tx = -nz, tz = nx;                                                       // tangente horizontale du mur
    let smin = Infinity, smax = -Infinity, ymin = Infinity, ymax = -Infinity, sx = 0, sz = 0, cnt = 0;
    for (const i of g) for (let c = 0; c < 3; c++) {
      const p = point(i, c), s = p[0] * tx + p[2] * tz;
      if (s < smin) smin = s; if (s > smax) smax = s; if (p[1] < ymin) ymin = p[1]; if (p[1] > ymax) ymax = p[1];
      sx += p[0]; sz += p[2]; cnt++;
    }
    const w = smax - smin, h = ymax - ymin;
    if (w < minW || w > maxW || h < minH || h > maxH) continue;
    out.push({ cx: sx / cnt, cy: (ymin + ymax) / 2, cz: sz / cnt, nx, nz, w, h, bottom: ymin, door: h >= 1.7 && w <= 1.8 });
  }
  return out;
}

/** Poutres de toron le long d'une arête de toit : positions tous les `step` m, un peu sous le toit, avec une longueur variable (déterministe). */
export function toronAlong(edge, { step = 0.95, drop = 0.42, minProtrude = 0.30, maxProtrude = 0.5 } = {}) {
  const dx = edge.bx - edge.ax, dz = edge.bz - edge.az, L = Math.hypot(dx, dz), out = [];
  const count = Math.max(1, Math.floor(L / step));
  for (let k = 0; k < count; k++) {
    const t = (k + 0.5) / count, x = edge.ax + dx * t, z = edge.az + dz * t;
    const r = Math.abs(Math.sin(x * 12.9898 + z * 78.233)) * 43758.5453 % 1;       // hasard stable lié à la position
    out.push({ x, y: edge.y - drop, z, nx: edge.nx, nz: edge.nz, len: minProtrude + r * (maxProtrude - minProtrude), tilt: (r - 0.5) * 0.12 });
  }
  return out;
}
