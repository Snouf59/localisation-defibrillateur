// Interprétation des horaires Géo'DAE (sous-ensemble du format OpenStreetMap
// « opening_hours ») et des jours fériés français.
// Retourne toujours un résultat prudent : en cas de doute => « inconnu ».

const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']; // index = Date.getDay()
const MONTH_FR = { Jan: 'janv.', Feb: 'févr.', Mar: 'mars', Apr: 'avr.', May: 'mai', Jun: 'juin', Jul: 'juil.', Aug: 'août', Sep: 'sept.', Oct: 'oct.', Nov: 'nov.', Dec: 'déc.' };
const DAY_FR = { Mo: 'lun.', Tu: 'mar.', We: 'mer.', Th: 'jeu.', Fr: 'ven.', Sa: 'sam.', Su: 'dim.' };
const DAY_LONG = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

// ---------------------------------------------------------------- jours fériés
function easter(y) { // algorithme de Meeus/Jones/Butcher
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day);
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const holidayCache = new Map();
export function isPublicHoliday(date) {
  const y = date.getFullYear();
  if (!holidayCache.has(y)) {
    const e = easter(y), plus = (n) => ymd(new Date(y, e.getMonth(), e.getDate() + n));
    holidayCache.set(y, new Set([`${y}-01-01`, plus(1), `${y}-05-01`, `${y}-05-08`, plus(39), plus(50),
      `${y}-07-14`, `${y}-08-15`, `${y}-11-01`, `${y}-11-11`, `${y}-12-25`]));
  }
  return holidayCache.get(y).has(ymd(date));
}

// ---------------------------------------------------------------- analyse
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PERIOD = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})-(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) )?(\d{1,2}) (\w+)$/;
const inClosure = (p, d) => {
  const v = d.getMonth() * 100 + d.getDate();
  return p.closures.some(([a, b]) => (a <= b ? v >= a && v <= b : v >= a || v <= b));
};
const TIME = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/;
function parseTimes(s) {
  const spans = [];
  for (const part of s.split(',')) {
    const m = TIME.exec(part.trim());
    if (!m) return null;
    const a = +m[1] * 60 + +m[2];
    let b = +m[3] * 60 + +m[4];
    if (a > 1440 || b > 1440 || +m[2] > 59 || +m[4] > 59) return null;
    if (b === 1439) b = 1440; // « 23:59 » = jusqu'à minuit
    spans.push([a, b]);
  }
  return spans;
}
function parseDays(s) {
  const days = new Set();
  let ph = false;
  for (const part of s.split(',')) {
    const p = part.trim();
    if (p === 'PH') { ph = true; continue; }
    const m = /^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/.exec(p);
    if (!m) return null;
    const a = DAYS.indexOf(m[1]), b = m[2] ? DAYS.indexOf(m[2]) : a;
    for (let i = a; ; i = (i + 1) % 7) { days.add(i); if (i === b) break; }
  }
  return { days, ph };
}

// Renvoie { week: [7 listes de plages], ph: plages|null } ou null si illisible.
const parsed = new Map();
export function parseHours(spec) {
  if (!spec) return null;
  if (parsed.has(spec)) return parsed.get(spec);
  let res = null;
  try { res = parseInner(spec); } catch { res = null; }
  if (parsed.size > 5000) parsed.clear();
  parsed.set(spec, res);
  return res;
}
function parseInner(spec) {
  const week = Array.from({ length: 7 }, () => null);
  let ph = null;
  const closures = [];
  const rules = spec.split(';').map((r) => r.trim()).filter(Boolean);
  if (!rules.length) return null;
  for (const rule of rules) {
    if (rule === '24/7') { for (let d = 0; d < 7; d++) week[d] = [[0, 1440]]; continue; }
    const per = PERIOD.exec(rule);
    if (per) {
      const a = MONTHS.indexOf(per[1]) * 100 + +per[2];
      const b = MONTHS.indexOf(per[3] || per[1]) * 100 + +per[4];
      if (per[5].toLowerCase() !== 'off' && per[5].toLowerCase() !== 'closed') return null;
      closures.push([a, b]);
      continue;
    }
    const m = /^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?|PH)(?:\s*,\s*(?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?|PH))*)?\s*(.*)$/.exec(rule);
    if (!m) return null;
    const daySpec = m[1] ? parseDays(m[1].replace(/\s+/g, '')) : { days: new Set([0, 1, 2, 3, 4, 5, 6]), ph: false };
    if (!daySpec) return null;
    const rest = m[2].trim().toLowerCase();
    let spans;
    if (rest === 'off' || rest === 'closed') spans = [];
    else if (rest === '' || rest === 'open') spans = [[0, 1440]];
    else if (rest === '24/7') spans = [[0, 1440]];
    else { spans = parseTimes(rest); if (!spans) return null; }
    for (const d of daySpec.days) week[d] = spans;
    if (daySpec.ph) ph = spans;
  }
  // Jours non mentionnés => fermés (sémantique OSM)
  for (let d = 0; d < 7; d++) if (!week[d]) week[d] = [];
  // Horaires entièrement fermés : en pratique « non renseigné » => illisible
  if (week.every((w) => w.length === 0) && (!ph || ph.length === 0)) return null;
  return { week, ph, closures };
}

