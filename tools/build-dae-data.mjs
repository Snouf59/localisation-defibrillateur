#!/usr/bin/env node
// Construit les données de l'application « DAE à proximité » à partir de la base
// nationale Géo'DAE (Atlasanté / ministère de la Santé, Licence Ouverte 2.0).
//
//   node tools/build-dae-data.mjs --out data [--csv fichier.csv] [--previous URL]
//
// Aucune dépendance externe : Node 20+ suffit.
// Le script échoue (code 1) si les données semblent anormales, pour ne jamais
// publier une base vide ou tronquée.

import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const SOURCE_PAGE = 'https://www.data.gouv.fr/fr/datasets/geodae-base-nationale-des-defibrillateurs/';
const DATASET_API = 'https://www.data.gouv.fr/api/1/datasets/61556e1e9d6adb2df86eb0fc/';
const STABLE_CSV = 'https://www.data.gouv.fr/fr/datasets/r/edb6a9e1-2f16-4bbf-99e7-c3eb6b90794c';

export const CELL = 0.05;            // taille d'une tuile en degrés (~5,5 km x 3,5 km en métropole)
const MIN_RECORDS = 50000;           // garde-fou absolu
const MAX_DROP = 0.15;               // baisse maximale tolérée par rapport à la version publiée

// Bits du champ « f » (drapeaux)
export const F = { EXT: 1, LIBRE: 2, PCSEC: 4, ACCUEIL: 8, MOBILE: 16, NON_VALIDE: 32, ETAT_INCONNU: 64 };

// ---------------------------------------------------------------- CSV
// Parseur RFC 4180 (guillemets, retours à la ligne dans les champs, CRLF).
export function* parseCSV(text, sep = ';') {
  let i = 0, field = '', row = [], q = false;
  const n = text.length;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        q = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { q = true; i++; continue; }
    if (c === sep) { row.push(field); field = ''; i++; continue; }
    if (c === '\n' || c === '\r') {
      row.push(field); field = '';
      if (c === '\r' && text[i + 1] === '\n') i++;
      i++;
      if (row.length > 1 || row[0] !== '') yield row;
      row = [];
      continue;
    }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); yield row; }
}

// ---------------------------------------------------------------- nettoyage
const clean = (s, max = 160) => {
  const v = String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return v.length > max ? v.slice(0, max - 1).trimEnd() + '…' : v;
};
const bool = (s) => s === 't' || s === 'true' || s === 'True' || s === '1';

export function normFloor(s) {
  const v = clean(s, 40);
  if (!v) return '';
  const l = v.toLowerCase().replace(/[\s_-]+/g, ' ');
  if (/^(0|rdc|r d c|rez de chauss[ée]e|rez de chausse)$/.test(l)) return 'RDC';
  if (/^-?\d+$/.test(v)) {
    const k = Number(v);
    if (k === 0) return 'RDC';
    if (k < 0) return `Sous-sol ${-k}`;
    return k === 1 ? '1er étage' : `${k}e étage`;
  }
  return v;
}

const UNSET_HOURS = new Set(['', 'mo-su off', 'off', 'mo-su off; ph off']);
export function normHours(s) {
  const v = clean(s, 400);
  return UNSET_HOURS.has(v.toLowerCase()) ? '' : v;
}

function validDate(s, today) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
  if (!m) return '';
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  return d >= '2000-01-01' && d <= today ? d : '';
}

// Zones géographiques françaises couvertes par Géo'DAE (boîtes larges).
const ZONES = [
  [41.2, 51.2, -5.8, 9.8],      // métropole + Corse
  [15.8, 16.6, -61.9, -60.9],   // Guadeloupe
  [17.8, 18.2, -63.2, -62.7],   // Saint-Martin / Saint-Barthélemy
  [14.3, 14.95, -61.3, -60.7],  // Martinique
  [2.0, 6.0, -54.7, -51.5],     // Guyane
  [-21.45, -20.8, 55.15, 55.9], // La Réunion
  [-13.1, -12.5, 44.9, 45.4],   // Mayotte
  [46.7, 47.2, -56.5, -56.0],   // Saint-Pierre-et-Miquelon
  [-23.0, -19.5, 163.5, 168.2], // Nouvelle-Calédonie
  [-28.0, -7.5, -155.0, -134.0],// Polynésie française
  [-14.5, -13.1, -178.3, -176.0]// Wallis-et-Futuna
];
const inFrance = (la, lo) => ZONES.some(([a, b, c, d]) => la >= a && la <= b && lo >= c && lo <= d);

