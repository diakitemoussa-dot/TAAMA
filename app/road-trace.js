/* ==========================================================
   TRACÉ DES ROUTES — pistes de terre visibles dans la ville
   ----------------------------------------------------------
   Dessine, sur le sol de la maquette, le réseau routier de Djenné (assets/data/routes-djenne-voiture.json : mètres réels autour de la
   Grande Mosquée, déjà filtré pour la voiture) : des PISTES DE TERRE battue (pas de goudron), avec ornières, cailloux et bords qui
   se fondent dans le sable, pour que le joueur voie où passent les rues.
   • Chaque tronçon devient un ruban posé sur le terrain (hauteur lue par rayon sur les maillages Sol_*), sous-découpé tous les ~3 m ;
   • construit PAR CELLULES autour de la caméra (une cellule = un seul maillage), cellules lointaines retirées ;
   • les gués (tronçons dans l'eau, classes 1 et 2) ne sont pas tracés ;
   • la texture de terre est générée par code (aucun fichier), répétée tous les 6 m le long de la piste.
   ?noroads=1 dans l'adresse : désactivé. window.RoadTrace.stats : état.
   ========================================================== */
import * as THREE from 'three';

const M = window.MosqueScene;
const CELL = 60;                                   // m : taille d'une cellule
const WIDTH = 7.6;                                 // m : largeur d'une piste
const STEP = 3;                                    // m : pas des sommets le long d'un tronçon
const LIFT = 0.06;                                 // m : hauteur au-dessus du sol (anti-scintillement, avec polygonOffset)
const REPEAT = 6;                                  // m : longueur d'une répétition de texture
const RADIUS = { low: 150, mid: 230, high: 330 };  // rayon de construction autour de la caméra
const BUDGET_MS = 3;                               // temps de calcul max par image pour construire

const S = { data: null, nodes: null, bins: new Map(), cells: new Map(), job: null, level: 'mid', sols: null, mat: null, t: 0, built: 0, rays: 0, ready: false };
const heightCache = new Map();
let resolveReady = () => {};
const whenReady = new Promise((res) => { resolveReady = res; });                       // true : réseau chargé ; false : indisponible
let segGrid = null;
const SEG_CELL = 40;

/** Vrai si le point (x, z) du jeu est sur une piste (à `margin` m près du bord). Sert à retirer arbres et lampadaires posés sur la chaussée. */
function onRoad(x, z, margin = 0) {
  if (!S.data) return false;
  if (!segGrid) {                                                                         // grille des tronçons (une fois)
    segGrid = new Map();
    S.data.e.forEach(([a, b, cls = 0], ei) => {
      if (cls > 0) return;
      const A = S.nodes[a], B = S.nodes[b], L = Math.hypot(B[0] - A[0], B[1] - A[1]), n = Math.max(1, Math.ceil(L / 15));
      const seen = new Set();
      for (let i = 0; i <= n; i++) {
        const px = A[0] + (B[0] - A[0]) * i / n, pz = A[1] + (B[1] - A[1]) * i / n;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
          const key = (Math.floor(px / SEG_CELL) + dx) + ',' + (Math.floor(pz / SEG_CELL) + dz);
          if (seen.has(key)) continue; seen.add(key);
          let l = segGrid.get(key); if (!l) { l = []; segGrid.set(key, l); } l.push(ei);
        }
      }
    });
  }
  const list = segGrid.get(Math.floor(x / SEG_CELL) + ',' + Math.floor(z / SEG_CELL)); if (!list) return false;
  const lim = WIDTH / 2 + margin;
  for (const ei of list) {
    const [a, b] = S.data.e[ei], A = S.nodes[a], B = S.nodes[b], dx = B[0] - A[0], dz = B[1] - A[1], L2 = dx * dx + dz * dz;
    let t = L2 > 0 ? ((x - A[0]) * dx + (z - A[1]) * dz) / L2 : 0; t = Math.max(0, Math.min(1, t));
    if (Math.hypot(x - (A[0] + dx * t), z - (A[1] + dz * t)) < lim) return true;
  }
  return false;
}
const ray = new THREE.Raycaster(), DOWN = new THREE.Vector3(0, -1, 0), ORI = new THREE.Vector3();

