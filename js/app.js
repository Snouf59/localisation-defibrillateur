// DAE à proximité – application principale.
// Aucune donnée personnelle n'est envoyée ni stockée sur un serveur : la position
// reste sur l'appareil. Seules les recherches d'adresse (saisies ou « Ma position »)
// interrogent le service public de géocodage de l'IGN (Géoplateforme).
import { loadMeta, nearest, prefetchAround, getMeta } from './data.js';
import { bearing, cardinal, dms, fmtDistance, fmtWalk } from './geo.js';
import { hoursStatus, hoursText } from './hours.js';
import { Metronome, NUMBERS, SHEETS } from './guide.js';

const APP_VERSION = '1.3.0';
const GEOCODER = 'https://data.geopf.fr/geocodage';
const FLAG = { EXT: 1, LIBRE: 2, PCSEC: 4, ACCUEIL: 8, MOBILE: 16, NON_VALIDE: 32, ETAT_INCONNU: 64 };
const DECLARE_URL = 'https://geodae.atlasante.fr/apropos';
const QSE_URL = 'https://www.qsenord.com';

// ---------------------------------------------------------------- nom affiché
// Beaucoup d'exploitants saisissent le modèle de l'appareil comme « nom » :
// dans ce cas on affiche plutôt l'exploitant (le lieu), plus utile pour s'orienter.
const MODEL = /\b(FRED|SCHILLER|MINDRAY|ZOLL|PHILIPS|HEARTSINE|SAMARITAN|LIFEPAK|POWERHEART|CARDIAC SCIENCE|DEFIBTECH|LIFELINE|PRIMEDIC|HEARTSTART|REANIBEX|BEXEN|NIHON KOHDEN|CU-?SP\d?|PA-?1|HS1|AED ?(\+|PLUS|3))\b/i;
const GENERIC = /^([A-Z0-9_./-]*\d{5,}[A-Z0-9_./-]*|DAE|D\.?E\.?A\.?|D\.?S\.?A\.?|AED|D[ÉE]FIBRILLATEUR( (AUTOMATIQUE|SEMI[- ]AUTOMATIQUE|CARDIAQUE))?)$/i;
function title(r) {
  const n = (r.nom || '').trim();
  if (n && !MODEL.test(n) && !GENERIC.test(n)) return n;
  return r.exploitant || 'Défibrillateur';
}
const model = (r) => (r.nom && (MODEL.test(r.nom) || GENERIC.test(r.nom)) && r.nom !== title(r) ? r.nom : '');

