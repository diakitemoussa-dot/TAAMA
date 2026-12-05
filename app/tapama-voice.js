/* ==========================================================
   VOIX DE TAPAMA — une voix de femme naturelle et expressive lit TOUTES ses répliques (radio, dialogues, laboratoire, dossier, aide, guide)
   ----------------------------------------------------------
   Fichiers audio préenregistrés (assets/audio/tapama/, générés par tools/gen-tapama-voice.mjs) : voix neuronale féminine, phrases dites une à une avec un rythme,
   une hauteur et des pauses selon l'humeur de la réplique et la ponctuation (joie, inquiétude, surprise, calme…). Chaque réplique est retrouvée par une clé calculée
   sur son texte d'origine (lineKey) ; le prénom du joueur n'est pas prononcé dans l'audio. La synthèse robotique du navigateur n'est plus utilisée : une réplique
   sans enregistrement reste silencieuse (texte à l'écran) jusqu'à la prochaine génération des fichiers (node tools/gen-tapama-voice.mjs).
   Le son passe par un analyseur : l'intensité réelle de la voix ouvre la bouche de Tapama (tapama-face.js). Respecte les réglages du jeu (volume général, « Couper tous les sons »).
   Désactivable : localStorage taama.voice = '0' ou ?novoice=1.
   API : window.TapamaVoice { line(texteOrigine, humeur), stop(), speaking, level(), lineKey(texte), recorded }. lineKey() est pure (testée sous Node).
   ========================================================== */
import { getLang } from './i18n.js?v=3';

/** Clé stable d'une réplique (texte français d'origine, avec {nom}) : FNV-1a 32 bits en hexadécimal. */
export function lineKey(raw) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

const AUDIO_BASE = 'assets/audio/tapama/';
let manifests = {}, manifestPs = {}, segTimer = 0, segAudio = null, token = 0, speakingAudio = false, busy = false;   // busy : une réplique est en cours (y compris les pauses entre ses phrases)
const off = () => { try { return localStorage.getItem('taama.voice') === '0' || /[?&]novoice=1/.test(location.search); } catch (_) { return false; } };
/* Un manifeste par langue : manifest.json (français) et manifest-en.json (voix anglaise). Les clés sont celles du texte FRANÇAIS d'origine. */
const mfile = (lg) => (lg === 'en' ? 'manifest-en.json?v=13' : 'manifest.json?v=17');
const loadManifest = (lg = getLang()) => manifestPs[lg] || (manifestPs[lg] = fetch(AUDIO_BASE + mfile(lg)).then((r) => (r.ok ? r.json() : {})).then((m) => (manifests[lg] = m)).catch(() => (manifests[lg] = {})));
if (typeof window !== 'undefined') setTimeout(() => { if (!off()) loadManifest(); }, 1500);

/* Analyse du son joué (pour animer la bouche de Tapama) : les phrases passent par un analyseur puis par un gain (volume du jeu). */
let actx = null, analyser = null, outGain = null, buf = null;
function audioGraph() {
  if (actx) return actx;
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
  try {
    actx = new AC(); analyser = actx.createAnalyser(); analyser.fftSize = 512; analyser.smoothingTimeConstant = 0.3;
    outGain = actx.createGain(); analyser.connect(outGain); outGain.connect(actx.destination); buf = new Uint8Array(analyser.fftSize);
  } catch (_) { actx = null; }
  return actx;
}
function stop() { token++; clearTimeout(segTimer); speakingAudio = false; busy = false; if (segAudio) { try { segAudio.pause(); } catch (_) {} segAudio = null; } }