/** Texture de terre battue : ocre, grain, cailloux, deux ornières ; alpha qui s'efface sur les bords (le sable reprend). U = le long de la piste. */
function makeDirtTexture() {
  const W = 256, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const noise = new Float32Array(W * H); for (let i = 0; i < noise.length; i++) noise[i] = rnd();
  const n2 = (x, y) => noise[((y + H) % H) * W + ((x + W) % W)];
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1), edge = Math.min(v, 1 - v) * 2;                              // 0 au bord, 1 au centre
    const fade = Math.min(1, Math.max(0, (edge - 0.0) / 0.42)); const fadeS = fade * fade * (3 - 2 * fade);   // bords très doux : la piste se fond dans le sable
    const rutA = Math.exp(-Math.pow((v - 0.33) / 0.05, 2)), rutB = Math.exp(-Math.pow((v - 0.67) / 0.05, 2));   // deux traces de roues, discrètes
    const verge = Math.exp(-Math.pow((edge - 0.2) / 0.12, 2));                         // bande de bord : poussière claire et brins d'herbe sèche
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      const nn = (n2(x, y) * 0.4 + n2(x >> 2, y >> 2) * 0.35 + n2(x >> 4, y >> 4) * 0.25);   // grain doux, à grande échelle surtout
      let r = 204, gg = 160, b = 112;                                                  // terre sèche ocre clair (plus claire que le sable alentour : la piste se lit)
      const k2 = 0.9 + nn * 0.2 - (rutA + rutB) * 0.07;
      r *= k2; gg *= k2; b *= k2 * 0.97;
      if (verge > 0.15 && n2(x * 7 + 3, y * 5 + 1) > 0.9) { r = r * 0.8 + 70 * 0.2; gg = gg * 0.8 + 100 * 0.2; b = b * 0.85; }   // brins d'herbe sèche au bord
      if (n2(x * 3 + 7, y * 5 + 3) > 0.992) { r *= 0.8; gg *= 0.8; b *= 0.82; }      // rares cailloux
      d[k] = r; d[k + 1] = gg; d[k + 2] = b; d[k + 3] = 255 * fadeS * 0.9;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.name = 'RoadDirt';
  return tex;
}

function groundY(x, z) {
  const key = Math.round(x * 0.66) + ',' + Math.round(z * 0.66);                      // cache à ~1,5 m
  let y = heightCache.get(key);
  if (y !== undefined) return y;
  ORI.set(x, 300, z); ray.set(ORI, DOWN); ray.far = 700; S.rays++;
  const h = ray.intersectObjects(S.sols, false);
  y = h.length ? h[0].point.y : NaN;
  heightCache.set(key, y);
  return y;
}

/** Charge le graphe routier et le passe en repère du jeu (une fois). */
async function loadNetwork() {
  const CM = window.CityMap;
  if (!CM || !CM.realToGame) return false;
  const res = await fetch('assets/data/routes-djenne-voiture.json?v=4'); if (!res.ok) throw new Error('routes HTTP ' + res.status);
  const data = await res.json();
  S.nodes = data.n.map((p) => { const g = CM.realToGame(p[0], p[1]); return [g.x, g.z]; });
  S.data = data;
  for (let i = 0; i < data.e.length; i++) {
    const [a, b, cls = 0] = data.e[i]; if (cls > 0) continue;                         // pas de piste dans l'eau
    const A = S.nodes[a], B = S.nodes[b], L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 0.5 || L > 400) continue;
    const key = Math.floor(A[0] / CELL) + ',' + Math.floor(A[1] / CELL);
    let bin = S.bins.get(key); if (!bin) { bin = []; S.bins.set(key, bin); }
    bin.push(i);
  }
  return true;
}