// ---------------------------------------------------------------- utilitaires DOM
// Construction sûre : tout texte passe par textContent (aucune injection HTML).
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'href' && !/^(https:|tel:|sms:|geo:|#|\.\/|mailto:)/.test(String(v))) continue;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}
const $ = (s) => document.querySelector(s);
const clear = (el) => { el.replaceChildren(); return el; };
const add = (el, ...kids) => { el.append(...kids.flat().filter((x) => x != null && x !== false)); return el; };
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ---------------------------------------------------------------- état
const state = {
  pos: null,          // { lat, lon, acc, source: 'gps'|'adresse', label }
  results: [],
  watchId: null,
  address: null,
  heading: null,
  view: 'near'
};

// ---------------------------------------------------------------- navigation
function show(view) {
  state.view = view;
  for (const v of ['near', 'map', 'guide', 'info']) $(`#v-${v}`).hidden = v !== view;
  document.querySelectorAll('.tabs button').forEach((b) => {
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (view === 'map') openMap();
  if (view === 'guide') renderGuide();
  if (view === 'info') renderInfo();
  if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
}

// ---------------------------------------------------------------- localisation
function locate() {
  if (!('geolocation' in navigator)) { renderNear({ error: 'nogeo' }); return; }
  renderNear({ loading: 'Localisation en cours…' });
  let first = true;
  if (state.watchId != null) navigator.geolocation.clearWatch(state.watchId);
  state.watchId = navigator.geolocation.watchPosition((p) => {
    const pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, source: 'gps' };
    const moved = !state.pos || state.pos.source !== 'gps' || approxDist(state.pos, pos) > 30;
    state.pos = pos;
    if (first || moved) { first = false; state.address = null; search(); }
    else updateLive();
  }, (err) => {
    if (state.pos) return; // on garde la dernière position
    renderNear({ error: err.code === 1 ? 'denied' : 'unavailable' });
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}
const approxDist = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180));

async function search() {
  const pos = state.pos;
  if (!state.results.length) renderNear({ loading: 'Recherche des défibrillateurs…' });
  try {
    const res = await nearest(pos.lat, pos.lon, { k: 12 });
    if (pos !== state.pos) return; // une position plus récente est arrivée
    state.results = res;
    renderNear({});
    if (window.__daeMap) window.__daeMap.showResults(state.pos, res);
  } catch (e) {
    renderNear({ error: navigator.onLine ? 'data' : 'offline', detail: e.message });
  }
}

// Classement : statut d'accès d'abord pour la recommandation.
function enrich(r, now = new Date()) {
  const st = hoursStatus(r.horaires, now);
  let state2 = st.state;
  let label = st.label;
  if (st.state === 'unknown' && (r.flags & FLAG.EXT) && (r.flags & FLAG.LIBRE)) { state2 = 'likely'; label = 'Extérieur, en libre accès (horaires non renseignés)'; }
  else if (st.state === 'unknown') label = r.horaires ? 'Horaires à vérifier' : 'Horaires non renseignés';
  return { ...r, st: state2, stLabel: label };
}
function recommended(list) {
  // le plus proche non fermé et non mobile ; s'il est 2x plus loin qu'un « ouvert »
  // ou « probable », on préfère ces derniers
  const ok = list.filter((r) => r.st !== 'closed' && !(r.flags & FLAG.MOBILE));
  const sure = ok.filter((r) => r.st === 'open' || r.st === 'likely');
  if (sure.length && ok.length && sure[0].d <= ok[0].d * 1.5 + 100) return sure[0];
  return ok[0] || list[0];
}

// ---------------------------------------------------------------- rendu « Proximité »
function renderNear({ loading, error, detail }) {
  const root = clear($('#near'));
  add(root, searchBox());
  if (loading) { add(root, h('p', { class: 'loading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), loading)); return; }
  if (error) { add(root, errorBox(error, detail)); return; }
  if (!state.pos) {
    add(root, 
      h('button', { class: 'primary big', type: 'button', onclick: locate }, '📍 Trouver le défibrillateur le plus proche'),
      h('p', { class: 'muted small' }, 'Votre position reste sur votre appareil : elle n\'est ni envoyée ni enregistrée.')
    );
    return;
  }
  const list = state.results.map((r) => enrich(r));
  add(root, positionCard());
  if (!list.length) {
    add(root, h('div', { class: 'card warn' }, h('b', {}, 'Aucun défibrillateur déclaré dans un rayon de 40 km.'),
      h('p', {}, 'Appelez le 15 ou le 112 et commencez le massage cardiaque en attendant les secours.')));
    return;
  }
  const best = recommended(list);
  add(root, h('h2', { class: 'section' }, 'Le plus adapté'), daeCard(best, true));
  if (best !== list[0]) {
    const n0 = list[0];
    add(root, h('p', { class: 'small muted why' }, `Recommandé car ${best.st === 'open' ? 'accessible maintenant' : 'en extérieur et en libre accès'}. Le plus proche (${fmtDistance(n0.d)}) : ${n0.flags & FLAG.MOBILE ? 'DAE mobile' : n0.stLabel.toLowerCase()}.`));
  }
  add(root, h('h2', { class: 'section' }, 'Autres défibrillateurs proches'));
  const ul = h('ul', { class: 'list' });
  for (const r of list) if (r !== best) ul.append(h('li', {}, daeCard(r, false)));
  add(root, ul);
  add(root, h('p', { class: 'muted small center' }, `Base nationale Géo'DAE · données du ${fmtDate(getMeta()?.generatedAt)}`));
}

function searchBox() {
  const input = h('input', { type: 'search', id: 'addr', placeholder: 'Ou saisissez une adresse, une commune…', autocomplete: 'off', 'aria-label': 'Rechercher une adresse', enterkeyhint: 'search', maxlength: '200' });
  const list = h('ul', { class: 'suggest', role: 'listbox', hidden: true });
  let timer, ctrl;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) { list.hidden = true; return; }
    timer = setTimeout(async () => {
      ctrl?.abort(); ctrl = new AbortController();
      try {
        const r = await fetch(`${GEOCODER}/search?q=${encodeURIComponent(q)}&limit=5&autocomplete=1&index=address`, { signal: ctrl.signal });
        const j = await r.json();
        clear(list);
        for (const f of (j.features || []).slice(0, 5)) {
          const [lon, lat] = f.geometry.coordinates;
          const label = String(f.properties?.label || '').slice(0, 200);
          list.append(h('li', {}, h('button', { type: 'button', role: 'option', onclick: () => useAddress(lat, lon, label) }, label)));
        }
        list.hidden = !list.children.length;
      } catch (e) { if (e.name !== 'AbortError') list.hidden = true; }
    }, 250);
  });
  const form = h('form', { class: 'search', role: 'search', onsubmit: (e) => { e.preventDefault(); list.querySelector('button')?.click(); } }, input, list);
  const row = h('div', { class: 'search-row' }, form);
  if (state.pos) row.append(h('button', { type: 'button', class: 'ghost icon', title: 'Me relocaliser', 'aria-label': 'Me relocaliser', onclick: locate }, '📍'));
  return row;
}

function useAddress(lat, lon, label) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  if (state.watchId != null) { navigator.geolocation.clearWatch(state.watchId); state.watchId = null; }
  state.pos = { lat, lon, acc: 0, source: 'adresse', label };
  state.address = label;
  state.results = [];
  search();
}

function errorBox(code, detail) {
  const msg = {
    denied: ['Localisation refusée', 'Autorisez la localisation pour ce site dans les réglages de votre navigateur, ou saisissez une adresse ci-dessus.'],
    unavailable: ['Position introuvable', 'Le GPS ne répond pas. Sortez à découvert ou saisissez une adresse ci-dessus.'],
    nogeo: ['Localisation non disponible', 'Votre navigateur ne permet pas la localisation. Saisissez une adresse ci-dessus.'],
    offline: ['Hors connexion', 'Les données de cette zone ne sont pas encore enregistrées sur votre appareil. Reconnectez-vous puis utilisez « Enregistrer ma zone » dans Infos.'],
    data: ['Données momentanément indisponibles', 'Réessayez dans un instant.']
  }[code];
  return h('div', { class: 'card warn', role: 'alert' }, h('b', {}, msg[0]), h('p', {}, msg[1]),
    detail ? h('p', { class: 'muted small' }, detail) : null,
    h('p', {}, h('strong', {}, 'En cas d\'urgence, appelez le 15 ou le 112 sans attendre.')),
    code === 'denied' || code === 'unavailable' ? h('button', { class: 'primary', type: 'button', onclick: locate }, 'Réessayer') : null);
}

function positionCard() {
  const p = state.pos;
  const addr = h('span', { class: 'addr' }, state.address || (p.source === 'gps' ? 'Adresse : recherche…' : ''));
  if (!state.address && p.source === 'gps' && navigator.onLine && state.addrTried !== p) {
    state.addrTried = p;
    reverse(p).then((label) => { if (p !== state.pos) return; state.address = label; addr.textContent = label; });
  } else if (!state.address) addr.textContent = '';
  const coords = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
  return h('details', { class: 'card pos' },
    h('summary', {}, h('span', {}, p.source === 'gps' ? '🛰️ Ma position' : '📌 Adresse choisie'),
      p.source === 'gps' ? h('span', { class: 'muted small' }, ` · précision ${fmtDistance(p.acc || 0)}`) : null),
    h('p', {}, addr),
    h('p', { class: 'mono' }, coords),
    h('p', { class: 'mono small muted' }, `${dms(p.lat, 'N', 'S')} · ${dms(p.lon, 'E', 'O')}`),
    h('p', { class: 'small' }, 'À communiquer aux secours si vous ne connaissez pas l\'adresse exacte.'),
    h('button', { type: 'button', class: 'ghost', onclick: () => copy(`${state.address ? state.address + ' – ' : ''}GPS ${coords}`) }, '📋 Copier ma position'));
}

async function reverse(p) {
  try {
    const r = await fetch(`${GEOCODER}/reverse?lat=${p.lat}&lon=${p.lon}&limit=1&index=address`);
    const j = await r.json();
    const f = j.features?.[0];
    if (!f) return '';
    const [lon, lat] = f.geometry.coordinates;
    const d = approxDist(p, { lat, lon });
    return d < 150 ? `${String(f.properties.label).slice(0, 200)} (à ~${fmtDistance(d)})` : '';
  } catch { return ''; }
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copié'); }
  catch { toast(text); }
}

function badge(r) {
  const cls = { open: 'ok', likely: 'ok', closed: 'ko', unknown: 'unk' }[r.st];
  return h('span', { class: `badge ${cls}` }, r.stLabel);
}

function daeCard(r, big) {
  const dir = state.pos ? cardinal(bearing(state.pos.lat, state.pos.lon, r.lat, r.lon)) : '';
  const where = [r.flags & FLAG.EXT ? 'Extérieur' : 'Intérieur', r.etage].filter(Boolean).join(' · ');
  return h('article', { class: `dae ${big ? 'best' : ''}` },
    h('button', { type: 'button', class: 'dae-main', onclick: () => openDetail(r), 'aria-label': `${title(r)}, ${fmtDistance(r.d)}, détails` },
      h('div', { class: 'dist' }, h('b', {}, fmtDistance(r.d)), h('small', {}, fmtWalk(r.d)), dir ? h('small', {}, `vers le ${dir}`) : null),
      h('div', { class: 'what' },
        h('b', { class: 'name' }, title(r)),
        h('span', {}, [r.adresse, [r.cp, r.commune].filter(Boolean).join(' ')].filter(Boolean).join(', ')),
        h('span', { class: 'small muted' }, where),
        big && r.acces ? h('span', { class: 'small' }, `📍 ${r.acces}`) : null,
        badge(r),
        r.flags & FLAG.MOBILE ? h('span', { class: 'badge unk' }, 'DAE mobile : position variable') : null)),
    h('div', { class: 'actions' },
      h('a', { class: big ? 'primary' : 'ghost', href: routeUrl(r), target: '_blank', rel: 'noopener' }, '🧭 Itinéraire'),
      h('button', { type: 'button', class: 'ghost', onclick: () => openDetail(r, true) }, '➤ Guidage')));
}

function routeUrl(r) {
  const to = `${r.lat},${r.lon}`;
  if (isIOS) return `https://maps.apple.com/?daddr=${to}&dirflg=w`;
  const from = state.pos ? `&origin=${state.pos.lat},${state.pos.lon}` : '';
  return `https://www.google.com/maps/dir/?api=1&destination=${to}${from}&travelmode=walking`;
}

// ---------------------------------------------------------------- fiche détaillée + guidage
let live = null;
function openDetail(r0, guide = false) {
  const r = enrich(r0);
  const dlg = $('#sheet');
  const arrow = h('div', { class: 'arrow', 'aria-hidden': 'true' }, '⬆');
  const dist = h('b', { class: 'live-dist' }, state.pos ? fmtDistance(r.d) : '');
  const dirTxt = h('span', { class: 'muted' });
  const rows = [
    ['Accès', [r.flags & FLAG.EXT ? 'Extérieur' : 'Intérieur', r.flags & FLAG.LIBRE ? 'libre accès' : 'accès restreint'].join(', ')],
    ['Étage', r.etage],
    ['Emplacement', r.acces],
    ['Horaires', r.horaires ? hoursText(r.horaires) : 'Non renseignés'],
    ['Disponibilité', r.dispo],
    ['Sur place', [r.flags & FLAG.PCSEC ? 'poste de sécurité' : '', r.flags & FLAG.ACCUEIL ? 'personnel d\'accueil' : ''].filter(Boolean).join(', ')],
    ['Appareil', model(r)],
    ['Exploitant', r.exploitant],
    ['Dernière maintenance', r.maintenance ? fmtDate(r.maintenance) : ''],
    ['Fiche mise à jour', r.maj ? fmtDate(r.maj) : '']
  ].filter(([, v]) => v);
  add(clear($('#sheetBody')), 
    h('button', { class: 'close', type: 'button', 'aria-label': 'Fermer', onclick: () => dlg.close() }, '✕'),
    h('h2', { id: 'sheetTitle' }, title(r)),
    h('p', {}, [r.adresse, [r.cp, r.commune].filter(Boolean).join(' ')].filter(Boolean).join(', ')),
    badge(r),
    r.flags & FLAG.NON_VALIDE ? h('p', { class: 'small muted' }, 'Fiche en attente de validation par l\'administration.') : null,
    r.flags & FLAG.ETAT_INCONNU ? h('p', { class: 'small muted' }, 'État de fonctionnement non confirmé par l\'exploitant.') : null,
    state.pos ? h('div', { class: 'guide-box' }, arrow, h('div', {}, dist, h('br'), dirTxt, h('br'), h('span', { class: 'small muted' }, 'Flèche orientée selon la boussole si disponible'))) : null,
    h('div', { class: 'actions' },
      h('a', { class: 'primary', href: routeUrl(r), target: '_blank', rel: 'noopener' }, '🧭 Itinéraire à pied'),
      h('button', { type: 'button', class: 'ghost', onclick: () => share(r) }, '📤 Partager')),
    h('dl', { class: 'facts' }, rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    h('p', { class: 'small muted' }, 'Informations déclarées par l\'exploitant dans Géo\'DAE. Une erreur ? ',
      h('a', { href: DECLARE_URL, target: '_blank', rel: 'noopener' }, 'Portail Géo\'DAE'), '.'));
  live = { r, arrow, dist, dirTxt };
  updateLive();
  if (guide) startCompass();
  dlg.showModal();
  dlg.addEventListener('close', () => { live = null; }, { once: true });
}

function updateLive() {
  if (!live || !state.pos) return;
  const { r, arrow, dist, dirTxt } = live;
  const d = approxDist(state.pos, r);
  const b = bearing(state.pos.lat, state.pos.lon, r.lat, r.lon);
  dist.textContent = d < 15 ? 'Vous y êtes' : fmtDistance(d);
  const rel = state.heading == null ? b : b - state.heading;
  arrow.style.transform = `rotate(${rel}deg)`;
  dirTxt.textContent = state.heading == null ? `Direction : ${cardinal(b)} (flèche : nord en haut)` : `Direction : ${cardinal(b)}`;
}

let compassOn = false;
async function startCompass() {
  if (compassOn) return;
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') return;
    }
  } catch { return; }
  const onOri = (e) => {
    let hd = null;
    if (typeof e.webkitCompassHeading === 'number') hd = e.webkitCompassHeading;
    else if (e.absolute && typeof e.alpha === 'number') hd = 360 - e.alpha;
    if (hd == null) return;
    const so = (screen.orientation && screen.orientation.angle) || 0;
    state.heading = (hd + so + 360) % 360;
    updateLive();
  };
  window.addEventListener('deviceorientationabsolute', onOri);
  window.addEventListener('deviceorientation', onOri);
  compassOn = true;
}

async function share(r) {
  const text = `Défibrillateur : ${title(r)}, ${[r.adresse, r.cp, r.commune].filter(Boolean).join(' ')}${r.etage ? ' (' + r.etage + ')' : ''}${r.acces ? ' – ' + r.acces : ''}`;
  const url = `https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lon}`;
  try { if (navigator.share) { await navigator.share({ title: 'Défibrillateur', text, url }); return; } } catch { return; }
  copy(`${text} – ${url}`);
}

// ---------------------------------------------------------------- mode arrêt cardiaque
const metro = new Metronome(110);
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* non bloquant */ }
}

