/* ==========================================================
   THÈME « ENCRE ET CRAYON » DE L'INTERFACE
   ----------------------------------------------------------
   Script classique chargé dans <head>, avant tous les autres : habille TOUTE l'interface comme une illustration dessinée à la main
   (même style que le rendu 3D, app/sketch-style.js) :
     • police manuscrite, contours à l'encre, ombres décalées pleines, coins irréguliers ;
     • hachures au crayon dans les panneaux, bords légèrement tremblés (filtre SVG) ;
     • grain de papier par-dessus l'écran.
   La feuille de style est ajoutée au document ET à chaque Shadow DOM (les écrans de game-ui.js y vivent) via attachShadow.
   Désactivation : ?noink=1 dans l'adresse, ou localStorage 'taama.ink' = '0'.
   ========================================================== */
(function () {
  'use strict';
  try { if (/[?&]noink=1/.test(location.search) || localStorage.getItem('taama.ink') === '0') return; } catch (_) { /* stockage indisponible */ }

  var INK = '#1d1209';
  var CSS = [
    /* police manuscrite partout (les icônes SVG ne sont pas du texte) */
    "*:not(svg):not(svg *){font-family:'Patrick Hand','Kalam','Segoe Print','Bradley Hand','Comic Sans MS',cursive !important;font-size-adjust:0.5;letter-spacing:.01em}",
    /* boutons : contour d'encre, ombre pleine décalée, coins de dessinateur */
    "button:not(.mq-circle):not([class*=close]):not([class*=quit]),.btn,[role=button]:not(.mq-circle){border:2.5px solid " + INK + " !important;border-radius:15px 7px 16px 8px / 8px 16px 7px 15px !important;box-shadow:3px 3px 0 " + INK + " !important;filter:url(#ink-wobble)}",
    "button.mq-circle,button[class*=close],button[class*=quit]{border:2.5px solid " + INK + " !important;box-shadow:2px 3px 0 " + INK + " !important;filter:url(#ink-wobble)}",
    "button:active,.btn:active{transform:translate(2px,2px);box-shadow:1px 1px 0 " + INK + " !important}",
    /* panneaux, cartes, bulles : encre + double trait + hachures */
    ".card,.glass,.panel,.gm-card,.gm-models-card,[class*=toast],[class*=-card]:not(button),[class*=modal]:not([class*=close]),[style*=\"border-radius\"][style*=\"background\"][style*=\"padding\"]:not(button){border:2.5px solid " + INK + " !important;border-radius:16px 8px 18px 9px / 9px 18px 8px 16px !important;box-shadow:0 0 0 1.5px rgba(248,243,234,.28),4px 5px 0 " + INK + " !important;background-image:repeating-linear-gradient(135deg,rgba(29,18,9,.16) 0 1px,transparent 1px 7px) !important;filter:url(#ink-wobble)}",
    /* traits fins des cadres existants : plus francs, couleur d'encre */
    "[style*=\"border:1px solid\"]{border-width:2px !important}",
    /* texte clair sur fond sombre : léger liseré d'encre pour la lisibilité (comme un titre dessiné) */
    "h1,h2,h3{text-shadow:1px 1px 0 rgba(29,18,9,.55)}",
    /* texte sombre sur fond clair (boutons dorés, cartes claires) : aucune ombre, elle le rendait presque illisible */
    "button,button *,.btn,.btn *,[role=button],[role=button] *{text-shadow:none !important}",
    /* barres de progression / curseurs : trait d'encre */
    "[role=progressbar],progress,[class*=bar]:not([class*=toolbar]){outline:2px solid " + INK + ";outline-offset:-1px}",
    /* focus visible : trait de crayon épais */
    "button:focus-visible,[role=button]:focus-visible{outline:3px dashed #f9d58b !important;outline-offset:3px}"
  ].join('\n');

  // filtre de tremblement du trait (léger : ~1,3 px de déplacement) — défini une fois par arbre DOM car les url(#id) y sont locales
  var WOBBLE = '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute;width:0;height:0" aria-hidden="true" focusable="false">' +
    '<filter id="ink-wobble" x="-3%" y="-3%" width="106%" height="106%"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7" result="n"/>' +
    '<feDisplacementMap in="SourceGraphic" in2="n" scale="1.3" xChannelSelector="R" yChannelSelector="G"/></filter></svg>';

  function addTo(root, isShadow) {
    try {
      var st = document.createElement('style'); st.setAttribute('data-ink', ''); st.textContent = CSS;
      var holder = document.createElement('div'); holder.innerHTML = WOBBLE;
      if (isShadow) { root.appendChild(st); root.appendChild(holder.firstChild); }
      else { (document.head || document.documentElement).appendChild(st); document.documentElement.appendChild(holder.firstChild); }
    } catch (_) { /* thème facultatif : jamais bloquant */ }
  }

  // polices manuscrites (Google Fonts, comme les polices actuelles) — repli sur cursive du système hors connexion
  var link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = 'https://fonts.googleapis.com/css2?family=Patrick+Hand&family=Kalam:wght@400;700&display=swap';
  (document.head || document.documentElement).appendChild(link);

  addTo(document, false);

  // chaque Shadow DOM ouvert reçoit la même feuille
  var orig = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    var root = orig.call(this, init);
    if (init && init.mode === 'open') {
      addTo(root, true);
      // game-ui.js réécrit le contenu de sa racine (innerHTML) : on remet la feuille d'encre dès qu'elle disparaît
      var busy = false;
      new MutationObserver(function () {
        if (busy || root.querySelector('style[data-ink]')) return;
        busy = true; addTo(root, true); busy = false;
      }).observe(root, { childList: true });
    }
    return root;
  };

  // grain de papier + vignette par-dessus tout l'écran (ne bloque aucun clic)
  function paper() {
    var d = document.createElement('div'); d.id = 'ink-paper'; d.setAttribute('aria-hidden', 'true');
    var noise = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.1  0 0 0 0 0.06  0 0 0 0 0.03  0 0 0 0.55 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")";
    d.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:none;opacity:.34;mix-blend-mode:multiply;background:' + noise + ',radial-gradient(ellipse at 50% 45%,transparent 55%,rgba(29,18,9,.35) 100%)';
    document.body.appendChild(d);
  }
  if (document.body) paper(); else document.addEventListener('DOMContentLoaded', paper);

  window.InkTheme = { css: CSS };
})();
