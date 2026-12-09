/* ==========================================================
   PIROGUES DU FLEUVE — passeurs qui font traverser le joueur (aucun modèle 3D : tout est modélisé par le code)
   ----------------------------------------------------------
   • Deux traversées du fleuve (les plus longues portions d'eau continues sur deux lignes est-ouest près de la ville). À chaque rive attend une
     pirogue amarrée, un piquet et un fanion rouge visible de loin. Le joueur s'approche → « F / ▲ : Monter dans la pirogue » (ou un toucher sur l'invite).
   • Le passeur pousse la pirogue à la perche : départ et arrivée très doux (courbe smootherstep), léger arc porté par le courant, ballottement,
     roulis, tangage, sillage et remous sur l'eau (WaterFx). Caméra de poursuite. À l'arrivée, « F / ▲ : Descendre » ; la pirogue repart d'elle-même
     vers son ponton d'attache (on la voit revenir sur le fleuve).
   • Coque creusée dans un tronc : surfaces lissées (intérieur creux, bordure, bandes peintes), bancs, passeur en boubou et turban avec sa perche.
   • Le joueur est piloté par un contrôleur de sanctuary-mode (comme la voiture, app/vehicle.js) ; la logique pure est dans pirogues-logic.js.
   • ?nopirogue=1 dans l'adresse : désactivées. window.Pirogues : état et aides de test.
   ========================================================== */
import * as THREE from 'three';
import * as P from './pirogues-logic.js?v=2';
import * as PAL from './foule-logic.js?v=5';

const M = window.MosqueScene;
const W = window;
const LEN = P.BOAT_LENGTH, WATER_FALLBACK = -12.13;
const CROSSINGS = [{ id: 'est-1', z: 140, x0: 480, x1: 900 }, { id: 'est-2', z: 400, x0: 480, x1: 800 }];
const S = { ready: false, boats: [], crossings: [], sols: null, t: 0, state: 'idle', boat: null, timer: 0, from: new THREE.Vector3(), camYaw: 0, camInit: false, prompt: null, tris: 0, docksOk: 0, cam: { dist: 10.5, h: 4.4, side: 0.55 }, orbYaw: 0, orbPit: 0, orbDist: 1, orbIdle: 99, drag: null };
const EN = () => (document.documentElement.lang || 'fr').startsWith('en');

/* ---------- Modélisation ---------- */
const TAU = Math.PI * 2;
const hullDims = (s) => {
  const q = Math.abs(2 * s - 1);
  return { w: 0.54 * Math.pow(Math.max(0, 1 - Math.pow(q, 2.4)), 0.62), top: 0.64 + 0.5 * Math.pow(q, 3.2), bot: 0.07 + 0.5 * Math.pow(q, 2.0) };
};
/** Surface paramétrée (s le long de la coque, v autour de la section) : indices + normales lissées. */
function grid(nS, nV, fn) {
  const pos = new Float32Array((nS + 1) * (nV + 1) * 3), idx = [];
  const p = [0, 0, 0];
  for (let i = 0; i <= nS; i++) for (let j = 0; j <= nV; j++) {
    fn(i / nS, j / nV, p); const k = (i * (nV + 1) + j) * 3; pos[k] = p[0]; pos[k + 1] = p[1]; pos[k + 2] = p[2];
  }
  for (let i = 0; i < nS; i++) for (let j = 0; j < nV; j++) {
    const a = i * (nV + 1) + j, b = a + 1, c = a + nV + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const sectionY = (d, th, bot, top) => top - (top - bot) * Math.pow(Math.sin(th), 0.85);
/** Face extérieure (ou une bande de celle-ci : th0..th1, légèrement gonflée pour les bandes peintes). */
const outerSurface = (th0 = 0, th1 = Math.PI, grow = 1, nV = 18) => grid(30, nV, (s, v, o) => {
  const d = hullDims(s), th = th0 + (th1 - th0) * v;
  o[0] = -d.w * grow * Math.cos(th); o[1] = sectionY(d, th, d.bot, d.top) + (grow > 1 ? 0.004 : 0); o[2] = (s - 0.5) * LEN;
});
const STAND_X = 0.1, TURN = 0;                                  // passeur : décalage latéral et rotation (rad) du corps
const WALL = 0.06, FLOOR = 0.36;                                   // FLOOR : fond intérieur, nettement au-dessus de l'eau (la coque est posée à ~0,2 m sous la surface)
const innerSurface = () => grid(30, 14, (s, v, o) => {
  const d = hullDims(s), th = Math.PI * v, w = Math.max(0, d.w - WALL);
  o[0] = -w * Math.cos(th); o[1] = sectionY(d, th, Math.max(d.bot + 0.07, FLOOR), d.top); o[2] = (s - 0.5) * LEN;
});
/** Bordure du plat-bord : bande entre le haut de la face extérieure et celui de l'intérieur (côté −1 gauche, +1 droit). */
const rimSurface = (side) => grid(30, 1, (s, v, o) => {
  const d = hullDims(s), w = v === 0 ? d.w : Math.max(0, d.w - WALL);
  o[0] = side * w; o[1] = d.top + 0.003; o[2] = (s - 0.5) * LEN;
});
const mat = (c, extra = {}) => new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide, ...extra });
const MATS = {
  wood: mat(0x7a5532), inner: mat(0x8a6238), rim: mat(0x4a3120), blue: mat(0x2d6a8f), red: mat(0xa23a22), post: mat(0x5a4029),
  pole: mat(0xa88650), skin: mat(0x6b4630), turban: mat(0xeee3c8), rope: new THREE.LineBasicMaterial({ color: 0x6b5233 }),
};