function openCPR() {
  const dlg = $('#cpr');
  const pulse = h('div', { class: 'pulse', 'aria-hidden': 'true' });
  const counter = h('span', { class: 'counter', 'aria-live': 'off' }, '');
  const mBtn = h('button', { type: 'button', class: 'primary big' }, '▶ Lancer le rythme (110/min)');
  metro.onBeat = (n) => {
    pulse.classList.remove('beat'); void pulse.offsetWidth; pulse.classList.add('beat');
    counter.textContent = `${((n - 1) % 30) + 1} / 30`;
    if (navigator.vibrate) navigator.vibrate(40);
  };
  mBtn.addEventListener('click', () => {
    if (metro.running) { metro.stop(); mBtn.textContent = '▶ Lancer le rythme (110/min)'; counter.textContent = ''; }
    else { metro.start(); mBtn.textContent = '⏸ Arrêter le rythme'; }
  });
  const nearestBox = h('div', { class: 'card' });
  const fill = () => {
    clear(nearestBox);
    const list = state.results.map((r) => enrich(r));
    if (!state.pos) {
      add(nearestBox, h('b', {}, 'Défibrillateur le plus proche'),
        h('button', { type: 'button', class: 'ghost', onclick: () => { locate(); waitResults(fill); } }, '📍 Me localiser'));
      return;
    }
    if (!list.length) { add(nearestBox, h('p', {}, 'Recherche du défibrillateur…')); return; }
    const b = recommended(list);
    add(nearestBox, h('b', {}, `DAE le plus proche : ${fmtDistance(b.d)} (${fmtWalk(b.d)})`),
      h('p', {}, `${title(b)} – ${[b.adresse, b.commune].filter(Boolean).join(', ')}${b.etage ? ' · ' + b.etage : ''}`),
      b.acces ? h('p', { class: 'small' }, `📍 ${b.acces}`) : null,
      badge(b),
      h('div', { class: 'actions' }, h('a', { class: 'ghost', href: routeUrl(b), target: '_blank', rel: 'noopener' }, '🧭 Itinéraire'),
        h('button', { type: 'button', class: 'ghost', onclick: () => share(b) }, '📤 Envoyer à un témoin')));
  };
  fill();
  if (!state.pos && 'permissions' in navigator) {
    navigator.permissions.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted') { locate(); waitResults(fill); } }).catch(() => {});
  }
  const s = SHEETS[0];
  add(clear($('#cprBody')), 
    h('button', { class: 'close', type: 'button', 'aria-label': 'Fermer', onclick: () => dlg.close() }, '✕'),
    h('h2', { id: 'cprTitle' }, 'Arrêt cardiaque'),
    h('p', { class: 'lead' }, s.lead),
    h('ol', { class: 'big-steps' },
      h('li', {}, h('b', {}, '1. Alerter'), h('span', {}, 'Appelez et mettez le haut-parleur.'),
        h('div', { class: 'callrow' }, h('a', { class: 'call c15', href: 'tel:15' }, h('b', {}, '15')), h('a', { class: 'call c112', href: 'tel:112' }, h('b', {}, '112')), h('a', { class: 'call c18', href: 'tel:18' }, h('b', {}, '18')))),
      h('li', {}, h('b', {}, '2. Masser'), h('span', {}, 'Centre de la poitrine, bras tendus, 5 à 6 cm, sans interruption.'),
        h('div', { class: 'metro' }, pulse, counter), mBtn),
      h('li', {}, h('b', {}, '3. Défibriller'), h('span', {}, 'Faites chercher le DAE par une autre personne. Seul, ne quittez la victime que si le DAE est tout proche. Allumez-le et suivez la voix.'), nearestBox)),
    h('p', { class: 'reassure' }, s.reassure));
  dlg.addEventListener('close', () => { metro.stop(); keepAwake(false); }, { once: true });
  keepAwake(true);
  dlg.showModal();
}
function waitResults(cb) {
  let n = 0;
  const t = setInterval(() => { if (state.results.length || ++n > 60) { clearInterval(t); cb(); } }, 500);
}

