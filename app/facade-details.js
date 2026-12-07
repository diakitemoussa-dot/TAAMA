/* ==========================================================
   DÉTAILS DE FAÇADES — toron, encadrements de portes et de fenêtres, gargouilles, sur TOUTE la ville
   ----------------------------------------------------------
   Les maisons du modèle (`Bat_*`) sont des volumes simples. Ce module leur ajoute, en 3D réelle, l'architecture de Djenné :
     • toron : poutres de bois qui dépassent du haut des murs, de longueurs variées ;
     • gargouilles : gouttières en bois qui sortent du toit ;
     • portes : encadrement, linteau, seuil et battant de bois (quelques-unes peintes, bleu-vert) ;
     • fenêtres : encadrement, appui et grille de bois.
   Construit AUTOUR DU JOUEUR, où qu'il soit (cellules de CELL m) : la ville entière est couverte, mais seules les cellules proches existent.
   Quand le joueur s'éloigne, elles sont retirées. Une cellule = un seul InstancedMesh (un appel de dessin).
   Palier « low » : désactivé. ?nofacade=1 : désactivé (comparaison). Logique de repérage : app/facade-details-core.js (testée).
   ========================================================== */
import * as THREE from 'three';
import { findRoofEdges, findOpenings, toronAlong } from './facade-details-core.js?v=3';

const CELL = 40;                                   // m : taille d'une cellule
const PRESET = { mid: { radius: 90, cap: 2400 }, high: { radius: 130, cap: 4200 } };   // rayon de construction autour du joueur, instances max par cellule
const SCAN_CHUNK = 4000, SCAN_MS = 14;             // indexation : par tranches de 4 000 triangles, 14 ms de calcul max par image
const BUILD_MS = 7;                                // construction des cellules : 7 ms de calcul max par image (les plus proches d'abord)
const DAY_PANE = new THREE.Color(0.1, 0.07, 0.045), NIGHT_PANE = new THREE.Color(1.0, 0.76, 0.42);   // vitre : sombre le jour, ambrée la nuit
const WOOD = [new THREE.Color(0x4a3322), new THREE.Color(0x5b4029), new THREE.Color(0x3b281a), new THREE.Color(0x6a4a30)];
const CLAY = [new THREE.Color(0xd3b78f), new THREE.Color(0xdcc29b), new THREE.Color(0xc8ab83)];   // terre : contreforts, corniches, encadrements
const PAINTED = [new THREE.Color(0x2f6f78), new THREE.Color(0x3b7d6a), new THREE.Color(0x35566e)];   // volets peints (bleu-vert, comme à Djenné)
const DOORS = [new THREE.Color(0x7a3b34), new THREE.Color(0x2f6b3f), new THREE.Color(0x6b6f72), new THREE.Color(0x5b3a26), new THREE.Color(0x3b7d6a)];   // grands vantaux des photos : rouge brique, vert, tôle grise, bois
const SHUTTER = [new THREE.Color(0x3d7a4a), new THREE.Color(0x2f6f78), new THREE.Color(0x4a3322)];   // petits volets : surtout verts
const MOSQUE_NODES = /^(Mosquee|Minarets|Poteaux|Torons_Externes|Canaris|Piliers|Porte_Principale|Tapis_Priere)/i;   // jamais de détails sur la Grande Mosquée

const M = typeof window !== 'undefined' ? window.MosqueScene : null;
const S = { mosque: null, cones: null, known: new Set(), disc: 0, sig: '', on: false, level: 'mid', bats: [], bins: new Map(), cells: new Map(), cellGen: new Map(), gen: 0, busy: false, scan: null, indexed: false, geo: null, mat: null, t: 0, built: 0, instances: 0 };

// Boîte unitaire à pivot au centre, sans la face collée au mur (jamais vue). BoxGeometry : faces dans l'ordre +x, -x, +y, -y, +z, -z (6 indices chacune) → on retire la face -z (indices 30..35), côté mur
function boxNoBack() {
  const g = new THREE.BoxGeometry(1, 1, 1), idx = Array.from(g.index.array);
  g.setIndex(idx.filter((_, i) => i < 30 || i >= 36)); return g;
}