let SHARED = null;
function sharedGeometry() {
  if (SHARED) return SHARED;
  const th = 0.24;
  SHARED = {
    outer: outerSurface(), inner: innerSurface(), rimL: rimSurface(-1), rimR: rimSurface(1),
    bandL: outerSurface(0, th, 1.012, 4), bandR: outerSurface(Math.PI - th, Math.PI, 1.012, 4),
    thwart: new THREE.BoxGeometry(1, 0.045, 0.24), floor: new THREE.BoxGeometry(0.5, 0.02, LEN * 0.7),
    post: new THREE.CylinderGeometry(0.075, 0.1, 1.7, 8), flagPole: new THREE.CylinderGeometry(0.035, 0.05, 5.2, 6),
    flag: (() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1.3, -0.3, 0, 0, -0.75, 0]), 3)); g.setIndex([0, 1, 2]); g.computeVertexNormals(); return g; })(),
    pole: new THREE.CylinderGeometry(0.028, 0.034, 4.2, 7),
  };
  return SHARED;
}
const mesh = (geo, m, parent, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, shadow = false } = {}) => {
  const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(sx, sy, sz); o.castShadow = shadow; parent.add(o); return o;
};
/* ---------- Passeur : figure de app/foule.js, pose figée (bras tendus vers la perche), couleurs fixées dans les sommets ---------- */
const FIG_MAT = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
const FIG_POSE = { shoulder: [-0.75, -0.8], elbow: [-0.45, -0.45], yaw: [0.62, 1.02] };  // [bras gauche, bras droit] : épaule, coude et écartement latéral (rad) : les deux mains tiennent la perche sur le côté gauche
const _figBase = new Map();
function figureBase(kind) {
  if (_figBase.has(kind)) return _figBase.get(kind);
  const F = W.Foule; if (!F || !F.buildFigureGeometry) return null;
  const level = (W.Quality && W.Quality.level) || 'mid', src = F.buildFigureGeometry(kind, level === 'low' ? 0.8 : 1);
  const pos = src.attributes.position, nor = src.attributes.normal, part = src.attributes.aPart, n = pos.count;
  const P = new Float32Array(pos.array), N = new Float32Array(nor.array), v = new THREE.Vector3(), q = new THREE.Vector3();
  const arm = [0, 1].map((k) => [1, -1].map((sd) => {                                      // sd = +1 : bras gauche du modèle (pièces 4 et 8), −1 : droit (5 et 9)
    const sh = new THREE.Vector3(sd * 0.2, 1.4, 0), el = new THREE.Vector3(sd * 0.225, 1.12, 0), side = k === 0 ? sd : sd;
    const m = new THREE.Matrix4().makeTranslation(sh.x, sh.y, sh.z)
      .multiply(new THREE.Matrix4().makeRotationY(FIG_POSE.yaw[sd > 0 ? 0 : 1])).multiply(new THREE.Matrix4().makeRotationX(FIG_POSE.shoulder[sd > 0 ? 0 : 1]))
      .multiply(new THREE.Matrix4().makeTranslation(-sh.x, -sh.y, -sh.z));
    const f = m.clone().multiply(new THREE.Matrix4().makeTranslation(el.x, el.y, el.z)).multiply(new THREE.Matrix4().makeRotationX(FIG_POSE.elbow[sd > 0 ? 0 : 1])).multiply(new THREE.Matrix4().makeTranslation(-el.x, -el.y, -el.z));
    void side; return k === 0 ? m : f;
  }));
  for (let i = 0; i < n; i++) {
    const pt = Math.round(part.getX(i)); let M4 = null;
    if (pt === 4) M4 = arm[0][0]; else if (pt === 5) M4 = arm[0][1]; else if (pt === 8) M4 = arm[1][0]; else if (pt === 9) M4 = arm[1][1];
    if (!M4) continue;
    v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(M4); P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
    q.set(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]).transformDirection(M4); N[i * 3] = q.x; N[i * 3 + 1] = q.y; N[i * 3 + 2] = q.z;
  }
  const hand = (sd) => new THREE.Vector3(sd * 0.221, 0.80, 0).applyMatrix4(arm[1][sd > 0 ? 0 : 1]);
  const h1 = hand(1), h2 = hand(-1), grip = h1.clone().add(h2).multiplyScalar(0.5);
  const base = { P, N, src, grip, part, tint: src.attributes.aTint, col: src.attributes.color, index: src.index };
  _figBase.set(kind, base); return base;
}
/** Géométrie d'un passeur (positions et normales partagées par type, couleurs propres à chaque pirogue). */
function figure(seed) {
  const kind = seed % 2 ? 3 : 0, b = figureBase(kind); if (!b) return null;
  const robes = PAL.ROBES, wraps = PAL.WRAPS, skins = PAL.SKINS;
  const rc = new THREE.Color(robes[(seed * 5 + 1) % robes.length]), wc = new THREE.Color(wraps[(seed * 3) % wraps.length]), sc = new THREE.Color(skins[(seed * 2 + 1) % skins.length]), c = new THREE.Color();
  const n = b.P.length / 3, col = new Float32Array(n * 3), y = b.P;
  for (let i = 0; i < n; i++) {
    const t = Math.round(b.tint.getX(i));
    if (t === 3) c.copy(sc); else if (t === 2) c.copy(wc); else if (t === 1) c.copy(rc); else c.setRGB(b.col.getX(i), b.col.getY(i), b.col.getZ(i));
    const k = 0.72 + 0.28 * Math.min(1, Math.max(0, y[i * 3 + 1] / 0.8)), kk = k;
    col[i * 3] = c.r * kk; col[i * 3 + 1] = c.g * kk; col[i * 3 + 2] = c.b * kk;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(b.P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(b.N, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (b.index) geo.setIndex(b.index);
  geo.computeBoundingSphere();
  return { geo, grip: b.grip };
}

/** Une pirogue complète : coque, bancs, passeur avec sa perche. Renvoie { group, poleP, bodyG }. */
function buildPirogue(seed, free = false) {
  const g = sharedGeometry(), root = new THREE.Group(), hull = new THREE.Group(); root.add(hull);
  mesh(g.outer, MATS.wood, hull, { shadow: true }); mesh(g.inner, MATS.inner, hull);
  mesh(g.rimL, MATS.rim, hull); mesh(g.rimR, MATS.rim, hull); mesh(g.bandL, MATS.blue, hull); mesh(g.bandR, MATS.blue, hull);
  for (const z of [-0.95, 0.95]) { const d = hullDims(z / LEN + 0.5); mesh(g.thwart, MATS.rim, hull, { y: FLOOR + 0.17, z, sx: (d.w - WALL) * 2 - 0.02 }); }
  mesh(g.floor, MATS.rim, hull, { y: FLOOR - 0.012 });
  // passeur, debout à l'arrière : le même modèle détaillé que les habitants (app/foule.js), figé dans la pose de la poussée à la perche
  const man = new THREE.Group(); man.position.set(0, FLOOR, -2.05); hull.add(man);
  const lean = new THREE.Group(); lean.position.set(STAND_X, 0, 0); man.add(lean);                  // penche le corps à chaque poussée
  const body = new THREE.Group(); body.rotation.y = TURN; lean.add(body);                           // droit, de face (comme le joueur) : il tend les bras vers le côté et plante la perche à côté de la coque, pas à l'intérieur
  const fig = free ? null : figure(seed);
  if (fig) body.add(new THREE.Mesh(fig.geo, FIG_MAT));
  // perche : tenue aux deux mains, plantée dans l'eau le long de la coque (légèrement écartée vers le bas) ; pivot au milieu des mains
  const gb = fig ? fig : figureBase(0), G0 = gb ? gb.grip : new THREE.Vector3(0.0, 1.05, 0.46);
  const poleP = new THREE.Group(); poleP.position.set(STAND_X + G0.x * Math.cos(TURN) + G0.z * Math.sin(TURN), G0.y, -G0.x * Math.sin(TURN) + G0.z * Math.cos(TURN)); poleP.rotation.z = 0.05; man.add(poleP);
  mesh(g.pole, MATS.pole, poleP, { y: -0.7 });                                                   // de −2,8 m (vers le fond) à +1,4 m au-dessus des mains
  const poleLay = free ? mesh(g.pole, MATS.pole, hull, { x: 0.22, y: FLOOR + 0.24, rx: Math.PI / 2 }) : null;        // pirogue vide : la perche est posée au fond
  if (free) poleP.visible = false;
  root.userData = { poleP, body: lean, poleLay };
  return root;
}
function buildDock(parent, pt, groundY) {
  const g = sharedGeometry(), grp = new THREE.Group(); grp.position.set(pt.x, groundY, pt.z); parent.add(grp);
  mesh(g.post, MATS.post, grp, { y: 0.8 });                                       // piquet d'amarrage
  mesh(g.flagPole, MATS.post, grp, { x: 0.35, y: 2.6 });                          // mât du fanion, visible de loin
  const flag = mesh(g.flag, MATS.red, grp, { x: 0.38, y: 4.95 }); flag.name = 'fanion';
  return grp;
}

/* ---------- Mise en place ---------- */
const _rc = new THREE.Raycaster(), _dn = new THREE.Vector3(0, -1, 0), _o = new THREE.Vector3();
_rc.firstHitOnly = true;
function groundAt(x, z) {
  if (!S.sols || !S.sols.length) return null;
  _rc.set(_o.set(x, 120, z), _dn); const h = _rc.intersectObjects(S.sols, false);
  return h.length ? h[0].point.y : null;
}
const waterY = (x, z) => { const y = W.WaterFx ? W.WaterFx.surfaceAt(x, z) : null; return y === null || y === undefined ? WATER_FALLBACK : y; };
const isWater = (x, z) => !!(W.WaterFx && W.WaterFx.surfaceAt(x, z) !== null);

function setup() {
  S.sols = []; M.scene.traverse((o) => { if (o.isMesh && /^Sol_/.test(o.name || '')) S.sols.push(o); });
  if (!S.sols.length || !W.WaterFx || !W.River || !W.River.mesh) return false;
  const root = new THREE.Group(); root.name = 'Pirogues'; M.scene.add(root); S.root = root;
  let seed = 0;
  for (const c of CROSSINGS) {
    const run = P.longestWaterRun(isWater, c.x0, c.x1, c.z, 1);
    if (!run || run.b - run.a < 40) { console.warn('[Pirogues] traversée ignorée (fleuve introuvable)', c.id); continue; }
    const d = P.dockPoints(run, c.z), cr = { id: c.id, run, docks: d, len: run.b - run.a };
    for (const side of ['west', 'east']) {
      const dk = d[side], gy = groundAt(dk.stand.x, dk.stand.z), wy = waterY(dk.boat.x, dk.boat.z);
      dk.standY = gy === null ? wy + 0.1 : Math.max(gy, wy - 0.5);
      dk.post = { x: dk.stand.x + (side === 'west' ? 1.5 : -1.5), z: dk.stand.z + 1.5 }; buildDock(root, dk.post, dk.standY);
      const boat = { id: `${c.id}-${side}`, cr, home: side, other: side === 'west' ? 'east' : 'west', state: 'moored', t: 0, T: 0, seed: seed++, x: dk.boat.x, z: dk.boat.z, yaw: dk.yaw, phase: seed * 0.37, v: 0, wy, wakeT: 0, bobM: { heave: 0, roll: 0, pitch: 0 } };
      boat.group = buildPirogue(boat.seed); boat.group.name = 'Pirogue_' + boat.id;
      boat.rope = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), MATS.rope); boat.rope.frustumCulled = false; root.add(boat.rope);
      root.add(boat.group); S.boats.push(boat); place(boat, 0);
    }
    for (const side of ['west', 'east']) {                                   // pirogues vides, à côté de celle du passeur, pour les conduire soi-même
      const dk = d[side], wy = waterY(dk.boat.x, dk.boat.z + SLIP);
      const boat = { id: `${c.id}-${side}-libre`, cr, free: true, home: side, other: side === 'west' ? 'east' : 'west', state: 'parked', t: 0, T: 0, seed: seed++, x: dk.boat.x, z: dk.boat.z + SLIP, yaw: dk.yaw, phase: seed * 0.37, v: 0, dv: 0, push: 0, wy, wakeT: 0, bobM: { heave: 0, roll: 0, pitch: 0 } };
      boat.group = buildPirogue(boat.seed, true); boat.group.name = 'PirogueLibre_' + boat.id;
      root.add(boat.group); S.boats.push(boat); place(boat, 0);
    }
    S.crossings.push(cr);
  }
  S.docksOk = S.crossings.length;
  return S.boats.length > 0;
}

/* ---------- Mouvement des pirogues ---------- */
const _rp = {}, _bm = {};
function lerpAngle(a, b, k) { const d = Math.atan2(Math.sin(b - a), Math.cos(b - a)); return a + d * k; }
const SLIP = 3.8;                                                          // m : la pirogue qui accoste se met à côté de celle déjà amarrée à cette rive
/** Emplacement d'accostage d'une pirogue venue de l'autre rive : { boat, stand } à côté de l'emplacement habituel. */
const guestSlip = (dk) => ({ boat: { x: dk.boat.x, z: dk.boat.z - SLIP }, stand: { x: dk.stand.x, z: dk.stand.z - SLIP } });
function routeOf(boat, from) {                                           // 'out' : home → emplacement d'accostage de l'autre rive ; 'back' : retour
  const homeD = boat.cr.docks[boat.home], gs = guestSlip(boat.cr.docks[boat.other]);
  return from === 'out' ? [homeD.boat, gs.boat] : [gs.boat, homeD.boat];
}
function startTrip(boat, kind) {
  boat.state = kind === 'out' ? 'sail' : 'back'; boat.t = 0; boat.kind = kind;
  const [A, B] = routeOf(boat, kind); boat.A = A; boat.B = B;
  boat.T = P.tripDuration(Math.hypot(B.x - A.x, B.z - A.z), kind === 'out' ? P.CRUISE : P.RETURN_SPEED);
}
function place(boat, dt) {
  const t = S.t;
  let speed = 0;
  if (boat.state === 'sail' || boat.state === 'back') {
    boat.t += dt;
    const pr = P.rideProgress(boat.t, boat.T); speed = pr.v;
    P.routePoint(boat.A, boat.B, pr.u, _rp); boat.x = _rp.x; boat.z = _rp.z; boat.yaw = _rp.yaw;
    if (boat.state === 'back') boat.yaw = lerpAngle(_rp.yaw, boat.cr.docks[boat.home].yaw, P.smootherstep((pr.u - 0.78) / 0.22));   // fait demi-tour doucement avant de s'amarrer
    if (pr.done) {
      if (boat.state === 'sail') { boat.state = 'arrived'; boat.yaw = _rp.yaw; }
      else { boat.state = 'moored'; const dk = boat.cr.docks[boat.home]; boat.x = dk.boat.x; boat.z = dk.boat.z; boat.yaw = dk.yaw; }
    }
  } else if (boat.state === 'moored') {
    const dk = boat.cr.docks[boat.home]; boat.x = dk.boat.x; boat.z = dk.boat.z; boat.yaw = dk.yaw;
  } else if (boat.state === 'driven') {
    speed = Math.min(1, Math.abs(boat.dv) / P.DRIVE.vmax);                      // position et cap : posés par la conduite du joueur (ride)
  }
  const wy = waterY(boat.x, boat.z); boat.wy += (wy - boat.wy) * Math.min(1, dt * 4 + (dt === 0 ? 1 : 0));
  boat.v += (speed - boat.v) * Math.min(1, dt * 3 + (dt === 0 ? 1 : 0));
  P.bob(t, boat.seed * 0.31, boat.v, _bm); boat.bobM = _bm;
  const gp = boat.group;
  gp.position.set(boat.x, boat.wy - 0.2 + _bm.heave, boat.z);
  gp.rotation.set(0, 0, 0); gp.rotation.order = 'YXZ'; gp.rotation.y = boat.yaw; gp.rotation.x = -_bm.pitch; gp.rotation.z = _bm.roll;
  // perche : un coup à chaque poussée en route, perche droite dans l'eau à l'arrêt
  const ud = gp.userData;
  const driven = boat.state === 'driven', pushing = driven ? boat.push > 0.05 : (boat.v > 0.03 || boat.state === 'sail' || boat.state === 'back');
  if (pushing) boat.phase += dt * (0.3 + 0.28 * Math.max(boat.v, driven ? boat.push * 0.5 : 0));
  const stroke = pushing ? P.poleStroke(boat.phase) : 0;
  if (ud.poleLay) { ud.poleP.visible = driven; ud.poleLay.visible = !driven; }
  const act = Math.min(1, Math.max(boat.v * 1.5, driven ? boat.push : 0));
  ud.poleP.rotation.x = 0.06 + stroke * 0.35 * Math.min(1, driven ? 0.4 + boat.push * 0.6 : 0.25 + boat.v * 1.2); ud.body.rotation.x = (stroke + 0.5) * 0.13 * act;
  // remous et sillage
  if (boat.v > 0.08 && (boat.wakeT -= dt) <= 0 && W.WaterFx) {
    boat.wakeT = 0.45 - 0.2 * boat.v; const fx = Math.sin(boat.yaw), fz = Math.cos(boat.yaw);
    try { W.WaterFx.wake(boat.x - fx * 2.6, boat.wy, boat.z - fz * 2.6, 0.7 + boat.v * 0.8); W.WaterFx.ripple(boat.x + fx * 3.2, boat.wy, boat.z + fz * 3.2, 1.2 + boat.v, 1.0, 0.2, 0.18); if (boat.v > 0.2 && Math.abs(boat.v - 1) < 0.9) W.WaterFx.ripple(boat.x - fx * 3.8, boat.wy, boat.z - fz * 3.8, 1.0, 0.9, 0.15, 0.2); } catch (_) { /* eau pas prête */ }
  }
  // corde d'amarrage : seulement quand la pirogue est au ponton
  if (boat.rope) {
    const mooredNow = boat.state === 'moored', dk = boat.cr.docks[boat.home];
    boat.rope.visible = mooredNow;
    if (mooredNow) {
      const a = boat.rope.geometry.attributes.position, fx = Math.sin(boat.yaw), fz = Math.cos(boat.yaw);
      a.setXYZ(0, boat.x + fx * 3.5, boat.wy + 0.38 + _bm.heave, boat.z + fz * 3.5);
      a.setXYZ(1, dk.post.x, dk.standY + 1.45, dk.post.z); a.needsUpdate = true;
    }
  }
}

/* ---------- Invite d'interaction ---------- */
function prompt(show, html) {
  if (!S.prompt) {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:50%;bottom:16%;transform:translateX(-50%);padding:12px 22px;border-radius:16px;background:rgba(40,30,22,.82);' +
      'border:1px solid rgba(249,213,139,.85);color:#fbeed1;font:700 16px "Open Sans",system-ui,sans-serif;white-space:nowrap;max-width:96vw;z-index:60;cursor:pointer;display:none;' +
      'box-shadow:0 0 24px rgba(249,213,139,.35);-webkit-tap-highlight-color:transparent;touch-action:manipulation';
    d.addEventListener('click', () => { S.want = true; }); d.addEventListener('touchend', (e) => { e.preventDefault(); S.want = true; }, { passive: false });
    document.body.appendChild(d); S.prompt = d;
  }
  if (show) { if (S.prompt.dataset.h !== html) { S.prompt.innerHTML = html; S.prompt.dataset.h = html; } }
  S.prompt.style.display = show ? 'block' : 'none'; S.promptOn = show;
}
const KBD = 'border:1px solid #f9d58b;border-radius:8px;padding:2px 10px;margin-right:8px';
const pad = () => !!(W.GamepadKit && W.GamepadKit.connected && W.GamepadKit.connected());
const label = (mode) => `<kbd style="${KBD}">${pad() ? '▲' : 'F'}</kbd>` + (mode === 'ferry' ? (EN() ? 'Board the dugout canoe (ferryman)' : 'Monter dans la pirogue (avec le passeur)')
  : mode === 'free' ? (EN() ? 'Take the canoe and pole it yourself' : 'Prendre la pirogue et la conduire') : (EN() ? 'Step ashore' : 'Descendre'));
window.addEventListener('keydown', (e) => { if (e.code === 'KeyF' && !e.repeat && !W.__storyFreeze && S.promptOn) S.want = true; }, true);
function wants() { const w = S.want || (pad() && W.GamepadKit.justPressed('Y')); S.want = false; return !!w; }

/* ---------- Commandes de conduite : clavier (ZQSD / WASD / flèches), manette (stick gauche), joystick tactile ---------- */
const held = {}, DRV = new Set(['KeyW', 'KeyZ', 'KeyA', 'KeyQ', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
window.addEventListener('keydown', (e) => { if (S.state === 'drive' && DRV.has(e.code)) { held[e.code] = true; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
window.addEventListener('keyup', (e) => { if (DRV.has(e.code)) held[e.code] = false; }, true);
function inputs(api) {
  let thr = 0, steer = 0;
  if (held.KeyW || held.KeyZ || held.ArrowUp) thr = 1; if (held.KeyS || held.ArrowDown) thr = -1;
  if (held.KeyA || held.KeyQ || held.ArrowLeft) steer += 1; if (held.KeyD || held.ArrowRight) steer -= 1;
  const jy = api.joy; if (jy && (Math.abs(jy.x) > 0.08 || Math.abs(jy.y) > 0.08)) { thr = -jy.y; steer = -jy.x; }
  if (pad()) { const st = W.GamepadKit.state(); if (Math.abs(st.ly) > 0.15) thr = -st.ly; if (Math.abs(st.lx) > 0.15) steer = -st.lx; }
  return { thr: Math.max(-1, Math.min(1, thr)), steer: Math.max(-1, Math.min(1, steer)) };
}

/* ---------- Bras du personnage sur la perche (cinématique inverse à deux os) ---------- */
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3(), _hint = new THREE.Vector3(0, -1, 0);
const _qq = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion();
function aim(bone, child, target) {
  bone.updateWorldMatrix(true, false); child.updateWorldMatrix(true, false);
  bone.getWorldPosition(_a); child.getWorldPosition(_b); _b.sub(_a).normalize(); _c.copy(target).sub(_a).normalize();
  _qq.setFromUnitVectors(_b, _c); bone.getWorldQuaternion(_qw); _qq.multiply(_qw);
  bone.parent.getWorldQuaternion(_qp).invert(); bone.quaternion.copy(_qp.multiply(_qq)); bone.updateMatrix(); bone.updateMatrixWorld(true);
}
function ik2(upper, fore, hand, target) {
  upper.updateWorldMatrix(true, true); upper.getWorldPosition(_a); fore.getWorldPosition(_b); hand.getWorldPosition(_c);
  const l1 = _a.distanceTo(_b), l2 = _b.distanceTo(_c); if (l1 < 1e-4 || l2 < 1e-4) return;
  _d.copy(target).sub(_a); let dist = _d.length(); _d.normalize(); dist = Math.min(Math.max(dist, 0.06), l1 + l2 - 1e-3);
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  _e.copy(_hint).addScaledVector(_d, -_hint.dot(_d)).normalize();
  const elbow = _a.clone().addScaledVector(_d, x).addScaledVector(_e, h), tip = _a.clone().addScaledVector(_d, dist);
  aim(upper, fore, elbow); aim(fore, hand, tip);
}
const _g1 = new THREE.Vector3(), _g2 = new THREE.Vector3();
function armsOnPole(api, boat) {
  const model = api.model(); if (!model) return;
  if (!S.bones) { const f = (n) => model.getObjectByName('mixamorig' + n); S.bones = { ra: f('RightArm'), rf: f('RightForeArm'), rh: f('RightHand'), la: f('LeftArm'), lf: f('LeftForeArm'), lh: f('LeftHand') }; }
  const B = S.bones; if (!B.ra || !B.rf || !B.rh || !B.la || !B.lf || !B.lh) return;
  boat.group.updateMatrixWorld(true); model.updateMatrixWorld(true);
  const pp = boat.group.userData.poleP;
  pp.localToWorld(_g1.set(0, 0.17, 0)); pp.localToWorld(_g2.set(0, -0.17, 0));
  ik2(B.ra, B.rf, B.rh, _g1); ik2(B.la, B.lf, B.lh, _g2);
}

/* ---------- Contrôleur du joueur (branché sur sanctuary-mode, comme la voiture) ---------- */
const SM = () => W.SanctuaryMode;
const ctl = {
  active: () => S.state !== 'idle',
  tick(dt) { try { ride(dt); } catch (e) { console.error('[Pirogues]', e); release(true); } },
};
const ease = (x) => x * x * (3 - 2 * x), clamp01 = (x) => Math.max(0, Math.min(1, x));
const _seat = new THREE.Vector3(), _v = new THREE.Vector3(), _ct = new THREE.Vector3(), _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
function seatOf(boat, out) {
  const sy = Math.sin(boat.yaw), cy = Math.cos(boat.yaw);
  if (boat.free) { const lx = STAND_X, lz = -2.05; return out.set(boat.x + cy * lx + sy * lz, boat.group.position.y + FLOOR + 0.02, boat.z - sy * lx + cy * lz); }   // debout à l'arrière, là où se tient le passeur
  return out.set(boat.x + sy * 0.55, boat.group.position.y + FLOOR + 0.02, boat.z + cy * 0.55);
}
/* ---------- Orbite de la caméra autour de la pirogue : glisser (souris / doigt), stick droit (manette), molette (zoom) ---------- */
const ORB_PIT_MIN = -0.25, ORB_PIT_MAX = 0.95;
function orbitAdd(dyaw, dpit) {
  S.orbYaw += dyaw; S.orbPit = Math.max(ORB_PIT_MIN, Math.min(ORB_PIT_MAX, S.orbPit + dpit)); S.orbIdle = 0;
  if (S.orbYaw > Math.PI) S.orbYaw -= TAU; if (S.orbYaw < -Math.PI) S.orbYaw += TAU;
}
const overUi = (el) => !!(el && el.closest && (el.closest('button, a, input, #snStick, .sn-btn, [id^="sn"], .gu-stage, #guRoot, .cm, .sn-scan-result') || (S.prompt && S.prompt.contains(el))));
window.addEventListener('pointerdown', (e) => { if (S.state === 'idle' || overUi(e.target)) return; S.drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; }, true);
window.addEventListener('pointermove', (e) => {
  const d = S.drag; if (!d || d.id !== e.pointerId) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y; d.x = e.clientX; d.y = e.clientY; orbitAdd(-dx * 0.006, dy * 0.005);
}, true);
const endDrag = (e) => { if (S.drag && S.drag.id === e.pointerId) S.drag = null; };
window.addEventListener('pointerup', endDrag, true); window.addEventListener('pointercancel', endDrag, true);
window.addEventListener('wheel', (e) => { if (S.state !== 'idle' && !overUi(e.target)) S.orbDist = Math.max(0.55, Math.min(1.8, S.orbDist + e.deltaY * 0.0008)); }, { passive: true });
function orbitTick(dt) {
  if (pad()) { const st = W.GamepadKit.state(); if (Math.abs(st.rx) > 0.12 || Math.abs(st.ry) > 0.12) orbitAdd(-st.rx * 2.6 * dt, st.ry * 1.6 * dt); }
  S.orbIdle += dt;
  if (S.state === 'drive' && S.orbIdle > 3 && !S.drag) { const k = 1 - Math.exp(-1.6 * dt); S.orbYaw -= S.orbYaw * k; S.orbPit -= S.orbPit * k; }   // en conduite : la vue revient derrière la pirogue ; en traversée elle reste où on l'a mise
}
function chaseCamera(dt, boat, snap) {
  const cam = M.camera; if (!cam) return;
  const target = boat.yaw + S.cam.side;
  if (!S.camInit || snap) { S.camYaw = target; S.camInit = true; }
  S.camYaw = lerpAngle(S.camYaw, target, 1 - Math.exp(-1.6 * dt));
  const dist = S.cam.dist, h = S.cam.h, el = Math.atan2(h - 1.0, dist) + S.orbPit, rr = Math.hypot(dist, h - 1.0) * S.orbDist, cy = S.camYaw + S.orbYaw;
  _v.set(boat.x - Math.sin(cy) * rr * Math.cos(el), boat.group.position.y + 1.0 + Math.sin(el) * rr, boat.z - Math.cos(cy) * rr * Math.cos(el));
  const wyc = waterY(_v.x, _v.z); if (_v.y < wyc + 1.2) _v.y = wyc + 1.2;
  cam.position.lerp(_v, snap ? 1 : 1 - Math.exp(-3.2 * dt));
  const la = S.cam.look == null ? 2.6 : S.cam.look;
  const lk = la * Math.cos(S.orbYaw);
  _ct.set(boat.x + Math.sin(boat.yaw) * lk, boat.group.position.y + 1.0, boat.z + Math.cos(boat.yaw) * lk);
  _m4.lookAt(cam.position, _ct, _up); _q.setFromRotationMatrix(_m4);
  if (snap) cam.quaternion.copy(_q); else cam.quaternion.slerp(_q, 1 - Math.exp(-5 * dt));
}
function putPlayer(api, p, yaw, anim) {
  api.pos.set(p.x, p.y + api.eyeHeight, p.z); api.setYaw(yaw); api.sync();
  const mx = api.mixer(); if (mx) mx.update(anim);
}
/** Berge la plus proche (sol sec, à hauteur raisonnable) autour de la pirogue : { x, y, z } ou null. */
function findLanding(boat) {
  const dry = (x, z) => !isWater(x, z);
  for (const p of P.ringPoints(boat.x, boat.z, 3.4, 18, 1.6, 16)) {
    if (!dry(p.x, p.z) || !dry(p.x + 3, p.z) || !dry(p.x - 3, p.z) || !dry(p.x, p.z + 3) || !dry(p.x, p.z - 3)) continue;     // pas au bord immédiat : on se retrouverait les pieds dans l'eau
    const gy = groundAt(p.x, p.z); if (gy === null || gy < boat.wy - 0.5 || gy > boat.wy + 3.5) continue;
    return { x: p.x, y: gy, z: p.z };
  }
  return null;
}
const _drv = { x: 0, z: 0, yaw: 0, v: 0 };
function ride(dt) {
  const sm = SM(), api = sm.vehicle, boat = S.boat; if (!boat) { release(true); return; }
  dt = Math.min(dt, 0.1); S.timer += dt;
  if (sm.isActive && !sm.isActive()) { release(true); return; }
  if (S.state === 'drive') {                                                // conduite libre : le joueur pousse la perche lui-même
    _drv.x = boat.x; _drv.z = boat.z; _drv.yaw = boat.yaw; _drv.v = boat.dv;
    const inp = inputs(api); P.driveStep(_drv, inp, dt, isWater);
    boat.x = _drv.x; boat.z = _drv.z; boat.yaw = _drv.yaw; boat.dv = _drv.v; boat.push += ((inp.thr !== 0 || Math.abs(inp.steer) > 0.2 ? 1 : 0) - boat.push) * Math.min(1, dt * 5);
  }
  orbitTick(dt); chaseCamera(dt, boat, false);
  api.setHeadFade && api.setHeadFade(0);
  seatOf(boat, _seat);
  switch (S.state) {
    case 'hopIn': {
      const k = ease(clamp01(S.timer / 0.95));
      _v.lerpVectors(S.from, _seat, k); _v.y += 0.55 * Math.sin(Math.PI * k);
      putPlayer(api, _v, lerpAngle(api.getYaw(), boat.yaw, 1 - Math.exp(-8 * dt)), dt);
      if (S.timer >= 0.95) {
        S.timer = 0; api.play('idle');
        if (boat.free) { S.state = 'drive'; boat.state = 'driven'; boat.dv = 0; boat.push = 0; S.land = null; S.landT = 0; } else { S.state = 'ride'; startTrip(boat, 'out'); }
      }
      break;
    }
    case 'ride': {
      putPlayer(api, _seat, boat.yaw, dt);
      if (boat.state === 'arrived') { S.state = 'arrived'; S.timer = 0; }
      break;
    }
    case 'arrived': {
      putPlayer(api, _seat, boat.yaw, dt);
      const ready = S.timer > 1.2;
      prompt(ready, label('land'));
      if (ready && wants()) { prompt(false); startHopOut(boat, api); }
      break;
    }
    case 'drive': {
      putPlayer(api, _seat, boat.yaw, dt); armsOnPole(api, boat);
      if ((S.landT -= dt) <= 0) { S.landT = 0.2; S.land = findLanding(boat); }
      const hint = EN() ? 'Arrows / WASD: pole and steer' : 'Flèches / ZQSD : pousser la perche et tourner';
      prompt(true, `<span style="opacity:.85;margin-right:14px">${hint}</span>` + (S.land ? label('land') : `<span style="opacity:.6">${EN() ? 'Get close to the bank to step ashore' : 'Approche-toi d\'une rive pour descendre'}</span>`));
      if (S.land) { if (wants()) { prompt(false); startHopOutFree(boat, api); } } else S.want = false;
      break;
    }
    case 'hopOut': {
      const k = ease(clamp01(S.timer / 1.1));
      _ct.set(S.out.x, S.out.y, S.out.z);
      _v.lerpVectors(S.from, _ct, k); _v.y += 0.6 * Math.sin(Math.PI * k);
      putPlayer(api, _v, S.outYaw, dt);
      if (S.timer >= 1.1) release(false);
      break;
    }
  }
}
function startHopOut(boat, api) {
  S.state = 'hopOut'; S.timer = 0; S.from.copy(_seat); api.play('walk');
  const dk = boat.cr.docks[boat.other], gs = guestSlip(dk); S.out = { x: gs.stand.x, y: dk.standY, z: gs.stand.z }; S.outYaw = Math.atan2(gs.stand.x - boat.x, gs.stand.z - boat.z);
}
function startHopOutFree(boat, api) {
  S.state = 'hopOut'; S.timer = 0; S.from.copy(_seat); api.play('walk'); resetArms(api);
  S.out = { ...S.land }; S.outYaw = Math.atan2(S.land.x - boat.x, S.land.z - boat.z);
  boat.state = 'parked'; boat.dv = 0; boat.push = 0;                       // la pirogue reste là où on l'a laissée
}
/** Rend ses bras au personnage : l'animation de repos les repose à la prochaine image ; on remet aussi les os à zéro pour ne garder aucune pose forcée. */
function resetArms(api) { try { api.resetActions && api.resetActions(); api.play('walk'); } catch (_) { /* animation pas prête */ } }
function startBoard(boat) {
  const sm = SM(), api = sm.vehicle; S.boat = boat; S.state = 'hopIn'; S.timer = 0; S.from.copy(api.pos); S.from.y -= api.eyeHeight; S.camInit = false; S.out = null; S.outYaw = null;
  for (const k in held) held[k] = false;
  S.orbYaw = 0; S.orbPit = 0; S.orbDist = 1; S.orbIdle = 99; S.drag = null;
  W.__vehicleBusy = true; prompt(false); api.play('walk'); chaseCamera(0.016, boat, false);
}
function release(abort) {
  const sm = SM(), api = sm && sm.vehicle, boat = S.boat;
  if (api && boat) {
    const d = boat.cr.docks[boat.home], land = !abort && S.out, sp = land ? S.out : d.stand, sy = land ? S.out.y : d.standY, yaw = land && S.outYaw != null ? S.outYaw : boat.yaw;
    api.pos.set(sp.x, sy + api.eyeHeight, sp.z); api.setYaw(yaw); api.setCameraYaw(yaw); api.setPitch(0.25); api.snapCamera(); api.sync(); resetArms(api); api.play('idle');
  }
  if (boat) { if (boat.free) { boat.state = 'parked'; boat.dv = 0; boat.push = 0; } else if (boat.state === 'arrived') startTrip(boat, 'back'); else boat.state = 'moored'; }      // la pirogue du passeur rentre seule à son ponton
  S.state = 'idle'; S.boat = null; S.timer = 0; S.out = null; S.outYaw = null; S.promptOn = false; W.__vehicleBusy = false; prompt(false);
}

/* ---------- Image par image ---------- */
function nearestBoardable(px, pz) {
  let best = null, bd = 1e9;
  for (const b of S.boats) { if (b.state !== 'moored' && b.state !== 'parked') continue; const d = Math.hypot(px - b.x, pz - b.z); if (d < bd) { bd = d; best = b; } }
  return best && P.canBoard(px, pz, best.x, best.z) ? best : null;
}
function frame(dt) {
  dt = Math.min(dt, 0.1);
  if (!S.ready) return;
  S.t += dt;
  const cam = M.camera, cp = cam ? cam.position : null;
  for (const b of S.boats) {
    const far = cp && Math.hypot(b.x - cp.x, b.z - cp.z) > 700 && b.state !== 'sail' && b.state !== 'arrived' && b.state !== 'driven';
    b.group.visible = !far;
    if (far && (b.state === 'moored' || b.state === 'parked')) continue;
    place(b, dt);
  }
  // invite « Monter »
  const sm = SM(), act = sm && sm.isActive && sm.isActive();
  if (S.state !== 'idle') return;
  if (S.busy && !S.promptOn) { S.busy = false; W.__vehicleBusy = false; }
  if (!act || W.__storyFreeze || (W.__vehicleBusy && !S.busy) || document.body.classList.contains('in-car') || (W.CityMap && W.CityMap.isOpen) || (W.Guide && W.Guide.isOpen)) { prompt(false); return; }
  const pp = sm.playerPosition(); if (!pp) { prompt(false); return; }
  const b = nearestBoardable(pp.x, pp.z);
  if (!b || (sm.swimming && !b.free) || (!sm.swimming && !sm.isGrounded())) { prompt(false); if (S.busy) { S.busy = false; W.__vehicleBusy = false; } return; }
  W.__vehicleBusy = true; S.busy = true; prompt(true, label(b.free ? 'free' : 'ferry'));
  if (wants()) startBoard(b);
}

let started = false, tries = 0, ctlSet = false;
if (M && M.addFrameHook && !/[?&]nopirogue=1/.test(location.search)) {
  M.addFrameHook((dt) => {
    try {
      if (!ctlSet && W.SanctuaryMode && W.SanctuaryMode.vehicle) { W.SanctuaryMode.vehicle.setController(ctl); ctlSet = true; }
      if (!started) {
        if (++tries % 30 !== 0 || !M.loaded || !M.newCity || !M.warm) return;                // après le chargement complet : n'alourdit pas l'écran de chargement
        if (!W.WaterFx || !W.River || !W.River.ready) return;
        if (setup()) { started = true; S.ready = true; console.log('[Pirogues]', S.boats.length, 'pirogues,', S.crossings.length, 'traversées (' + S.crossings.map((c) => Math.round(c.len) + ' m').join(', ') + ')'); }
        else if (tries > 600) started = true;
        return;
      }
      frame(dt);
    } catch (e) { if (!S._err) { S._err = true; console.error('[Pirogues]', e && (e.stack || e)); } }
  });
}

W.Pirogues = {
  get ready() { return S.ready; }, get boats() { return S.boats; }, get crossings() { return S.crossings; }, get state() { return S.state; }, get riding() { return S.state !== 'idle'; },
  board: (i = 0) => { const b = S.boats[i]; if (b && (b.state === 'moored' || b.state === 'parked') && S.state === 'idle') { startBoard(b); return true; } return false; },
  teleportToDock: (i = 0) => { const b = S.boats[i]; if (!b || !SM()) return false; const dk = b.cr.docks[b.home]; SM().teleportTo(dk.stand.x, dk.standY + SM().vehicle.eyeHeight, dk.stand.z, b.yaw); return true; },
  confirm: () => { S.want = true; }, cam: S.cam,
};