// ---------------------------------------------------------------- gestes
let guideDone = false;
function renderGuide() {
  if (guideDone) return; guideDone = true;
  const root = clear($('#guide'));
  for (const s of SHEETS) {
    add(root, h('details', { class: 'card sheet-card', open: s.id === 'arret' },
      h('summary', {}, h('span', { 'aria-hidden': 'true' }, s.icon), ' ', s.title),
      h('p', { class: 'lead' }, s.lead),
      h('ol', {}, s.steps.map(([t, d]) => h('li', {}, h('b', {}, t), ' – ', d))),
      s.notes?.length ? h('ul', { class: 'notes' }, s.notes.map((n) => h('li', {}, n))) : null,
      s.reassure ? h('p', { class: 'reassure' }, s.reassure) : null));
  }
  add(root, h('h2', { class: 'section' }, 'Numéros d\'urgence'),
    h('ul', { class: 'numbers' }, NUMBERS.map((n) => h('li', {}, h('a', { href: `${n.sms ? 'sms' : 'tel'}:${n.n}` }, h('b', {}, n.n)), h('span', {}, h('strong', {}, n.label), h('br'), n.desc)))),
    h('div', { class: 'card note' }, h('b', {}, 'Ces conseils ne remplacent pas une formation.'),
      h('p', {}, 'Quelques heures suffisent pour apprendre les gestes qui sauvent : PSC (Premiers secours citoyen), Gestes qui sauvent, ou SST (Sauveteur secouriste du travail) en entreprise.'),
      h('a', { class: 'primary', href: QSE_URL, target: '_blank', rel: 'noopener' }, 'Se former avec QSE NORD →')));
}