/** Zone de la Grande Mosquée (x/z monde) : on n'y pose AUCUN détail. Boîte des nœuds de la mosquée + marge, et au moins ±48 m autour du centre. */
function computeMosqueBox() {
  const T = M.viewTarget, box = new THREE.Box3(); let x0 = T.x - 48, x1 = T.x + 48, z0 = T.z - 48, z1 = T.z + 48;
  M.scene.traverse((o) => { if (o.isMesh && MOSQUE_NODES.test(o.name || '') && !/^Bat_/i.test(o.name)) box.expandByObject(o); });
  if (!box.isEmpty() && box.getSize(new THREE.Vector3()).length() < 260) { x0 = Math.min(x0, box.min.x - 5); x1 = Math.max(x1, box.max.x + 5); z0 = Math.min(z0, box.min.z - 5); z1 = Math.max(z1, box.max.z + 5); }
  S.mosque = { x0, x1, z0, z1 };
}
function inMosque(x, z) { const m = S.mosque; return !!m && x >= m.x0 && x <= m.x1 && z >= m.z0 && z <= m.z1; }

// Pointe d'acrotère : pyramide à 4 faces de 1 x 1 x 1 (base centrée en y = 0, sommet en y = 1), pivot au pied
function pinnacleGeo() { const g = new THREE.ConeGeometry(0.5, 1, 4, 1); g.translate(0, 0.5, 0); g.rotateY(Math.PI / 4); return g; }

function readLevel() { try { return (window.Quality && window.Quality.level) || 'mid'; } catch (_) { return 'mid'; } }

/* ---------- 1. indexation : chaque triangle de mur / de toit est rangé dans sa cellule (une fois, par tranches) ---------- */
// Bâtiments qui reçoivent des détails : maisons de la ville, maison de Tapama (murs de terre), maison de terre, tombe.
// (Jamais la Grande Mosquée ni son enceinte : zone exclue par computeMosqueBox, aucun détail dedans (modèle à part, déjà détaillé) ; pas le barrage, ni le mobilier, ni les livres.)
const FACADE = /^(Bat_(m?\d+_m?\d+|Terre_pisee|Terre_claire|Blanc)|Maison_Terre|TD_Murs)/i;
/** Bâtiments à part, jamais détaillés : la bibliothèque (maison de terre, userData.maison) et le laboratoire de Tapama (groupe « MaisonTapama », userData.labo). */
function isExcluded(o) {
  if (/^Maison_Terre/i.test(o.name || '') || (o.userData && (o.userData.maison || o.userData.labo))) return true;
  for (let p = o.parent; p; p = p.parent) if (p.name === 'MaisonTapama' || p.name === 'MaisonTerre') return true;
  return false;
}
/** Cherche les bâtiments pas encore indexés (certains arrivent plus tard : maison de Tapama, tombe…). Lance l'indexation si besoin. */
function shown(o) { for (let p = o; p; p = p.parent) { if (!p.visible) return false; if (p === M.scene) return true; } return false; }   // visible ET dans la scène
function dropCell(mesh) { M.scene.remove(mesh); S.instances -= mesh.count; mesh.dispose(); const g = mesh.userData.glow; if (g) { M.scene.remove(g); g.dispose(); } const cn = mesh.userData.cones; if (cn) { M.scene.remove(cn); cn.dispose(); } }
function clearCells() { S.gen = (S.gen || 0) + 1; S.busy = true; }   // pas d'effacement : chaque cellule est reconstruite puis remplace l'ancienne d'un coup (aucun clignotement)
function discover() {
  if (S.scan) return;
  const fresh = [];
  M.scene.traverse((o) => { if (o.isMesh && !S.known.has(o) && FACADE.test(o.name || '') && !isExcluded(o) && o.geometry && o.geometry.attributes.normal && o.geometry.attributes.position) { S.known.add(o); fresh.push(o); } });
  if (!fresh.length) return;
  const from = S.bats.length;
  fresh.forEach((o) => { o.updateWorldMatrix(true, false); S.bats.push(o); });
  S.scan = { m: from, t: 0 }; S.indexed = false;
}
const _ny = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3(), _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3();

