// Service worker : fonctionnement hors connexion.
// BUILD est remplacé automatiquement par l'identifiant du commit lors de la publication,
// ce qui force la mise à jour de l'application à chaque nouvelle version.
const BUILD = '__BUILD__';
const SHELL = `dae-shell-${BUILD}`;
const DATA = 'dae-data';
const KEEP_DATA_VERSIONS = 2;

const ASSETS = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/data.js', 'js/geo.js', 'js/hours.js', 'js/guide.js', 'js/map.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/qsenord-logo.png',
  'fonts/inter-var-latin.woff2'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('dae-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function pruneData(currentVersion) {
  const c = await caches.open(DATA);
  const keys = await c.keys();
  const versions = [...new Set(keys.map((r) => (/\/t\/([0-9a-f]{16})\//.exec(r.url) || [])[1]).filter(Boolean))];
  const keep = new Set([currentVersion]);
  // conserve aussi la version précédente la plus présente (usage hors connexion)
  for (const v of versions) if (keep.size < KEEP_DATA_VERSIONS && v !== currentVersion) keep.add(v);
  await Promise.all(keys.filter((r) => { const v = (/\/t\/([0-9a-f]{16})\//.exec(r.url) || [])[1]; return v && !keep.has(v); }).map((r) => c.delete(r)));
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // services externes : pas de cache ici

  // Tuiles de données : immuables (version dans le chemin) => cache d'abord
  if (/\/data\/t\/[0-9a-f]{16}\//.test(url.pathname)) {
    e.respondWith(caches.open(DATA).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok) await c.put(req, r.clone());
      return r;
    }));
    return;
  }
  // Métadonnées : réseau d'abord, cache en secours
  if (url.pathname.endsWith('/data/meta.json')) {
    e.respondWith((async () => {
      const c = await caches.open(DATA);
      try {
        const r = await fetch(req, { cache: 'no-cache' });
        if (r.ok) {
          await c.put(req, r.clone());
          r.clone().json().then((m) => m?.version && pruneData(m.version)).catch(() => {});
        }
        return r;
      } catch {
        const hit = await c.match(req, { ignoreSearch: true });
        if (hit) return hit;
        throw new Error('hors connexion');
      }
    })());
    return;
  }
  // Application : réseau d'abord pour la page, cache d'abord + mise à jour pour le reste
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => { const copy = r.clone(); if (r.ok) caches.open(SHELL).then((c) => c.put('index.html', copy)); return r; })
      .catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => {
    const net = fetch(req).then((r) => { const copy = r.clone(); if (r.ok) caches.open(SHELL).then((c) => c.put(req, copy)); return r; });
    if (hit) { net.catch(() => {}); return hit; }
    return net;
  }));
});