// ---------------------------------------------------------------- installation sur l'écran d'accueil
// Android / Chrome / Edge : le navigateur propose l'installation (beforeinstallprompt),
// on la déclenche depuis notre bouton. iPhone / iPad : Safari ne le permet pas,
// on affiche la marche à suivre (Partager → Sur l'écran d'accueil).
let installPrompt = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const canInstall = () => !isStandalone() && (installPrompt != null || isIOS);
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; refreshInstall(); });
addEventListener('appinstalled', () => { installPrompt = null; refreshInstall(); toast('Application installée sur l\'écran d\'accueil'); });

function refreshInstall() {
  const b = $('#installBtn'); if (b) b.hidden = !canInstall();
  if (state.view === 'info') renderInfo();
}

async function install() {
  if (installPrompt) {
    const p = installPrompt; installPrompt = null;
    p.prompt();
    try { await p.userChoice; } catch { /* sans incidence */ }
    refreshInstall();
    return;
  }
  if (isIOS) { openInstallHelp(); return; }
  toast('Ouvrez le menu du navigateur puis « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».');
}

function openInstallHelp() {
  const dlg = $('#sheet');
  const notSafari = /CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent);
  add(clear($('#sheetBody')),
    h('button', { class: 'close', type: 'button', 'aria-label': 'Fermer', onclick: () => dlg.close() }, '✕'),
    h('h2', { id: 'sheetTitle' }, 'Installer sur l\'iPhone'),
    h('p', {}, 'L\'icône « DAE proche » apparaîtra sur votre écran d\'accueil, comme une application. Elle s\'ouvre en un geste et fonctionne hors connexion.'),
    notSafari ? h('p', { class: 'card warn small' }, 'Si l\'option n\'apparaît pas, ouvrez cette page dans Safari.') : null,
    h('ol', { class: 'install-steps' },
      h('li', {}, h('span', { class: 'ico', 'aria-hidden': 'true' }, '⬆️'), h('span', {}, 'Touchez le bouton ', h('b', {}, 'Partager'), ' (carré avec une flèche vers le haut), en bas ou en haut de l\'écran.')),
      h('li', {}, h('span', { class: 'ico', 'aria-hidden': 'true' }, '➕'), h('span', {}, 'Faites défiler et choisissez ', h('b', {}, '« Sur l\'écran d\'accueil »'), '.')),
      h('li', {}, h('span', { class: 'ico', 'aria-hidden': 'true' }, '✅'), h('span', {}, 'Touchez ', h('b', {}, 'Ajouter'), ' en haut à droite.'))),
    h('button', { type: 'button', class: 'primary', onclick: () => dlg.close() }, 'J\'ai compris'));
  dlg.showModal();
}