// Plages effectives d'un jour donné (gère les plages passant minuit).
function spansFor(p, date) {
  if (inClosure(p, date)) return [];
  const day = date.getDay();
  const today = (isPublicHoliday(date) && p.ph) ? p.ph : p.week[day];
  const prev = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
  const yesterday = (isPublicHoliday(prev) && p.ph) ? p.ph : p.week[prev.getDay()];
  const out = [];
  for (const [a, b] of today) out.push(b > a ? [a, b] : [a, 1440]);
  if (!inClosure(p, prev)) for (const [a, b] of yesterday) if (b < a && b > 0) out.push([0, b]);
  return out;
}

const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}h${String(m % 60).padStart(2, '0')}`;

// Statut à l'instant « now » : { state: 'open'|'closed'|'unknown', label }
export function hoursStatus(spec, now = new Date()) {
  const p = parseHours(spec);
  if (!p) return { state: 'unknown', label: 'Horaires non renseignés' };
  const allDay = !p.closures.length && p.week.every((w) => w.length === 1 && w[0][0] === 0 && w[0][1] === 1440) && (!p.ph || (p.ph.length === 1 && p.ph[0][1] === 1440));
  if (allDay) return { state: 'open', label: 'Accessible 24 h/24, 7 j/7', always: true };
  const min = now.getHours() * 60 + now.getMinutes();
  const spans = spansFor(p, now).sort((a, b) => a[0] - b[0]);
  const cur = spans.find(([a, b]) => min >= a && min < b);
  if (cur) {
    // fusionner avec la plage suivante contiguë
    let end = cur[1];
    for (const [a, b] of spans) if (a <= end && b > end) end = b;
    return { state: 'open', label: end >= 1440 ? 'Accessible jusqu\'à minuit' : `Accessible jusqu'à ${hhmm(end)}` };
  }
  // prochaine ouverture (7 jours)
  for (let k = 0; k < 62; k++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k);
    const s = spansFor(p, d).filter(([a]) => k > 0 || a > min).sort((x, y) => x[0] - y[0]);
    if (s.length) {
      const when = k === 0 ? 'aujourd\'hui' : k === 1 ? 'demain' : k < 7 ? DAY_LONG[d.getDay()] : `le ${d.getDate()}/${String(d.getMonth() + 1).padStart(2, '0')}`;
      return { state: 'closed', label: `Fermé · ouvre ${when} à ${hhmm(s[0][0])}` };
    }
  }
  return { state: 'closed', label: 'Fermé' };
}

// Texte lisible en français.
export function hoursText(spec) {
  if (!spec) return 'Non renseignés';
  if (spec.trim() === '24/7') return '24 h/24, 7 j/7';
  return spec
    .replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su)\b/g, (d) => DAY_FR[d])
    .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})/g, (_, m, d) => `${+d} ${MONTH_FR[m]}`)
    .replace(/\bPH\b/g, 'jours fériés')
    .replace(/\boff\b/gi, 'fermé')
    .replace(/(\d{2}):(\d{2})/g, '$1h$2')
    .replace(/-/g, '–')
    .replace(/;\s*/g, ' · ')
    .replace(/,(?=\d)/g, ', ');
}
