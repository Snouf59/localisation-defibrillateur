// Tests de l'application « DAE à proximité » : node tools/test-dae.mjs
import assert from 'node:assert/strict';
import { hoursStatus, hoursText, isPublicHoliday, parseHours } from '../js/hours.js';
import { parseCSV, transform, normFloor, normHours, F } from './build-dae-data.mjs';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const at = (s) => new Date(s); // heure locale

t('jours fériés français', () => {
  assert.ok(isPublicHoliday(at('2026-07-14T10:00')));
  assert.ok(isPublicHoliday(at('2026-04-06T10:00'))); // lundi de Pâques 2026
  assert.ok(isPublicHoliday(at('2026-05-14T10:00'))); // Ascension 2026
  assert.ok(isPublicHoliday(at('2026-05-25T10:00'))); // Pentecôte 2026
  assert.ok(!isPublicHoliday(at('2026-05-15T10:00')));
});
t('24/7', () => assert.equal(hoursStatus('24/7', at('2026-12-13T03:00')).state, 'open'));
t('Mo-Su off = non renseigné', () => {
  assert.equal(hoursStatus('Mo-Su off').state, 'unknown');
  assert.equal(hoursStatus('').state, 'unknown');
  assert.equal(normHours('OFF'), '');
});
t('plages de semaine', () => {
  const s = 'Mo-Fr 09:00-12:00,14:00-18:00';
  assert.equal(hoursStatus(s, at('2026-12-14T10:00')).state, 'open');   // lundi
  assert.equal(hoursStatus(s, at('2026-12-14T13:00')).state, 'closed');
  assert.match(hoursStatus(s, at('2026-12-14T13:00')).label, /aujourd'hui à 14h00/);
  assert.match(hoursStatus(s, at('2026-12-12T10:00')).label, /lundi/); // samedi
});
t('jours fériés fermés', () => {
  const s = 'Mo-Fr 09:00-18:00; PH off';
  assert.equal(hoursStatus(s, at('2026-07-14T10:00')).state, 'closed');
  assert.equal(hoursStatus(s, at('2026-07-15T10:00')).state, 'open');
});
t('00:00-23:59 = 24h', () => assert.equal(hoursStatus('Mo-Su 00:00-23:59', at('2026-12-12T23:59')).state, 'open'));
t('plage après minuit', () => {
  const s = 'Fr 22:00-06:00';
  assert.equal(hoursStatus(s, at('2026-12-18T23:00')).state, 'open');
  assert.equal(hoursStatus(s, at('2026-12-19T05:00')).state, 'open');
  assert.equal(hoursStatus(s, at('2026-12-19T07:00')).state, 'closed');
});
t('fermeture estivale', () => {
  const s = 'Mo-Fr 08:30-18:00; Sa-Su off; PH off; Jul 20-Aug 25 off';
  assert.equal(hoursStatus(s, at('2026-08-04T10:00')).state, 'closed');
  assert.match(hoursStatus(s, at('2026-08-04T10:00')).label, /26\/08/);
  assert.equal(hoursStatus(s, at('2026-09-01T10:00')).state, 'open');
  assert.equal(hoursStatus('Mo-Fr 09:00-17:00; Dec 24-Jan 02 off', at('2027-01-01T10:00')).state, 'closed');
});
t('format illisible => inconnu', () => assert.equal(hoursStatus('selon ouverture du stade').state, 'unknown'));
t('texte lisible', () => assert.equal(hoursText('Mo-Fr 09:00-18:00; PH off'), 'lun.–ven. 09h00–18h00 · jours fériés fermé'));
t('étages', () => {
  assert.equal(normFloor('rdc'), 'RDC'); assert.equal(normFloor('0'), 'RDC');
  assert.equal(normFloor('1'), '1er étage'); assert.equal(normFloor('-1'), 'Sous-sol 1');
});
t('CSV + filtrage', () => {
  const csv = 'c_gid;c_nom;c_lat_coor1;c_long_coor1;c_etat_fonct;c_acc;c_acc_lib;c_dispo_horaires;c_doublon;c_etat_valid\n' +
    '1;"Mairie; hall";50.63;3.06;En fonctionnement;Extérieur;t;24/7;f;validées\n' +
    '2;Hors service;50.63;3.07;Hors service;Intérieur;f;;f;validées\n' +
    '3;Doublon;50.63;3.08;En fonctionnement;Intérieur;f;;t;validées\n' +
    '4;Coordonnées fausses;0;0;En fonctionnement;Intérieur;f;;f;validées\n' +
    '5;"Gymnase ""Nord""";50.64;3.09;En fonctionnement;Intérieur;f;Mo-Su off;f;en attente de validation\n';
  const { records, stats } = transform(parseCSV(csv), '2026-12-12');
  assert.equal(records.length, 2);
  assert.equal(records[0].rec[3], 'Mairie; hall');
  assert.equal(records[0].rec[7], F.EXT | F.LIBRE);
  assert.equal(records[1].rec[3], 'Gymnase "Nord"');
  assert.ok(records[1].rec[7] & F.NON_VALIDE);
  assert.equal(records[1].rec[10], '');
  assert.equal(stats.horsService, 1); assert.equal(stats.doublon, 1); assert.equal(stats.coordonnees, 1);
});

// Couverture sur un vrai export si disponible : node tools/test-dae.mjs chemin/geodae.csv
if (process.argv[2]) {
  const fs = await import('node:fs/promises');
  const { records } = transform(parseCSV(await fs.readFile(process.argv[2], 'utf8')));
  let filled = 0, ok = 0; const bad = new Map();
  for (const { rec } of records) if (rec[10]) { filled++; if (parseHours(rec[10])) ok++; else bad.set(rec[10], (bad.get(rec[10]) || 0) + 1); }
  console.log(`Horaires renseignés : ${filled}, interprétés : ${ok} (${(100 * ok / filled).toFixed(1)} %)`);
  console.log('Non interprétés les plus fréquents :', [...bad].sort((a, b) => b[1] - a[1]).slice(0, 12));
}
console.log(`${n} tests réussis`);