// ---------------------------------------------------------------- infos
function renderInfo() {
  const m = getMeta();
  const root = clear($('#info'));
  const saveBtn = h('button', { type: 'button', class: 'primary', onclick: saveZone }, '⬇ Enregistrer ma zone (15 km) pour le hors connexion');
  add(root,
    h('div', { class: 'card' }, h('b', {}, 'Installer l\'application'),
      isStandalone()
        ? h('p', {}, '✓ L\'application est installée sur cet appareil.')
        : h('p', {}, 'Ajoutez « DAE proche » à l\'écran d\'accueil de votre téléphone : en cas d\'urgence, elle s\'ouvre en un geste, sans chercher le site.'),
      canInstall() ? h('button', { type: 'button', class: 'primary', onclick: install }, '📲 Installer sur mon téléphone') : null,
      !isStandalone() && !canInstall() ? h('p', { class: 'small' }, 'Depuis le menu du navigateur : « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».') : null),
    h('div', { class: 'card' }, h('b', {}, 'Utilisation hors connexion'),
      h('p', {}, 'Les zones consultées sont conservées sur l\'appareil. Pour être sûr d\'avoir votre secteur sans réseau, enregistrez-le :'),
      saveBtn),
    h('div', { class: 'card' }, h('b', {}, 'Source des données'),
      h('p', {}, m ? `${m.count.toLocaleString('fr-FR')} défibrillateurs en service, issus de la base nationale Géo'DAE (${m.source.producer}). Données actualisées automatiquement chaque jour, dernière mise à jour le ${fmtDate(m.generatedAt)}.` : 'Chargement…'),
      h('p', { class: 'small' }, 'Sont écartés : les appareils déclarés hors service, absents ou supprimés, les doublons et les positions incohérentes. Les informations sont déclarées par les exploitants : un DAE peut avoir été déplacé.'),
      h('p', { class: 'small' }, 'Licence : ', m?.source.licence || 'Licence Ouverte 2.0', '. ',
        h('a', { href: 'https://www.data.gouv.fr/fr/datasets/geodae-base-nationale-des-defibrillateurs/', target: '_blank', rel: 'noopener' }, 'Jeu de données sur data.gouv.fr')),
      h('p', { class: 'small' }, 'Vous exploitez un DAE ou repérez une erreur ? ', h('a', { href: DECLARE_URL, target: '_blank', rel: 'noopener' }, 'Déclarer ou corriger sur Géo\'DAE'), '.')),
    h('div', { class: 'card' }, h('b', {}, 'Vie privée'),
      h('ul', { class: 'notes' },
        h('li', {}, 'Aucun compte, aucun cookie, aucune publicité, aucune mesure d\'audience.'),
        h('li', {}, 'Votre position est traitée uniquement sur votre appareil pour calculer les distances.'),
        h('li', {}, 'Les adresses saisies, et la position quand vous affichez « Ma position », sont transmises au service public de géocodage de l\'IGN pour trouver l\'adresse correspondante. Le fond de carte est fourni par l\'IGN.'),
        h('li', {}, 'L\'itinéraire s\'ouvre dans l\'application de cartographie de votre choix, selon ses propres conditions.'))),
    h('div', { class: 'card' }, h('b', {}, 'Avertissement'),
      h('p', { class: 'small' }, 'Application indépendante, gratuite et non officielle. Elle ne remplace pas l\'appel aux secours : en cas d\'urgence, appelez d\'abord le 15, le 18 ou le 112. L\'exactitude et la disponibilité des défibrillateurs ne peuvent être garanties.')),
    h('div', { class: 'card qse' }, h('img', { class: 'qse-logo', src: 'icons/qsenord-logo.png', alt: 'QSE NORD – Prévenir, Former, Protéger', width: '220', height: '69' }), h('b', {}, 'Proposé par QSE NORD'),
      h('p', {}, 'Organisme de formation et de conseil en prévention des risques professionnels, basé dans les Hauts-de-France, certifié Qualiopi et habilité INRS : SST, premiers secours, sécurité incendie, gestion de crise.'),
      h('p', { class: 'small' }, 'Cette application est mise gratuitement à disposition de tous, sans publicité.'),
      h('a', { class: 'primary', href: QSE_URL, target: '_blank', rel: 'noopener' }, 'Découvrir QSE NORD →')),
    h('p', { class: 'muted small center' }, `DAE à proximité v${APP_VERSION} · QSE NORD · Fonds de carte © IGN – Géoplateforme`));
}