/** Sommets MONDE, normale (orientée comme la normale du modèle) et drapeau « sombre » du triangle t du maillage o. Renvoie false si dégénéré. */
function readTri(o, t, out) {
  const g = o.geometry, p = g.attributes.position, nrm = g.attributes.normal, col = g.attributes.color, idx = g.index, me = o.matrixWorld;
  const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
  _a.fromBufferAttribute(p, i0).applyMatrix4(me); _b.fromBufferAttribute(p, i1).applyMatrix4(me); _c.fromBufferAttribute(p, i2).applyMatrix4(me);
  _e1.subVectors(_b, _a); _e2.subVectors(_c, _a); _n.crossVectors(_e1, _e2);
  const l = _n.length(); if (l < 1e-6) return false;
  _n.divideScalar(l);
  const ny = _ny.fromBufferAttribute(nrm, i0).transformDirection(me);          // orientation du modèle
  if (_n.dot(ny) < 0) _n.negate();
  out.v[0] = _a.x; out.v[1] = _a.y; out.v[2] = _a.z; out.v[3] = _b.x; out.v[4] = _b.y; out.v[5] = _b.z; out.v[6] = _c.x; out.v[7] = _c.y; out.v[8] = _c.z;
  out.n[0] = _n.x; out.n[1] = _n.y; out.n[2] = _n.z;
  out.dark = col ? (Math.max(col.getX(i0), col.getY(i0), col.getZ(i0)) < 0.075 ? 1 : 0) : 0;
  return true;
}

function scanStep() {
  const sc = S.scan, tmp = { v: new Float32Array(9), n: new Float32Array(3), dark: 0 };
  const t0 = performance.now();
  let budget = SCAN_CHUNK;
  while (sc.m < S.bats.length && performance.now() - t0 < SCAN_MS) {
    budget = SCAN_CHUNK;
    const o = S.bats[sc.m], idx = o.geometry.index, total = idx ? idx.count / 3 : o.geometry.attributes.position.count / 3;
    while (budget > 0 && sc.t < total) {
      budget--; const t = sc.t++;
      if (!readTri(o, t, tmp)) continue;
      const ny = tmp.n[1]; if (!(Math.abs(ny) < 0.2 || ny > 0.7)) continue;                     // seulement murs et toits
      const cx = (tmp.v[0] + tmp.v[3] + tmp.v[6]) / 3, cz = (tmp.v[2] + tmp.v[5] + tmp.v[8]) / 3;
      const key = Math.floor(cx / CELL) + ',' + Math.floor(cz / CELL);
      let bin = S.bins.get(key); if (!bin) { bin = []; S.bins.set(key, bin); }
      bin.push(sc.m, t);
    }
    if (sc.t >= total) { sc.m++; sc.t = 0; }
  }
  if (sc.m >= S.bats.length) { S.indexed = true; S.scan = null; clearCells(); console.log(`[Façades] ${S.bats.length} bâtiments, ${S.bins.size} cellules indexées`); }
}

/* ---------- 2. construction d'une cellule ---------- */
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const _col = new THREE.Color();
function hash(x, z) { const h = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return h - Math.floor(h); }