export const tileKey = (lat, lon) => `${Math.floor(lat / CELL)}_${Math.floor(lon / CELL)}`;

// Transforme les lignes CSV en enregistrements compacts.
export function transform(rows, today = new Date().toISOString().slice(0, 10)) {
  const it = rows[Symbol.iterator]();
  const header = it.next().value.map((h) => h.trim());
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const need = ['c_gid', 'c_nom', 'c_lat_coor1', 'c_long_coor1', 'c_etat_fonct', 'c_acc', 'c_acc_lib', 'c_dispo_horaires'];
  for (const k of need) if (!(k in idx)) throw new Error(`Colonne manquante dans Géo'DAE : ${k}`);
  const g = (r, k) => (k in idx ? r[idx[k]] ?? '' : '');

  const stats = { lues: 0, gardees: 0, horsService: 0, doublon: 0, coordonnees: 0, douteuses: 0 };
  const seen = new Set();
  const out = [];
  for (const r of it) {
    stats.lues++;
    const etat = g(r, 'c_etat_fonct');
    if (etat && etat !== 'En fonctionnement' && etat !== 'Inconnu') { stats.horsService++; continue; }
    if (g(r, 'c_etat') === 'A supprimer') { stats.horsService++; continue; }
    if (bool(g(r, 'c_doublon'))) { stats.doublon++; continue; }
    const valid = g(r, 'c_etat_valid');
    if (valid === 'mises en doute') { stats.douteuses++; continue; }
    const lat = Number(g(r, 'c_lat_coor1')), lon = Number(g(r, 'c_long_coor1'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !inFrance(lat, lon)) { stats.coordonnees++; continue; }
    // Doublons exacts non signalés (même position à ~1 m et même nom)
    const sig = `${lat.toFixed(5)}|${lon.toFixed(5)}|${clean(g(r, 'c_nom')).toLowerCase()}`;
    if (seen.has(sig)) { stats.doublon++; continue; }
    seen.add(sig);

    let f = 0;
    if (g(r, 'c_acc') === 'Extérieur') f |= F.EXT;
    if (bool(g(r, 'c_acc_lib'))) f |= F.LIBRE;
    if (bool(g(r, 'c_acc_pcsec'))) f |= F.PCSEC;
    if (bool(g(r, 'c_acc_acc'))) f |= F.ACCUEIL;
    if (bool(g(r, 'c_dae_mobile'))) f |= F.MOBILE;
    if (valid !== 'validées') f |= F.NON_VALIDE;
    if (etat !== 'En fonctionnement') f |= F.ETAT_INCONNU;

    const num = clean(g(r, 'c_adr_num'), 12), voie = clean(g(r, 'c_adr_voie'), 120);
    out.push({
      lat: Math.round(lat * 1e5) / 1e5,
      lon: Math.round(lon * 1e5) / 1e5,
      rec: [
        Number(g(r, 'c_gid')) || 0,
        0, 0, // lat / lon remplis à l'écriture
        clean(g(r, 'c_nom'), 120) || 'Défibrillateur',
        clean(`${num} ${voie}`, 140),
        clean(g(r, 'c_com_cp'), 10),
        clean(g(r, 'c_com_nom'), 80),
        f,
        normFloor(g(r, 'c_acc_etg')),
        clean(g(r, 'c_acc_complt'), 240),
        normHours(g(r, 'c_dispo_horaires')),
        clean(g(r, 'c_disp_complt'), 240),
        validDate(g(r, 'c_dermnt'), today),
        clean(g(r, 'c_expt_rais'), 100),
        validDate(g(r, 'c__edit_datemaj') || g(r, 'c_maj_don'), today)
      ]
    });
    stats.gardees++;
  }
  return { records: out, stats };
}

// ---------------------------------------------------------------- écriture
export async function writeTiles(records, outDir, extraMeta = {}) {
  const tiles = new Map();
  for (const { lat, lon, rec } of records) {
    rec[1] = lat; rec[2] = lon;
    const k = tileKey(lat, lon);
    if (!tiles.has(k)) tiles.set(k, []);
    tiles.get(k).push(rec);
  }
  const keys = [...tiles.keys()].sort();
  const global = createHash('sha256');
  const bodies = new Map();
  for (const k of keys) {
    const list = tiles.get(k).sort((a, b) => a[0] - b[0]);
    const body = JSON.stringify(list);
    bodies.set(k, body);
    global.update(k).update(body);
  }
  const version = global.digest('hex').slice(0, 16);
  const tDir = join(outDir, 't', version);
  await rm(outDir, { recursive: true, force: true });
  await mkdir(tDir, { recursive: true });
  for (const [k, body] of bodies) await writeFile(join(tDir, `${k}.json`), body);

  // Index compact des tuiles non vides : { ligne(lat): [[col début, longueur], ...] }
  const rows = {};
  for (const k of keys) {
    const [a, b] = k.split('_').map(Number);
    const runs = (rows[a] ||= []);
    const last = runs[runs.length - 1];
    if (last && last[0] + last[1] === b) last[1]++;
    else runs.push([b, 1]);
  }
  await writeFile(join(tDir, 'index.json'), JSON.stringify({ cell: CELL, rows }));

  const meta = {
    format: 1,
    version,
    cell: CELL,
    fields: ['id', 'lat', 'lon', 'nom', 'adresse', 'cp', 'commune', 'flags', 'etage', 'acces', 'horaires', 'dispo', 'maintenance', 'exploitant', 'maj'],
    flags: F,
    count: records.length,
    tileCount: keys.length,
    generatedAt: new Date().toISOString(),
    source: {
      name: "Géo'DAE – Base nationale des défibrillateurs",
      producer: 'Atlasanté / Ministère chargé de la Santé',
      licence: 'Licence Ouverte / Open Licence 2.0',
      url: SOURCE_PAGE,
      ...extraMeta
    }
  };
  await writeFile(join(outDir, 'meta.json'), JSON.stringify(meta));
  return meta;
}

// ---------------------------------------------------------------- téléchargement
async function fetchRetry(url, opts = {}, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { redirect: 'follow', ...opts, headers: { 'user-agent': 'dae-a-proximite-build/1.0', ...(opts.headers || {}) } });
      if (r.ok) return r;
      last = new Error(`HTTP ${r.status} pour ${url}`);
      if (r.status < 500 && r.status !== 429) throw last;
    } catch (e) { last = e; }
    await new Promise((res) => setTimeout(res, 2000 * 2 ** i));
  }
  throw last;
}

