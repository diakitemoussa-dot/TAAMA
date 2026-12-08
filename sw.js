/* ==========================================================
   TAAMA — service worker (application installable)
   ----------------------------------------------------------
   • Code, styles, images et polices : « mis à jour en arrière-plan » (la page
     s'affiche tout de suite depuis le cache, la nouvelle version arrive au
     lancement suivant).
   • Pages HTML : réseau d'abord, cache en secours (pas de version périmée).
   • Modèles 3D, vidéos, sons : JAMAIS mis en cache (trop lourds pour le
     stockage d'un téléphone) — ils restent chargés depuis le réseau.
   Changer CACHE_VERSION à chaque mise en ligne qui modifie les fichiers
   précachés, pour purger l'ancien cache.
   ========================================================== */
const CACHE_VERSION = 'taama-v52';
const CACHE = CACHE_VERSION;
const SHELL = ['./', './index.html', './manifest.json'];

const CODE_EXT = /\.(js|mjs|css|json|png|jpe?g|webp|svg|woff2?|ttf)$/i;
const NEVER_CACHE = /\.(glb|gltf|bin|ktx2|mp4|webm|mp3|ogg|wav|m4a)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;               // autres sites : réseau normal
  if (NEVER_CACHE.test(url.pathname)) return;                    // gros fichiers : réseau seulement

  // Pages : réseau d'abord, cache en secours (hors ligne)
  if (req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/')) {
    event.respondWith(
      fetch(req)
        .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; })
        .catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
    );
    return;
  }

  // Code et images : servi depuis le cache tout de suite, mis à jour en arrière-plan
  if (CODE_EXT.test(url.pathname)) {
    event.respondWith(
      caches.open(CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const net = fetch(req).then((res) => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          }).catch(() => cached);
          return cached || net;
        })
      )
    );
  }
});