async function saveZone(e) {
  const btn = e.currentTarget;
  if (!state.pos) { toast('Localisez-vous d\'abord (onglet Proximité).'); return; }
  btn.disabled = true; btn.textContent = 'Enregistrement…';
  try {
    const r = await prefetchAround(state.pos.lat, state.pos.lon, 15000);
    try { localStorage.setItem('dae.zone', JSON.stringify({ lat: state.pos.lat, lon: state.pos.lon, v: getMeta()?.version })); } catch { /* stockage indisponible */ }
    btn.textContent = `✓ Zone enregistrée (${r.ok} secteurs)`;
  } catch { btn.disabled = false; btn.textContent = 'Échec, réessayer'; }
}

// Zone hors connexion : re-téléchargée automatiquement quand les données changent.
async function refreshSavedZone(m) {
  try {
    const z = JSON.parse(localStorage.getItem('dae.zone') || 'null');
    if (!z || z.v === m.version || !navigator.onLine) return;
    await prefetchAround(z.lat, z.lon, 15000);
    localStorage.setItem('dae.zone', JSON.stringify({ ...z, v: m.version }));
  } catch { /* non bloquant */ }
}

const fmtDate = (s) => { if (!s) return '–'; const d = new Date(s); return Number.isNaN(+d) ? s : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }); };