function buildCell(key) {
  const refs = S.bins.get(key); if (!refs || !refs.length) return null;
  const n = refs.length / 2, tris = new Float32Array(n * 9), normals = new Float32Array(n * 3), dark = new Uint8Array(n), tmp = { v: new Float32Array(9), n: new Float32Array(3), dark: 0 };
  let k = 0; const vis = new Map(); for (let i = 0; i < n; i++) { const o = S.bats[refs[i * 2]]; if (!vis.has(o)) vis.set(o, shown(o)); }
  for (let i = 0; i < n; i++) {
    const bo = S.bats[refs[i * 2]]; if (!vis.get(bo) && vis.get(bo) !== undefined) continue;
    if (!readTri(bo, refs[i * 2 + 1], tmp)) continue;
    if (inMosque((tmp.v[0] + tmp.v[3] + tmp.v[6]) / 3, (tmp.v[2] + tmp.v[5] + tmp.v[8]) / 3)) continue;   // Grande Mosquée : rien
    tris.set(tmp.v, k * 9); normals.set(tmp.n, k * 3); dark[k] = tmp.dark; k++;
  }
  const T = tris.subarray(0, k * 9), N = normals.subarray(0, k * 3), D = dark.subarray(0, k);
  const pieces = [], glow = [], cones = [];   // cones : pointes d'acrotères { x, y, z, sx, sy, sz, color }     // { x, y, z, yaw, sx, sy, sz, color } ; vitres lumineuses de nuit
  const add = (cx, cy, cz, nx, nz, sx, sy, sz, color, tilt = 0) => pieces.push({ x: cx, y: cy, z: cz, yaw: Math.atan2(nx, nz), sx, sy, sz, color, tilt });

  for (const e of findRoofEdges(T, N, D)) {
    for (const b of toronAlong(e)) {
      const half = b.len / 2 - 0.05;
      add(b.x + b.nx * half, b.y, b.z + b.nz * half, b.nx, b.nz, 0.13, 0.13, b.len + 0.05, WOOD[(Math.abs(Math.floor(b.x * 7 + b.z * 3)) % WOOD.length)], b.tilt);
    }
    // --- architecture en terre le long de l'arête : corniche, acrotères, contreforts, soubassement ---
    const L = Math.hypot(e.bx - e.ax, e.bz - e.az), ux = (e.bx - e.ax) / L, uz = (e.bz - e.az) / L, wallH = Math.min(Math.max(e.h, 1.5), 7);
    const along = (t, off) => [e.ax + ux * t + e.nx * off, e.az + uz * t + e.nz * off];
    const clay = CLAY[(Math.abs(Math.floor(e.ax * 3 + e.az * 5))) % CLAY.length];
    let c = along(L / 2, 0.1); add(c[0], e.y - 0.08, c[1], e.nx, e.nz, L, 0.18, 0.24, clay);                 // corniche sous le toit
    c = along(L / 2, 0.02); add(c[0], e.y + 0.14, c[1], e.nx, e.nz, L, 0.3, 0.16, clay);                     // lèvre du parapet
    c = along(L / 2, 0.08); add(c[0], e.y - wallH + 0.16, c[1], e.nx, e.nz, L, 0.32, 0.2, clay);            // soubassement
    // contreforts : seulement sur les grands murs (comme sur les photos : maisons à étage, bâtiments publics) ; les petites maisons ont un mur lisse
    const big = wallH >= 3.4 && L >= 5, step = 3.6, nb = Math.max(2, Math.round(L / step));
    if (big) for (let k = 0; k <= nb; k++) {
      const t = Math.min(L - 0.2, Math.max(0.2, (L * k) / nb));
      c = along(t, 0.16); add(c[0], e.y - wallH / 2, c[1], e.nx, e.nz, 0.42, wallH, 0.32, clay);                // contrefort
      c = along(t, 0.16); add(c[0], e.y - 0.02, c[1], e.nx, e.nz, 0.54, 0.16, 0.42, clay);                    // chapiteau
      c = along(t, 0.0); add(c[0], e.y + 0.34, c[1], e.nx, e.nz, 0.4, 0.34, 0.4, clay);                       // acrotère (base)
      cones.push({ x: c[0], y: e.y + 0.51, z: c[1], sx: 0.34, sy: 0.7, sz: 0.34, color: clay });              // acrotère (pointe conique haute)
    }
    // rangée de petites pointes « en doigts » entre les contreforts (parapet des photos), un mur sur deux ; le mur lisse garde le parapet nu
    if (hash(e.ax * 1.7, e.az * 2.9) < (big ? 0.85 : 0.45)) {
      const m = Math.max(2, Math.floor(L / 0.85));
      for (let k = 0; k < m; k++) {
        const t = ((k + 0.5) * L) / m; c = along(t, 0.0);
        const hh = 0.34 + hash(c[0] * 3.1, c[1] * 1.3) * 0.16;
        add(c[0], e.y + 0.1, c[1], e.nx, e.nz, 0.3, 0.2, 0.3, clay);                                             // merlon (socle)
        cones.push({ x: c[0], y: e.y + 0.2, z: c[1], sx: 0.28, sy: hh, sz: 0.28, color: clay });
      }
    }
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;                                           // gargouille au milieu de l'arête
    add(mx + e.nx * 0.22, e.y - 0.1, mz + e.nz * 0.22, e.nx, e.nz, 0.16, 0.1, 0.55, WOOD[2], -0.18);
  }
  for (const o of findOpenings(T, N, D)) {
    const tx = -o.nz, tz = o.nx, top = o.cy + o.h / 2, bottom = o.cy - o.h / 2;
    const at = (s, y, off) => [o.cx + tx * s + o.nx * off, y, o.cz + tz * s + o.nz * off];
    const wood = WOOD[(Math.abs(Math.floor(o.cx * 5 + o.cz * 11)) % WOOD.length)];
    const piece = (s, y, off, sx, sy, sz, color) => { const p = at(s, y, off); add(p[0], p[1], p[2], o.nx, o.nz, sx, sy, sz, color); };
    const surround = CLAY[(Math.abs(Math.floor(o.cx * 2 + o.cz * 7))) % CLAY.length];
    piece(0, o.cy + (o.door ? 0.1 : 0), 0.02, o.w + (o.door ? 0.55 : 0.5), o.h + (o.door ? 0.3 : 0.45), 0.06, surround);   // cadre en terre
    if (o.door) {                                                                                  // portail en saillie (photos) : deux pilastres hauts + corniche
      for (const sgn of [-1, 1]) {
        piece(sgn * (o.w / 2 + 0.34), o.cy + 0.35, 0.14, 0.44, o.h + 0.9, 0.3, surround);
        const q = at(sgn * (o.w / 2 + 0.34), top + 0.82, 0.14); cones.push({ x: q[0], y: q[1], z: q[2], sx: 0.36, sy: 0.55, sz: 0.36, color: surround });   // pointe du pilastre
      }
      piece(0, top + 0.3, 0.16, o.w + 1.2, 0.22, 0.34, surround);                                  // linteau épais
      piece(0, top + 0.5, 0.1, o.w + 0.9, 0.16, 0.26, surround);                                   // corniche
    }
    else {
      const leaf = hash(o.cz, o.cx) < 0.55 ? SHUTTER[Math.floor(hash(o.cx, o.cz) * SHUTTER.length)] : wood;
      piece(-(o.w / 2 + 0.3), o.cy, 0.05, 0.34, o.h + 0.05, 0.04, leaf); piece((o.w / 2 + 0.3), o.cy, 0.05, 0.34, o.h + 0.05, 0.04, leaf);   // volets
    }
    piece(-(o.w / 2 + 0.05), o.cy, 0.05, 0.1, o.h + 0.12, 0.12, wood);                              // montants
    piece((o.w / 2 + 0.05), o.cy, 0.05, 0.1, o.h + 0.12, 0.12, wood);
    piece(0, top + 0.07, 0.07, o.w + 0.4, 0.14, 0.16, wood);                                        // linteau
    if (o.door) {
      piece(0, o.cy, 0.03, o.w - 0.02, o.h - 0.04, 0.05, DOORS[Math.floor(hash(o.cz, o.cx) * DOORS.length)]);   // battant : rouge brique, vert, tôle grise ou bois
      piece(0, bottom + 0.04, 0.15, o.w + 0.25, 0.08, 0.3, WOOD[2]);                                // seuil
    } else {
      piece(0, bottom - 0.04, 0.1, o.w + 0.3, 0.08, 0.2, wood);                                     // appui
      piece(0, o.cy, 0.1, o.w, 0.05, 0.05, wood); piece(0, o.cy, 0.1, 0.05, o.h, 0.05, wood);        // grille en croix (devant la vitre)
      const gp = at(0, o.cy, 0.085); glow.push({ x: gp[0], y: gp[1], z: gp[2], yaw: Math.atan2(o.nx, o.nz), sx: o.w * 0.9, sy: o.h * 0.9, sz: 0.02, k: hash(o.cx * 1.3, o.cz * 0.7) < 0.35 ? 0.1 : 0.78 + hash(o.cz, o.cx) * 0.22 });   // ~65 % éclairées, les autres restent sombres   // vitre : s'allume la nuit (posée à 8 cm : à 1 cm elle restait ENFOUIE dans le mur et ne s'allumait jamais)
    }
  }
  if (!pieces.length) return null;
  const cap = PRESET[S.level].cap, count = Math.min(pieces.length, cap);
  const mesh = new THREE.InstancedMesh(S.geo, S.mat, count);
  for (let i = 0; i < count; i++) {
    const p = pieces[i];
    _p.set(p.x, p.y, p.z); _q.setFromAxisAngle(_up, p.yaw); if (p.tilt) _q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), p.tilt));
    _s.set(p.sx, p.sy, p.sz); _m.compose(_p, _q, _s); mesh.setMatrixAt(i, _m);
    mesh.setColorAt(i, _col.copy(p.color).multiplyScalar(0.88 + hash(p.x * 1.7, p.z * 2.3) * 0.24));
  }
  mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = S.level === 'high'; mesh.receiveShadow = true; mesh.raycast = () => {};            // décor : ni ombres portées, ni collision, ni clic
  mesh.name = 'FacadeDetails_' + key;
  if (cones.length) {                                                                      // pointes coniques : un 2e maillage (pyramides à 4 faces)
    const cm = new THREE.InstancedMesh(S.cones, S.mat, cones.length);
    cones.forEach((w, i) => { _p.set(w.x, w.y, w.z); _q.identity(); _s.set(w.sx, w.sy, w.sz); _m.compose(_p, _q, _s); cm.setMatrixAt(i, _m); cm.setColorAt(i, _col.copy(w.color).multiplyScalar(0.92 + hash(w.x * 1.7, w.z * 2.3) * 0.16)); });
    cm.instanceMatrix.needsUpdate = true; if (cm.instanceColor) cm.instanceColor.needsUpdate = true;
    cm.computeBoundingSphere(); cm.castShadow = false; cm.receiveShadow = true; cm.raycast = () => {}; cm.name = 'FacadeCones_' + key;
    mesh.userData.cones = cm; M.scene.add(cm);
  }
  if (glow.length) {                                                                       // vitres : un 2e maillage, matériau qui s'allume avec la nuit (comme les fenêtres de la ville)
    const gm = new THREE.InstancedMesh(S.geo, S.glowMat, glow.length);
    glow.forEach((w, i) => {
      _p.set(w.x, w.y, w.z); _q.setFromAxisAngle(_up, w.yaw); _s.set(w.sx, w.sy, w.sz); _m.compose(_p, _q, _s); gm.setMatrixAt(i, _m);
      gm.setColorAt(i, _col.setRGB(w.k, w.k, w.k));
    });
    gm.instanceMatrix.needsUpdate = true; if (gm.instanceColor) gm.instanceColor.needsUpdate = true;
    gm.computeBoundingSphere(); gm.castShadow = false; gm.receiveShadow = false; gm.raycast = () => {}; gm.name = 'FacadeGlow_' + key;
    mesh.userData.glow = gm; M.scene.add(gm);
  }
  return mesh;
}