/** Joue les phrases enregistrées l'une après l'autre (pauses du manifeste). */
function playSegments(segs, vol) {
  const my = ++token; busy = true;
  const step = (i) => {
    if (my !== token || i >= segs.length) { if (my === token) { speakingAudio = false; busy = false; } return; }
    const a = new Audio(AUDIO_BASE + segs[i].f); segAudio = a;
    // Analyseur seulement si le contexte audio tourne réellement. Sur iPhone il reste « suspendu » sans geste de l'utilisateur
    // (et après une vidéo) : la voix passerait alors dans un circuit muet. Dans ce cas on joue l'élément directement.
    const ctx = audioGraph();
    let routed = false;
    if (ctx) {
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      if (ctx.state === 'running') { try { outGain.gain.value = Math.min(1, vol); ctx.createMediaElementSource(a).connect(analyser); routed = true; } catch (_) {} }
    }
    if (!routed) a.volume = Math.min(1, vol);
    a._direct = !routed;                                          // joué sans analyseur : son volume suit les réglages en direct (voir 'settings:changed')
    // Une phrase se termine toujours : fin normale, erreur, ou délai de sécurité (durée + 2 s). Sans cela, « Tapama parle »
    // restait vrai et le jeu (dialogues, déplacements) attendait indéfiniment.
    let done = false, watchdog = 0;
    const next = (delay) => {
      if (done) return; done = true; clearTimeout(watchdog);
      if (my === token) { speakingAudio = false; segTimer = setTimeout(() => step(i + 1), delay); }
    };
    a.onplaying = () => { if (my === token) speakingAudio = true; };
    a.onended = () => next(segs[i].gap || 0);
    a.onerror = () => next(0);
    a.play().then(() => {
      const limit = (isFinite(a.duration) && a.duration > 0 ? a.duration : 6) * 1000 + 2000;
      watchdog = setTimeout(() => next(0), limit);
    }).catch(() => { if (my === token) { speakingAudio = false; busy = false; } done = true; });   // lecture refusée (autoplay) : on ne bloque personne
  };
  step(0);
}

/** Réplique de Tapama : raw = texte français d'origine (avec {nom}), mood = humeur (informatif). Renvoie true si une voix enregistrée va être jouée. */
function line(raw, mood) {
  if (off() || !raw) return false;
  stop();
  const GA = window.GameAudio; const g = GA && GA.gain ? GA.gain('master') : 1;
  if (g <= 0) return false;                                           // son coupé
  const lg = getLang(), my = token;                                   // la voix suit la langue du jeu : française (FR) ou anglaise (EN)
  const play = () => { if (my !== token) return false; const m = manifests[lg]; const segs = m && m[lineKey(raw)]; if (!segs || !segs.length) return false; playSegments(segs, g); return true; };
  if (manifests[lg]) return play();
  busy = true; loadManifest(lg).then(() => { if (my === token) busy = false; play(); });                                    // première réplique avant le chargement du manifeste : elle est jouée dès qu'il arrive
  return true;
}

/* Options › Audio : le volume (ou « Couper tous les sons ») change aussi la phrase en cours, pas seulement la suivante. */
if (typeof window !== 'undefined') window.addEventListener('settings:changed', () => {
  const GA = window.GameAudio; const g = GA && GA.gain ? Math.min(1, GA.gain('master')) : 1;
  try { if (outGain) outGain.gain.value = g; if (segAudio && segAudio._direct) segAudio.volume = g; } catch (_) {}
});

if (typeof window !== 'undefined') window.TapamaVoice = {
  line, stop, lineKey,
  get enabled() { return !off(); },
  get speaking() { return speakingAudio; },
  get busy() { return busy; },
  /** Promesse résolue quand Tapama a fini de parler (ou après au plus maxMs) : le laboratoire attend la fin de sa phrase avant de passer à la suite. */
  whenDone(maxMs = 20000) {
    return new Promise((res) => {
      if (!busy) { res(); return; }
      const t0 = performance.now(), iv = setInterval(() => { if (!busy || performance.now() - t0 > maxMs) { clearInterval(iv); res(); } }, 100);
    });
  },
  get recorded() { const m = manifests[getLang()]; return m ? Object.keys(m).length : 0; },
  /** Intensité de la voix en ce moment (0..1) : sert à ouvrir la bouche de Tapama. */
  level() {
    if (!speakingAudio || !analyser) return 0;
    analyser.getByteTimeDomainData(buf); let sum = 0;
    for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    return Math.min(1, Math.sqrt(sum / buf.length) * 7);
  },
};