// ---------------------------------------------------------------- carte (chargée à la demande)
let mapLoading = null;
function openMap() {
  if (!mapLoading) {
    mapLoading = import('./map.js').then((m) => m.initMap($('#map'), {
      center: state.pos, results: state.results, onSelect: (r) => openDetail({ ...r, d: state.pos ? approxDist(state.pos, r) : 0 }), hint: $('#mapHint')
    })).catch((e) => { mapLoading = null; toast('Carte indisponible : ' + e.message); });
  } else mapLoading.then(() => window.__daeMap?.invalidate(state.pos, state.results));
}

// ---------------------------------------------------------------- démarrage
function init() {
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
  $('#cprBtn').addEventListener('click', openCPR);
  $('#installBtn').addEventListener('click', install);
  refreshInstall();
  const net = () => { $('#net').hidden = navigator.onLine; };
  addEventListener('online', net); addEventListener('offline', net); net();
  renderNear({});
  const v = location.hash.slice(1);
  if (['map', 'guide', 'info'].includes(v)) show(v);
  if (v === 'urgence') openCPR();
  loadMeta().then(refreshSavedZone).catch(() => {});
  // Localisation automatique si déjà autorisée (gain de temps en urgence)
  if ('permissions' in navigator) navigator.permissions.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted') locate(); }).catch(() => {});
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
  setInterval(() => { if (state.view === 'near' && state.results.length && !document.hidden) renderNearKeepScroll(); }, 60000);
}
function renderNearKeepScroll() {
  if ($('#near').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  const y = scrollY; renderNear({}); scrollTo(0, y);
}

init();