/* ---------- 3. cellules autour du joueur : on construit les proches, on retire les lointaines ---------- */
function stream() {
  const cam = M.camera.position, R = PRESET[S.level].radius, cx0 = Math.floor(cam.x / CELL), cz0 = Math.floor(cam.z / CELL), span = Math.ceil(R / CELL);
  const wanted = [];
  for (let dx = -span; dx <= span; dx++) for (let dz = -span; dz <= span; dz++) {
    const gx = cx0 + dx, gz = cz0 + dz, d = Math.hypot((gx + 0.5) * CELL - cam.x, (gz + 0.5) * CELL - cam.z);
    if (d <= R + CELL * 0.5) wanted.push([gx + ',' + gz, d]);
  }
  wanted.sort((a, b) => a[1] - b[1]);
  const t0 = performance.now(); let pending = false;
  for (const [key] of wanted) {
    if (S.cells.has(key) && S.cellGen.get(key) === (S.gen || 0)) continue;
    if (performance.now() - t0 > BUILD_MS) { pending = true; break; }                       // budget de l'image épuisé : la suite à l'image suivante
    const mesh = buildCell(key), old = S.cells.get(key);
    S.cells.set(key, mesh); S.cellGen.set(key, S.gen || 0);                                  // null = cellule sans détail (on ne la recalcule pas)
    if (mesh) { M.scene.add(mesh); S.instances += mesh.count; S.built++; }
    if (old) dropCell(old);                                                                 // l'ancienne version part seulement quand la nouvelle est là
  }
  for (const [key, mesh] of S.cells) {                                                      // retrait des cellules lointaines
    const [gx, gz] = key.split(',').map(Number);
    if (Math.hypot((gx + 0.5) * CELL - cam.x, (gz + 0.5) * CELL - cam.z) > R + CELL * 3) {
      if (mesh) dropCell(mesh);
      S.cells.delete(key); S.cellGen.delete(key);
    }
  }
  return pending;
}

