/* ==========================================================
   REPRISE EXACTE DE LA PARTIE — « Continuer » ramène le joueur là où il s'est arrêté
   ----------------------------------------------------------
   La progression de l'histoire (missions, dispositifs, labo…) est déjà gardée par les modules eux-mêmes (localStorage). Ce qui manquait, c'est le MONDE :
   où se tenait le joueur, où était la voiture, s'il conduisait, quelle heure il était, et si le laboratoire était ouvert à ce moment-là (et lequel).

   • INSTANTANÉ : toutes les 2 s en jeu, et à chaque sortie (pagehide, onglet masqué, fermeture) : position et orientation, voiture (position, cap, au volant ou non),
     heure du jeu, étape du laboratoire ouverte (lab : 0 = aucune). Le labo n'est rouvert QUE si l'instantané dit qu'il était ouvert au départ. Écrit dans localStorage (« taama.resume.v1 »), quelques centaines d'octets.
   • Pas d'instantané pendant une scène (labo, dossier, cinématique, dialogue qui fige le jeu), ni pendant le vol du drone, la montée en voiture ou un saut : on garde le
     dernier point sûr, donc on ne reprend jamais dans un état bancal (ex. suspendu en l'air, dans le mur d'une scène).
   • REPRISE (window.ResumeState.apply(), appelée par « Continuer ») : attend que le sanctuaire soit prêt, puis remet l'heure, la voiture, le joueur (téléportation sans
     fondu raté), le fait remonter au volant s'il conduisait, et rouvre le laboratoire au même point (réponses déjà trouvées, réponse en cours de saisie, dispositif posé).
   • Un instantané trop vieux (30 jours), invalide, ou d'une autre partie est ignoré. « Nouvelle partie » l'efface.
   ?noresume=1 : désactivé. window.ResumeState.debug() : état.
   ========================================================== */

import * as THREE from 'three';

export const RESUME_KEY = 'taama.resume.v1';
const MAX_AGE = 30 * 24 * 3600 * 1000;
const FOOT = 3;                                                    // état « à pied » du sanctuaire (S_FPS)

/** Valide un instantané lu : renvoie un objet propre ou null. (pur, testé sous Node) */
export function sanitizeSnapshot(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  if (!Number.isFinite(raw.t) || now - raw.t > MAX_AGE || raw.t > now + 3600 * 1000) return null;
  const pos = Array.isArray(raw.pos) && raw.pos.length === 3 && raw.pos.every((v) => num(v) !== null) ? raw.pos.map(Number) : null;
  if (!pos || Math.abs(pos[0]) > 5000 || Math.abs(pos[2]) > 5000 || pos[1] < -50 || pos[1] > 500) return null;
  let car = null;
  if (raw.car && num(raw.car.x) !== null && num(raw.car.y) !== null && num(raw.car.z) !== null && num(raw.car.yaw) !== null && Math.abs(raw.car.x) < 5000 && Math.abs(raw.car.z) < 5000) car = { x: raw.car.x, y: raw.car.y, z: raw.car.z, yaw: raw.car.yaw };
  const hour = num(raw.hour) !== null ? ((raw.hour % 24) + 24) % 24 : null;
  return { v: 1, t: raw.t, pos, yaw: num(raw.yaw) !== null ? raw.yaw : 0, camYaw: num(raw.camYaw) !== null ? raw.camYaw : (num(raw.yaw) !== null ? raw.yaw : 0), pitch: num(raw.pitch) !== null ? raw.pitch : null, car, driving: !!(raw.driving && car), hour, lab: raw.lab === 1 || raw.lab === 2 ? raw.lab : 0 };
}

const W = typeof window !== 'undefined' ? window : null;
const store = { get: (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* mode privé */ } }, del: (k) => { try { localStorage.removeItem(k); } catch (_) { /* rien */ } } };
const st = { last: null, applied: false, applying: false, saves: 0, why: '' };

