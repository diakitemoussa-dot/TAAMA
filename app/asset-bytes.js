/* ==========================================================
   TÉLÉCHARGEMENT UNIQUE D'UN FICHIER — un même modèle n'est téléchargé qu'une fois
   ----------------------------------------------------------
   drone.glb était demandé deux fois au démarrage (écran d'accueil et aperçu du personnage) : deux téléchargements
   concurrents sur le réseau mobile. fetchOnce(url) renvoie toujours la même promesse ; en cas d'échec, la prochaine
   demande recommence (rien n'est gardé en mémoire pour un fichier qui n'est pas arrivé).
   ========================================================== */
const pending = new Map();
export function fetchOnce(url) {
  if (!pending.has(url)) {
    const p = fetch(url).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status + ' · ' + url); return r.arrayBuffer(); });
    p.catch(() => pending.delete(url));
    pending.set(url, p);
  }
  return pending.get(url);
}

/** Comme loader.load(url, onLoad, undefined, onError), mais le fichier passe par fetchOnce : une seule requête réseau. */
export function parseOnce(loader, url, onLoad, onError) {
  const fail = (e) => { if (onError) onError(e); else console.error('[Chargement]', url, e); };
  fetchOnce(url).then((buf) => loader.parse(buf, url.replace(/[^/]*$/, ''), onLoad, fail)).catch(fail);
}
