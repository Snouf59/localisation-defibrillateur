// Outils géographiques.
const R = 6371008.8; // rayon terrestre moyen (m)
const rad = (d) => (d * Math.PI) / 180;

export function distance(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function bearing(lat1, lon1, lat2, lon2) {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const DIRS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
export const cardinal = (deg) => DIRS[Math.round(deg / 45) % 8];

export function fmtDistance(m) {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`;
}

// Temps à pied : distance à vol d'oiseau x 1,3 (détours), 5 km/h.
// Au-delà de 1,5 km : estimation en voiture (x 1,4, 40 km/h de moyenne).
export function fmtWalk(m) {
  if (m > 1500) return `~${Math.max(2, Math.round((m * 1.4) / 667))} min en voiture`;
  const min = Math.max(1, Math.round((m * 1.3) / 83));
  return `${min} min à pied`;
}

// Distance minimale entre un point et un rectangle lat/lon.
export function distanceToBox(lat, lon, s, w, n, e) {
  const cl = Math.min(Math.max(lat, s), n), co = Math.min(Math.max(lon, w), e);
  return distance(lat, lon, cl, co);
}

export function dms(v, pos, neg) {
  const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60), s = ((a - d - m / 60) * 3600).toFixed(1);
  return `${d}°${String(m).padStart(2, '0')}'${s.padStart(4, '0').replace('.', ',')}" ${v >= 0 ? pos : neg}`;
}