/** Le monde est-il dans un état sûr à enregistrer ? Renvoie '' si oui, sinon la raison. */
function unsafe() {
  const sm = W.SanctuaryMode;
  if (!sm || !sm.isActive || !sm.isActive()) return 'sanctuaire inactif';
  const d = sm.debug ? sm.debug() : null;
  if (!d || !d.ready || d.state !== FOOT) return 'pas à pied (drone, transition)';
  if (W.__storyFreeze) return 'scène en cours';
  if (W.Pirogues && W.Pirogues.riding) return 'en pirogue';
  if (W.Dispositif1 && W.Dispositif1.busy) return 'labo / vol en cours';
  if (W.Lab && W.Lab.isOpen) return 'labo ouvert';
  if (W.Tapama && W.Tapama.isBusy && W.Tapama.isBusy()) return 'dialogue';
  if (d.jumping || d.swimming || d.dying) return 'saut / nage';
  if (sm.isGrounded && !sm.isGrounded() && !(W.Vehicle && W.Vehicle.state === 'drive')) return 'en l\'air';
  const vs = W.Vehicle && W.Vehicle.state;
  if (vs && vs !== 'parked' && vs !== 'drive') return 'montée / descente de voiture';
  return '';
}

function snapshot() {
  const sm = W.SanctuaryMode, pp = sm && sm.playerPosition && sm.playerPosition();
  if (!pp) return null;
  const V = W.Vehicle, drive = !!(V && V.state === 'drive');
  const car = V && V.loaded && V.position ? { x: +V.position.x.toFixed(2), y: +V.position.y.toFixed(2), z: +V.position.z.toFixed(2), yaw: +V.yaw.toFixed(3) } : null;
  return {
    v: 1, t: Date.now(),
    pos: [+pp.x.toFixed(2), +pp.y.toFixed(2), +pp.z.toFixed(2)],
    yaw: +(sm.vehicle && sm.vehicle.getYaw ? sm.vehicle.getYaw() : 0).toFixed(3),
    camYaw: +(sm.vehicle && sm.vehicle.getCameraYaw ? sm.vehicle.getCameraYaw() : 0).toFixed(3),
    pitch: +(sm.vehicle && sm.vehicle.getPitch ? sm.vehicle.getPitch() : 0).toFixed(3),
    car, driving: drive, lab: 0,                                   // 0 : le joueur est dans le monde (le labo n'est PAS rouvert)
    hour: W.DayCycle && W.DayCycle.now ? +W.DayCycle.now().toFixed(3) : null,
  };
}

/** Enregistre un instantané ; `force` ignore la garde d'état sûr (sortie du jeu : on garde alors le dernier point sûr connu). */
function save(force) {
  if (!W || /[?&]noresume=1/.test(location.search)) return false;
  if (!W.GameUI || !W.GameUI.isInGame || !W.GameUI.isInGame()) return false;
  const why = unsafe(); st.why = why;
  if (why) {
    // scène non enregistrable (labo, dialogue, drone…) : on garde le dernier point sûr, MAIS on note si le labo est ouvert, pour ne le rouvrir que dans ce cas
    const labStage = W.Lab && W.Lab.isOpen ? ((W.Lab.state && W.Lab.state().stage) || 0) : 0;
    const base = st.last || read();
    if (base && (force || labStage)) {
      base.lab = labStage === 1 || labStage === 2 ? labStage : 0;
      if (W.DayCycle && W.DayCycle.now) base.hour = +W.DayCycle.now().toFixed(3);
      base.t = Date.now(); st.last = base; store.set(RESUME_KEY, JSON.stringify(base));
    }
    return false;
  }
  const snap = snapshot(); if (!snap) return false;
  st.last = snap; store.set(RESUME_KEY, JSON.stringify(snap)); st.saves++;
  return true;
}

function read() {
  try { return sanitizeSnapshot(JSON.parse(store.get(RESUME_KEY) || 'null')); } catch (_) { return null; }
}

function clear() { store.del(RESUME_KEY); st.last = null; st.applied = false; }

/** Reprise : à appeler quand le joueur choisit « Continuer ». Attend que le monde soit prêt, puis remet tout en place. */
function apply() {
  if (!W || st.applying || /[?&]noresume=1/.test(location.search)) return false;
  const snap = read();
  const labOpen = snap ? snap.lab : 0;                                              // étape du labo ouverte au moment du départ (0 = aucune) : plus de marqueur « open » périmé
  if (!snap) return false;
  st.applying = true; st.applied = false;
  let tries = 0;
  const step = () => {
    const sm = W.SanctuaryMode, d = sm && sm.debug ? sm.debug() : null;
    const carOk = !W.Vehicle || W.Vehicle.loaded || tries > 120;                     // la voiture se charge après la ville : on l'attend (une minute au plus) pour pouvoir la replacer
    const ready = d && d.active && d.ready && d.state === FOOT && carOk && W.MosqueScene && W.MosqueScene.loaded;
    if (!ready) { if (++tries < 240) { setTimeout(step, 500); return; } st.applying = false; return; }                 // 2 min d'attente au plus
    try { place(snap, labOpen); } catch (e) { console.warn('[Reprise]', e && e.message); }
    st.applying = false; st.applied = true;
  };
  setTimeout(step, 300);
  return true;
}

