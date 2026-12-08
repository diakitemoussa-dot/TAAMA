/* ==========================================================
   AFFICHAGE DE PERFORMANCE (?perf=1) — pour mesurer le jeu sur de vrais téléphones
   ----------------------------------------------------------
   Sans « ?perf=1 » dans l'adresse, ce module ne fait rien. Avec : un petit encadré en haut à gauche, rafraîchi chaque seconde :
     • images/s (moyenne de la dernière seconde), pire seconde sur 30 s, temps d'image (moyenne et pire 5 %) ;
     • appels de dessin, triangles dessinés, géométries et textures en mémoire vidéo (renderer.info) ;
     • mémoire JavaScript (Chrome/Android seulement : Safari ne l'expose pas) ;
     • cases de ville affichées (bulle de 400 m), foule active, résolution réelle de dessin.
   Toutes les 10 s, une ligne « [Perf] … » est écrite dans la console ; window.PerfHud.report() renvoie le résumé de la séance.
   Un appui long (1 s) sur l'encadré le masque / l'affiche. Aucun effet sur le jeu : il lit seulement des compteurs.
   ========================================================== */
const on = (() => { try { return new URLSearchParams(location.search).get('perf') === '1'; } catch (_) { return false; } })();

if (on) {
  const box = document.createElement('div');
  box.id = 'perfHud';
  box.style.cssText = 'position:fixed;top:max(6px,env(safe-area-inset-top));left:max(6px,env(safe-area-inset-left));z-index:2147483000;'
    + 'background:rgba(0,0,0,.72);color:#9f9;font:11px/1.35 ui-monospace,Menlo,Consolas,monospace;padding:5px 7px;border-radius:6px;'
    + 'white-space:pre;pointer-events:auto;user-select:none;-webkit-user-select:none;max-width:70vw';
  const attach = () => document.body.appendChild(box);
  if (document.body) attach(); else addEventListener('DOMContentLoaded', attach);

  // journal de chargement (messages de la console avec l'heure, voir app/perf-boot.js) : en bas à gauche, ne bloque pas les doigts
  const logBox = document.createElement('div');
  logBox.id = 'perfLog';
  logBox.style.cssText = 'position:fixed;bottom:max(6px,env(safe-area-inset-bottom));left:max(6px,env(safe-area-inset-left));z-index:2147483000;'
    + 'background:rgba(0,0,0,.66);color:#cfc;font:9px/1.3 ui-monospace,Menlo,Consolas,monospace;padding:4px 6px;border-radius:5px;'
    + 'white-space:pre;pointer-events:none;max-width:78vw;overflow:hidden';
  const attachLog = () => document.body.appendChild(logBox);
  if (document.body) attachLog(); else addEventListener('DOMContentLoaded', attachLog);
  const paintLog = () => {
    const L = window.__perfLog || [];
    logBox.textContent = L.slice(-12).map((e) => `${(e.t / 1000).toFixed(1).padStart(5)}s ${e.lvl === 'error' ? '✖' : e.lvl === 'warn' ? '⚠' : ' '} ${e.msg}`).join('\n');
  };

  let hidden = false, pressT = 0;
  box.addEventListener('pointerdown', () => { pressT = setTimeout(() => { hidden = !hidden; box.style.opacity = hidden ? '0.15' : '1'; logBox.style.opacity = hidden ? '0.15' : '1'; }, 1000); });
  const cancel = () => clearTimeout(pressT);
  box.addEventListener('pointerup', cancel); box.addEventListener('pointercancel', cancel); box.addEventListener('pointerleave', cancel);

  // interrupteurs de mesure présents dans l'adresse (voir docs/mesure-performance.md)
  const FLAGS = ['noshadows=1', 'notrees=1', 'nowater=1', 'nofoule=1', 'nostyle=1', 'nomud=1', 'nopirogue=1', 'noroads=1', 'bubble=0', 'dpr=[0-9.]+', 'quality=[a-z]+', 'q=[a-z]+']
    .map((f) => { const m = new RegExp('[?&](' + f + ')').exec(location.search); return m ? m[1] : ''; }).filter(Boolean).join(' ');
  const secs = [];                       // fps de chaque seconde (30 dernières)
  const frames = [];                     // durées d'image (ms) de la seconde en cours
  const all = { fps: [], ms: [], heapMax: 0, calls: 0, tris: 0, samples: 0 };
  let last = performance.now(), t0 = last, tick = last, tenS = last;
  const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
  const info = () => {
    const M = window.MosqueScene, r = M && M.renderer, i = r && r.info;
    const px = r ? r.getPixelRatio() : 0;
    return {
      calls: i ? i.render.calls : 0, tris: i ? i.render.triangles : 0, geos: i ? i.memory.geometries : 0, tex: i ? i.memory.textures : 0,
      px: r ? `${Math.round(innerWidth * px)}×${Math.round(innerHeight * px)} (×${px.toFixed(2)})` : '?',
      heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
      cells: window.CityBubble ? window.CityBubble.stats() : null,
      crowd: window.Foule ? window.Foule.active : null,
      game: !!(window.SanctuaryMode && window.SanctuaryMode.isActive && window.SanctuaryMode.isActive()),
    };
  };

  // Gels : à chaque image de plus de 400 ms, on note combien de programmes shader existent et combien de lumières sont dans la scène.
  // Si « programmes » grimpe au moment du gel, c'est une recompilation (lumière ou matériau ajoutés après le préchauffage).
  let progPrev = -1;
  const lightCount = () => { const M = window.MosqueScene; let p = 0, s = 0, o = 0; if (M && M.scene) M.scene.traverse((n) => { if (n.isPointLight) p++; else if (n.isSpotLight) s++; else if (n.isLight) o++; }); return `${p} points · ${s} spots · ${o} autres`; };
  const loop = (now) => {
    const dt = now - last;
    try {
      const M = window.MosqueScene, r = M && M.renderer, np = r && r.info.programs ? r.info.programs.length : -1;
      if (dt > 400 || (progPrev >= 0 && np !== progPrev)) console.info(`[Gel] image ${Math.round(dt)} ms · programmes ${np}${progPrev >= 0 && np !== progPrev ? ' (' + (np - progPrev > 0 ? '+' : '') + (np - progPrev) + ')' : ''} · lumières ${lightCount()}`);
      progPrev = np;
    } catch (_) {}
    frames.push(dt); last = now;
    if (now - tick >= 1000) {
      const fps = Math.round((frames.length * 1000) / (now - tick)), avg = frames.reduce((a, b) => a + b, 0) / frames.length, p95 = pct(frames, 0.95);
      secs.push(fps); if (secs.length > 30) secs.shift();
      all.fps.push(fps); all.ms.push(avg); const d = info(); all.heapMax = Math.max(all.heapMax, d.heap || 0); all.calls = Math.max(all.calls, d.calls); all.tris = Math.max(all.tris, d.tris); all.samples++;
      box.textContent = [
        `${fps} i/s   pire 30 s : ${Math.min(...secs)}`,
        `image ${avg.toFixed(1)} ms  (pire 5 % : ${p95.toFixed(0)} ms)`,
        `dessin ${d.calls} appels · ${(d.tris / 1000).toFixed(0)} k tri`,
        `GPU ${d.geos} géom. · ${d.tex} tex.`,
        `mémoire JS ${d.heap === null ? 'n/d (Safari)' : d.heap + ' Mo'}`,
        `rendu ${d.px}`,
        d.cells ? `ville ${d.cells.shown}/${d.cells.cells} cases${d.crowd !== null ? ' · foule ' + d.crowd : ''}` : '',
        d.game ? 'partie en cours' : 'menu / hors partie',
        FLAGS ? 'coupés : ' + FLAGS : '',
      ].filter(Boolean).join('\n');
      paintLog();
      frames.length = 0; tick = now;
      if (now - tenS >= 10000) { tenS = now; try { console.info(`[Perf] ${fps} i/s (pire 30 s ${Math.min(...secs)}) · ${avg.toFixed(1)} ms · ${d.calls} appels · ${Math.round(d.tris / 1000)}k tri · géom ${d.geos} · tex ${d.tex} · JS ${d.heap ?? 'n/d'} Mo · ${d.game ? 'partie' : 'menu'}`); } catch (_) {} }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  window.PerfHud = {
    /** Résumé de la séance : médiane et minimum d'images/s, pic de mémoire JS, pic d'appels de dessin et de triangles. */
    report: () => ({
      dureeS: Math.round((performance.now() - t0) / 1000), echantillons: all.samples,
      fpsMedian: pct(all.fps, 0.5), fpsMin: all.fps.length ? Math.min(...all.fps) : 0, fps10pct: pct(all.fps, 0.1),
      msMoyen: +(all.ms.reduce((a, b) => a + b, 0) / Math.max(1, all.ms.length)).toFixed(1),
      memoireJsMaxMo: all.heapMax || null, appelsMax: all.calls, trianglesMax: all.tris,
      appareil: navigator.userAgent, ecran: `${innerWidth}×${innerHeight} ×${devicePixelRatio}`,
    }),
  };
}