/** Construit une cellule pas à pas (générateur : rend la main quand le budget de temps est dépassé). */
function* buildCell(key) {
  const list = S.bins.get(key); if (!list || !list.length) return null;
  const pos = [], uv = [], idx = [];
  let t0 = performance.now(), base = 0;
  for (const ei of list) {
    const [a, b] = S.data.e[ei], A = S.nodes[a], B = S.nodes[b];
    const dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, px = -uz, pz = ux;
    const ext = 0.9;                                                                  // petit recouvrement aux extrémités : pas de trou aux jonctions
    const x0 = A[0] - ux * ext, z0 = A[1] - uz * ext, LL = L + 2 * ext, n = Math.max(1, Math.ceil(LL / STEP));
    let last = NaN, prev = -1;
    for (let i = 0; i <= n; i++) {
      const s = (i / n) * LL, cx = x0 + ux * s, cz = z0 + uz * s;
      const yl = groundY(cx + px * WIDTH / 2, cz + pz * WIDTH / 2), yr = groundY(cx - px * WIDTH / 2, cz - pz * WIDTH / 2), yc = groundY(cx, cz);
      const y = [yl, yr, yc].filter((v) => !Number.isNaN(v));
      const yL = Number.isNaN(yl) ? (y.length ? y[0] : last) : yl, yR = Number.isNaN(yr) ? (y.length ? y[0] : last) : yr;
      if (Number.isNaN(yL) || Number.isNaN(yR)) { prev = -1; continue; }              // pas de sol ici : on coupe le ruban
      last = (yL + yR) / 2;
      const u = (ei * 0.37 + s) / REPEAT;
      pos.push(cx + px * WIDTH / 2, yL + LIFT, cz + pz * WIDTH / 2, cx - px * WIDTH / 2, yR + LIFT, cz - pz * WIDTH / 2);
      uv.push(u, 0, u, 1);
      const v0 = base; base += 2;
      if (prev >= 0) idx.push(prev, v0, prev + 1, v0, v0 + 1, prev + 1);       // sens anti-horaire vu d'en haut (face visible vers le ciel)
      prev = v0;
    }
    if (performance.now() - t0 > BUDGET_MS) { yield; t0 = performance.now(); }
  }
  if (!idx.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const nrm = new Float32Array(pos.length); for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setIndex(idx); geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, S.mat);
  mesh.name = 'Piste_' + key; mesh.renderOrder = 1; mesh.receiveShadow = true; mesh.castShadow = false; mesh.raycast = () => {};   // décor : pas de collision
  return mesh;
}

function stream(dt) {
  if (S.job) {                                                                        // une cellule en cours de construction
    const r = S.job.gen.next();
    if (r.done) {
      const mesh = r.value;
      S.cells.set(S.job.key, mesh || null);
      if (mesh) { M.scene.add(mesh); S.built++; }
      S.job = null;
    }
    return;
  }
  S.t += dt; if (S.t < 0.25) return; S.t = 0;
  const cam = M.camera.position, R = RADIUS[S.level] || 230, cx0 = Math.floor(cam.x / CELL), cz0 = Math.floor(cam.z / CELL), span = Math.ceil(R / CELL);
  let best = null, bd = Infinity;
  for (let dx = -span; dx <= span; dx++) for (let dz = -span; dz <= span; dz++) {
    const gx = cx0 + dx, gz = cz0 + dz, key = gx + ',' + gz;
    const d = Math.hypot((gx + 0.5) * CELL - cam.x, (gz + 0.5) * CELL - cam.z);
    if (d > R + CELL * 0.5 || S.cells.has(key) || !S.bins.has(key)) continue;
    if (d < bd) { bd = d; best = key; }
  }
  if (best) S.job = { key: best, gen: buildCell(best) };
  for (const [key, mesh] of S.cells) {                                                // retrait des cellules lointaines
    const [gx, gz] = key.split(',').map(Number);
    if (Math.hypot((gx + 0.5) * CELL - cam.x, (gz + 0.5) * CELL - cam.z) > R + CELL * 3) {
      if (mesh) { M.scene.remove(mesh); mesh.geometry.dispose(); }
      S.cells.delete(key);
    }
  }
}

function install() {
  window.RoadTrace = { get stats() { return { niveau: S.level, cellules: S.cells.size, construites: S.built, rayons: S.rays, pret: S.ready }; }, whenReady, onRoad, get ready() { return S.ready; } };
  if (!M || !M.addFrameHook) { resolveReady(false); return; }
  if (/[?&]noroads=1/.test(location.search)) { resolveReady(false); return; }
  let tries = 0, started = false, loading = false;
  M.addFrameHook((dt) => {
    if (S.ready) { try { stream(dt); } catch (e) { console.error('[Routes]', e); S.ready = false; } return; }
    if (started || ++tries % 30 !== 0 || !M.loaded || !M.newCity) return;
    S.sols = []; M.scene.traverse((o) => { if (o.isMesh && /^Sol_/.test(o.name || '')) S.sols.push(o); });
    if (!S.sols.length || !window.CityMap || loading) return;
    loading = true;
    try { S.level = (window.Quality && window.Quality.level) || 'mid'; } catch (_) { /* palier par défaut */ }
    S.mat = new THREE.MeshStandardMaterial({ map: makeDirtTexture(), transparent: true, roughness: 1, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    loadNetwork().then((ok) => { if (ok) { S.ready = true; started = true; resolveReady(true); console.log(`[Routes] ${S.data.e.length} tronçons, ${S.bins.size} cellules`); } else loading = false; })
      .catch((e) => { console.warn('[Routes] réseau indisponible :', e); started = true; resolveReady(false); });
  });
}
install();