function tick(dt) {
  if (S.glowMat) S.glowMat.color.copy(DAY_PANE).lerp(NIGHT_PANE, (window.TAAMA_WIN_NIGHT && window.TAAMA_WIN_NIGHT.value) || 0);   // niveau de nuit partagé (city-lights.js)
  if (S.scan) { scanStep(); return; }
  S.disc += dt; if (S.disc > 3) { S.disc = 0; discover(); if (S.scan) return; }      // nouveaux bâtiments chargés plus tard
  if (!S.indexed) return;
  if (S.disc === 0) { const sig = S.bats.map((o) => (shown(o) ? 1 : 0)).join(''); if (sig !== S.sig) { S.sig = sig; clearCells(); } }   // un bâtiment apparaît / disparaît : on reconstruit
  S.t += dt; if (!S.busy && S.t < 0.4) return; S.t = 0;                                  // tant qu'il reste des cellules à construire : à chaque image
  try { S.busy = stream(); } catch (e) { console.error('[Façades]', e); S.on = false; }
}

function install() {
  if (!M || !M.scene || !M.addFrameHook) return;
  if (/[?&]nofacade=1/.test(location.search)) return;
  let tries = 0, started = false;
  M.addFrameHook((dt) => {
    if (started) { tick(dt); return; }
    if (++tries % 5 !== 0 || !M.loaded || !M.newCity) return;
    S.level = readLevel();
    if (!PRESET[S.level]) { started = true; console.log('[Façades] désactivé (palier ' + S.level + ')'); return; }
    S.geo = boxNoBack(); S.cones = pinnacleGeo(); computeMosqueBox();
    S.mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
    S.glowMat = new THREE.MeshBasicMaterial({ color: DAY_PANE.clone() });
    discover();
    if (!S.scan) return;                                                                    // pas encore de bâtiments : on réessaie
    started = true; S.on = true;
  });
  window.FacadeDetails = { get stats() { return { niveau: S.level, indexees: S.bins.size, cellules: S.cells.size, construites: S.built, instances: S.instances }; } };
}
install();
