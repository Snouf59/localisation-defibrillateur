// Chargement des données Géo'DAE découpées en tuiles et recherche des plus proches.
import { distance, distanceToBox } from './geo.js';

const BASE = new URL('../data/', import.meta.url);
let meta = null, index = null, loading = null;
const tiles = new Map(); // clé -> Promise<array>

export function loadMeta() {
  if (!loading) loading = doLoadMeta().catch((e) => { loading = null; throw e; });
  return loading;
}
async function doLoadMeta() {
  const r = await fetch(new URL('meta.json', BASE), { cache: 'no-cache' });
  if (!r.ok) throw new Error('Données indisponibles');
  const m = await r.json();
  if (m.format !== 1 || !/^[0-9a-f]{16}$/.test(m.version)) throw new Error('Format de données inconnu');
  const ir = await fetch(new URL(`t/${m.version}/index.json`, BASE));
  if (!ir.ok) throw new Error('Index des données indisponible');
  const idx = await ir.json();
  const set = new Set();
  for (const [row, runs] of Object.entries(idx.rows)) {
    for (const [start, len] of runs) for (let c = start; c < start + len; c++) set.add(`${row}_${c}`);
  }
  index = set; meta = m;
  return meta;
}

export const getMeta = () => meta;

function loadTile(key) {
  if (!tiles.has(key)) {
    const p = fetch(new URL(`t/${meta.version}/${key}.json`, BASE))
      .then((r) => { if (!r.ok) throw new Error(`Tuile ${key} : HTTP ${r.status}`); return r.json(); })
      .then((rows) => rows.map(toRecord))
      .catch((e) => { tiles.delete(key); throw e; });
    tiles.set(key, p);
  }
  return tiles.get(key);
}

export function toRecord(a) {
  return {
    id: a[0], lat: a[1], lon: a[2], nom: a[3], adresse: a[4], cp: a[5], commune: a[6], flags: a[7],
    etage: a[8], acces: a[9], horaires: a[10], dispo: a[11], maintenance: a[12], exploitant: a[13], maj: a[14]
  };
}

// Recherche exacte des k plus proches : on charge les tuiles par distance
// croissante jusqu'à ce que la tuile suivante soit plus loin que le k-ième résultat.
export async function nearest(lat, lon, { k = 12, maxDist = 40000 } = {}) {
  await loadMeta();
  const c = meta.cell;
  const r0 = Math.floor(lat / c), c0 = Math.floor(lon / c);
  // rayon de recherche en tuiles (approximatif, borné)
  const dLat = maxDist / 111320, dLon = maxDist / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const rr = Math.ceil(dLat / c), rc = Math.ceil(dLon / c);
  const cand = [];
  for (let i = r0 - rr; i <= r0 + rr; i++) {
    for (let j = c0 - rc; j <= c0 + rc; j++) {
      const key = `${i}_${j}`;
      if (!index.has(key)) continue;
      const d = distanceToBox(lat, lon, i * c, j * c, (i + 1) * c, (j + 1) * c);
      if (d <= maxDist) cand.push([d, key]);
    }
  }
  cand.sort((a, b) => a[0] - b[0]);

  let found = [];
  let i = 0;
  while (i < cand.length) {
    const limit = found.length >= k ? found[k - 1].d : Infinity;
    if (cand[i][0] > limit) break;
    // charge par petits lots en parallèle (tuiles de distance comparable)
    const batch = [];
    while (i < cand.length && batch.length < 6 && cand[i][0] <= limit) batch.push(cand[i++][1]);
    const lists = await Promise.allSettled(batch.map(loadTile));
    for (const res of lists) {
      if (res.status !== 'fulfilled') continue;
      for (const rec of res.value) {
        const d = distance(lat, lon, rec.lat, rec.lon);
        if (d <= maxDist) found.push({ ...rec, d });
      }
    }
    found.sort((a, b) => a.d - b.d);
    if (found.length > k * 4) found = found.slice(0, k * 4);
  }
  return found.slice(0, k);
}

// Tous les DAE d'une zone rectangulaire (pour la carte), borné en nombre de tuiles.
export async function inBounds(s, w, n, e, maxTiles = 60) {
  await loadMeta();
  const c = meta.cell, keys = [];
  for (let i = Math.floor(s / c); i <= Math.floor(n / c); i++) {
    for (let j = Math.floor(w / c); j <= Math.floor(e / c); j++) {
      const key = `${i}_${j}`;
      if (index.has(key)) keys.push(key);
      if (keys.length > maxTiles) return null; // zone trop grande : zoomer
    }
  }
  const lists = await Promise.allSettled(keys.map(loadTile));
  return lists.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

// Pré-charge une zone (usage hors connexion).
export async function prefetchAround(lat, lon, radius = 15000) {
  await loadMeta();
  const c = meta.cell;
  const dLat = radius / 111320, dLon = radius / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const keys = [];
  for (let i = Math.floor((lat - dLat) / c); i <= Math.floor((lat + dLat) / c); i++)
    for (let j = Math.floor((lon - dLon) / c); j <= Math.floor((lon + dLon) / c); j++)
      if (index.has(`${i}_${j}`)) keys.push(`${i}_${j}`);
  let done = 0;
  for (let x = 0; x < keys.length; x += 8) {
    const res = await Promise.allSettled(keys.slice(x, x + 8).map(loadTile));
    done += res.filter((r) => r.status === 'fulfilled').length;
  }
  return { tiles: keys.length, ok: done };
}