async function downloadCSV() {
  let lastModified = '';
  let url = STABLE_CSV;
  try {
    const ds = await (await fetchRetry(DATASET_API)).json();
    const res = ds.resources.find((r) => r.format === 'csv' && /geodae/i.test(r.title));
    if (res) { url = res.url; lastModified = res.last_modified || ''; }
  } catch (e) {
    console.warn('API data.gouv.fr indisponible, lien stable utilisé :', e.message);
  }
  console.log('Téléchargement', url);
  const text = await (await fetchRetry(url)).text();
  return { text, url, lastModified };
}

async function previousCount(url) {
  if (!url) return 0;
  try {
    const r = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
    if (!r.ok) return 0;
    return (await r.json()).count || 0;
  } catch { return 0; }
}

// ---------------------------------------------------------------- main
async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
    if (v.startsWith('--')) a.push([v.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
    return a;
  }, []));
  const outDir = args.out || 'data';

  let text, url = '', lastModified = '';
  if (args.csv) text = await readFile(args.csv, 'utf8');
  else ({ text, url, lastModified } = await downloadCSV());

  const { records, stats } = transform(parseCSV(text));
  console.log('Statistiques :', stats);

  if (records.length < MIN_RECORDS && !args['allow-small']) {
    throw new Error(`Seulement ${records.length} DAE retenus (< ${MIN_RECORDS}) : publication bloquée.`);
  }
  const prev = await previousCount(args.previous);
  if (prev && records.length < prev * (1 - MAX_DROP) && !args['allow-small']) {
    throw new Error(`Chute anormale : ${records.length} DAE contre ${prev} publiés : publication bloquée.`);
  }

  const meta = await writeTiles(records, outDir, { file: url, sourceUpdatedAt: lastModified, stats });
  console.log(`OK : ${meta.count} DAE, ${meta.tileCount} tuiles, version ${meta.version}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error('ÉCHEC :', e.message); process.exit(1); });
}