/** Hauteur des yeux sûre en (x, z) : le sol réel sous le point enregistré. Le décor change entre deux versions du jeu (maison déplacée, terrain retouché) : un joueur
 *  rechargé sous le sol ou dans le vide serait perdu. On cherche le sol juste sous ses pieds ; enterré ou dans le vide, on le remet sur la surface la plus haute. */
function safeEyeY(sm, x, y, z) {
  try {
    const cols = sm.vehicle.colliders(); if (!cols || !cols.length) return y;
    const eye = sm.vehicle.eyeHeight, rc = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
    const cast = (fromY) => { rc.set(new THREE.Vector3(x, fromY, z), down); rc.far = 400; const h = rc.intersectObjects(cols, false); return h.length ? h[0].point.y : null; };
    const under = cast(y + 1.5);                                                        // surface sous les pieds (étage, sol, plateforme)
    if (under !== null && under > y - eye - 3 && under < y - eye + 3) return under + eye;   // déjà cohérent : on garde la hauteur, recalée sur le sol
    const top = cast(y + 120);                                                          // enterré ou dans le vide : surface la plus haute
    return top !== null ? top + eye : y;
  } catch (_) { return y; }
}

function place(snap, labOpen) {
  const sm = W.SanctuaryMode, V = W.Vehicle;
  if (snap) {
    if (snap.hour !== null && W.DayCycle && W.DayCycle.setTime) W.DayCycle.setTime(snap.hour);
    snap.pos[1] = safeEyeY(sm, snap.pos[0], snap.pos[1], snap.pos[2]);
    if (snap.car && V) { if (V.restore) V.restore(snap.car.x, snap.car.z, snap.car.yaw, snap.car.y); else if (V.park) V.park(snap.car.x, snap.car.z, snap.car.yaw, snap.car.y); }   // la voiture est là où on l'a laissée (et n'est plus replacée devant la mosquée)
    if (snap.driving && snap.car && V) {
      // au volant : on remet le joueur à la portière puis il remonte (animation habituelle)
      const dbg = V.debug && V.debug();
      const stand = dbg && dbg.stand;
      if (stand) sm.teleportTo(stand[0], snap.car.y + sm.vehicle.eyeHeight, stand[2], snap.yaw);
      else sm.teleportTo(snap.pos[0], snap.pos[1], snap.pos[2], snap.yaw);
      let n = 0;                                                                         // les animations de la voiture se chargent à la demande : on réessaie jusqu'à ce que le joueur soit monté
      const board = () => { try { if (V.state === 'parked' && n++ < 12) { V.enter(); setTimeout(board, 900); } } catch (_) { /* reste à pied près de la voiture */ } };
      setTimeout(board, 900);
    } else {
      sm.teleportTo(snap.pos[0], snap.pos[1], snap.pos[2], snap.yaw);
    }
    if (sm.vehicle) { if (sm.vehicle.setCameraYaw) sm.vehicle.setCameraYaw(snap.camYaw); if (snap.pitch !== null && sm.vehicle.setPitch) sm.vehicle.setPitch(snap.pitch); if (sm.vehicle.snapCamera) sm.vehicle.snapCamera(); }
  }
  if (labOpen && W.Dispositif1 && W.Dispositif1.resumeLab) setTimeout(() => { try { W.Dispositif1.resumeLab(labOpen); } catch (e) { console.warn('[Reprise] labo', e && e.message); } }, snap && snap.driving ? 2600 : 900);
  console.log('[Reprise] partie reprise' + (snap ? ' : joueur ' + snap.pos.map((v) => Math.round(v)).join(', ') + (snap.driving ? ' · au volant' : '') : '') + (labOpen ? ' · laboratoire ' + labOpen + ' rouvert' : ''));
}

if (W) {
  const flush = () => { try { save(true); } catch (_) { /* rien */ } };
  setInterval(() => { try { if (!document.hidden) save(false); } catch (_) { /* rien */ } }, 2000);
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  window.addEventListener('taama:reset', clear);                   // nouvelle partie
  W.ResumeState = { apply, save: () => save(false), clear, read, debug: () => ({ dernier: st.last, raison: st.why, enregistrements: st.saves, reprise: st.applied, enCours: st.applying }) };
}
