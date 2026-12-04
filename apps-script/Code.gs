/* ==========================================================
   TAAMA — joueurs dans la feuille « Taama joueurs » (onglet « Joueurs »)
   ----------------------------------------------------------
   À coller dans la feuille : Extensions → Apps Script. Puis Déployer → Application Web
   (exécuter en tant que : moi ; accès : tout le monde). Voir LISEZ-MOI.md.
   Le jeu envoie un POST (texte JSON) par profil : une ligne par appareil, identifiant en colonne B.
   Colonnes A à F = celles de « Bamako Drive joueur » ; G à L = âge, langue, temps de jeu, chapitre, séquence, découvertes.
   ========================================================== */

var SHEET_NAME = 'Joueurs';
var NOTES_SHEET = 'Notes';
var NOTES_COLUMNS = ['Date', 'Nom', 'ID appareil', 'Source', 'Note', 'ID note'];
var NOTE_SOURCE_RE = /^[a-z0-9_\-]{1,20}$/i;
var TZ = 'Africa/Bamako';
/* Missions (mêmes identifiants que MISSIONS dans app/game-save.js) : une colonne = date de la 1re réussite. */
var MISSIONS = [
  ['ouverture', 'Appel de Tapama'], ['repere', 'Dispositif 1 repéré'], ['active', 'Dispositif 1 activé'],
  ['pris', 'Dispositif 1 récupéré'], ['labo1', 'Laboratoire 1'], ['dossier', 'Dossier'],
  ['biblio', 'Bibliothèque (dispositif 2)'], ['labo2', 'Laboratoire 2'], ['crepissage', 'Crépissage'],
  ['fin', 'Fin du chapitre 1']
];
var SEQ_FIRST = 3, SEQ_LAST = 12;     // une colonne de temps (minutes) par séquence
var BASE_COLUMNS = ['Nom', 'ID appareil', 'Nombre de fois', 'Première visite', 'Dernière visite', 'Appareil',
  'Âge', 'Langue', 'Temps de jeu (min)', 'Chapitre', 'Séquence', 'Découvertes'];
var COLUMNS = buildColumns();
var BASE_N = BASE_COLUMNS.length;     // 12 : A à L
var MISSION_AT = BASE_N + 1;          // index de la 1re colonne mission (après « Dernière étape » en M)
var SEQ_AT = MISSION_AT + MISSIONS.length;

function buildColumns() {
  var cols = BASE_COLUMNS.concat(['Dernière étape']);
  for (var i = 0; i < MISSIONS.length; i++) cols.push(MISSIONS[i][1]);
  for (var s = SEQ_FIRST; s <= SEQ_LAST; s++) cols.push('Temps séq. ' + s + ' (min)');
  return cols;
}
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var NAME_RE = /^[\p{L}\p{N} .'\-]{1,40}$/u;
var DEVICE_RE = /^(Windows|iOS|Android|Mac|Linux|Autre) · (souris|tactile)$/;

/** Entier dans [min, max], sinon '' (case vide dans la feuille). */
function intIn(v, min, max) {
  return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= min && v <= max ? v : '';
}

/** Valide le JSON reçu. Retourne { ok, data } ou { ok:false, error }. */
function parsePayload(raw) {
  var body;
  try { body = JSON.parse(raw); } catch (err) { return { ok: false, error: 'bad_json' }; }
  if (!body || typeof body !== 'object') return { ok: false, error: 'bad_body' };
  if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) return { ok: false, error: 'id_invalid' };
  var name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : '';
  if (!NAME_RE.test(name)) return { ok: false, error: 'name_invalid' };
  var age = intIn(Number(body.age), 1, 120);
  if (age === '') return { ok: false, error: 'age_invalid' };
  var p = body.progress && typeof body.progress === 'object' ? body.progress : {};
  var discoveries = Array.isArray(p.discoveries) ? Math.min(999, p.discoveries.length) : intIn(p.discoveries, 0, 999);
  var missions = {};
  if (p.missions && typeof p.missions === 'object') {
    for (var m = 0; m < MISSIONS.length; m++) {
      var iso = p.missions[MISSIONS[m][0]];
      if (typeof iso === 'string' && iso.length <= 40 && !isNaN(Date.parse(iso))) missions[MISSIONS[m][0]] = iso;
    }
  }
  var seqMin = {};
  if (p.seqMs && typeof p.seqMs === 'object') {
    for (var q = SEQ_FIRST; q <= SEQ_LAST; q++) {
      var ms = p.seqMs[q];
      if (typeof ms === 'number' && isFinite(ms) && ms > 0) seqMin[q] = Math.round(Math.min(ms, 1e10) / 60000);
    }
  }
  var lastStep = typeof p.lastStep === 'string' ? p.lastStep.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  var note = null;
  if (body.note && typeof body.note === 'object') {
    var text = typeof body.note.texte === 'string' ? body.note.texte.replace(/\s+/g, ' ').trim() : '';
    if (text.length < 1 || text.length > 300) return { ok: false, error: 'note_invalid' };
    note = {
      text: text,
      id: typeof body.note.id === 'string' && body.note.id.length <= 60 ? body.note.id : '',
      source: typeof body.note.source === 'string' && NOTE_SOURCE_RE.test(body.note.source) ? body.note.source : 'jeu'
    };
  }
  return {
    ok: true,
    data: {
      note: note,
      id: body.id,
      name: name,
      age: age,
      lang: body.lang === 'en' ? 'English' : 'Français',
      progress: {
        minutes: typeof p.playMs === 'number' && isFinite(p.playMs) && p.playMs >= 0 ? Math.round(Math.min(p.playMs, 1e10) / 60000) : '',
        chapter: intIn(p.chapter, 0, 99),
        sequence: intIn(p.sequence, 0, 99),
        discoveries: discoveries,
        missions: missions,
        seqMin: seqMin,
        lastStep: lastStep,
        newVisit: p.newVisit === true,
        deviceLabel: typeof p.deviceLabel === 'string' && DEVICE_RE.test(p.deviceLabel) ? p.deviceLabel : ''
      }
    }
  };
}

