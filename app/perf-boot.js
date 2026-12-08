/* ==========================================================
   MESURE (?perf=1) — journal de la console, chronométré, pour l'encadré de app/perf-hud.js
   ----------------------------------------------------------
   Script classique, chargé dans <head> AVANT les modules du jeu : il copie chaque message de la console (et chaque erreur) avec l'heure
   écoulée depuis l'ouverture de la page. Sur un téléphone sans câble, l'encadré montre ainsi dans quel ordre le jeu charge ses éléments
   et combien de temps chaque étape prend. Sans « ?perf=1 » dans l'adresse : aucun effet.
   ========================================================== */
(function () {
  try {
    if (!/[?&]perf=1/.test(location.search)) return;
    var log = window.__perfLog = [];
    var push = function (lvl, args) {
      try {
        var s = Array.prototype.map.call(args, function (a) { return (a && a.message) ? a.message : (typeof a === 'object' ? '' : String(a)); }).join(' ').trim();
        if (!s) return;
        log.push({ t: performance.now(), lvl: lvl, msg: s.slice(0, 120) });
        if (log.length > 60) log.shift();
      } catch (_) { /* jamais d'effet sur le jeu */ }
    };
    ['log', 'info', 'warn', 'error'].forEach(function (k) {
      var orig = console[k];
      console[k] = function () { push(k, arguments); return orig.apply(console, arguments); };
    });
    window.addEventListener('error', function (e) { push('error', ['ERREUR ' + (e.message || '')]); });
    window.addEventListener('unhandledrejection', function (e) { push('error', ['PROMESSE ' + ((e.reason && e.reason.message) || e.reason || '')]); });
  } catch (_) { /* rien */ }
})();