/** Empêche une cellule d'être lue comme une formule (=, +, -, @). */
function safeCell(v) {
  var s = String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function fmtDate(d) {
  return Utilities.formatDate(d, TZ, 'dd/MM/yyyy HH:mm:ss');
}

/** Ligne complète (A à AG). existing = ligne déjà présente (valeurs) ou null.
 *  La première visite et la date d'une mission déjà réussie ne sont jamais réécrites ; une case sans nouvelle valeur garde l'ancienne. */
function buildRow(d, now, existing) {
  var prev = existing && Number(existing[2]) > 0 ? Number(existing[2]) : 0;
  var count = existing ? Math.max(1, prev + (d.progress.newVisit ? 1 : 0)) : 1;
  var first = existing && existing[3] ? existing[3] : fmtDate(now);
  var pr = d.progress;
  var row = [
    safeCell(d.name), d.id, count, first, fmtDate(now), safeCell(pr.deviceLabel), d.age, d.lang,
    pr.minutes, pr.chapter, pr.sequence, pr.discoveries
  ];
  var old = function (i) { return existing && existing[i] !== undefined ? existing[i] : ''; };
  row.push(pr.lastStep ? safeCell(pr.lastStep) : old(BASE_N));
  for (var m = 0; m < MISSIONS.length; m++) {
    var had = old(MISSION_AT + m);
    var iso = pr.missions[MISSIONS[m][0]];
    row.push(had !== '' ? had : (iso ? fmtDate(new Date(iso)) : ''));
  }
  for (var s = SEQ_FIRST; s <= SEQ_LAST; s++) {
    var v = pr.seqMin[s];
    row.push(v !== undefined ? v : old(SEQ_AT + s - SEQ_FIRST));
  }
  return row;
}

function getSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
}

/** En-tête : écrit toutes les colonnes si la feuille est vide, sinon ajoute seulement celles qui manquent (G et suivantes). */
function ensureHeader(sh) {
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
    return;
  }
  var head = sh.getRange(1, 1, 1, COLUMNS.length).getValues()[0];
  for (var i = 6; i < COLUMNS.length; i++) {
    if (!head[i]) sh.getRange(1, i + 1, 1, 1).setValues([[COLUMNS[i]]]);
  }
}

/** Crée ou met à jour la ligne du joueur (recherche par identifiant en colonne B). */
function upsertPlayer(d, now) {
  var sh = getSheet();
  ensureHeader(sh);
  var last = sh.getLastRow();
  var found = -1;
  if (last >= 2) {
    var ids = sh.getRange(2, 2, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === d.id) { found = i; break; }
    }
  }
  if (found >= 0) {
    var row = found + 2;
    var existing = sh.getRange(row, 1, 1, COLUMNS.length).getValues()[0];
    sh.getRange(row, 1, 1, COLUMNS.length).setValues([buildRow(d, now, existing)]);
    return { created: false };
  }
  sh.getRange(last + 1, 1, 1, COLUMNS.length).setValues([buildRow(d, now, null)]);
  return { created: true };
}

/** Ajoute une note du joueur dans l'onglet « Notes » (une ligne par note ; un renvoi de la même note est ignoré). */
function addNote(d, now) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(NOTES_SHEET) || ss.insertSheet(NOTES_SHEET);
  if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, NOTES_COLUMNS.length).setValues([NOTES_COLUMNS]);
  var last = sh.getLastRow();
  if (d.note.id && last >= 2) {
    var ids = sh.getRange(2, 6, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === d.note.id) return { duplicate: true };
  }
  sh.getRange(last + 1, 1, 1, NOTES_COLUMNS.length).setValues([[fmtDate(now), safeCell(d.name), d.id, d.note.source, safeCell(d.note.text), d.note.id]]);
  return { duplicate: false };
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Le jeu envoie ici un profil (POST). */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var parsed = parsePayload(e && e.postData ? e.postData.contents : '');
    if (!parsed.ok) return json({ ok: false, error: parsed.error });
    if (parsed.data.note) {
      var n = addNote(parsed.data, new Date());
      return json({ ok: true, note: true, duplicate: n.duplicate });
    }
    var r = upsertPlayer(parsed.data, new Date());
    return json({ ok: true, created: r.created });
  } catch (err) {
    return json({ ok: false, error: 'server_error' });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/** Vérification : ouvrir l'adresse du script dans le navigateur affiche ceci. */
function doGet() {
  return json({ ok: true, service: 'taama-joueurs' });
}
