// Carte Leaflet (hébergée localement) avec fond IGN Plan v2 (Géoplateforme, libre et gratuit).
import { inBounds } from './data.js';

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  return new Promise((res, rej) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = new URL('../vendor/leaflet/leaflet.css', import.meta.url).href;
    document.head.append(css);
    const s = document.createElement('script');
    s.src = new URL('../vendor/leaflet/leaflet.js', import.meta.url).href;
    s.onload = () => res(window.L); s.onerror = () => rej(new Error('Leaflet non chargé'));
    document.head.append(s);
  });
}

const IGN = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';

export async function initMap(el, { center, results, onSelect, hint }) {
  const L = await loadLeaflet();
  const map = L.map(el, { preferCanvas: true, zoomControl: true, attributionControl: true });
  L.tileLayer(IGN, { minZoom: 5, maxZoom: 19, maxNativeZoom: 18, attribution: '© IGN – Géoplateforme · DAE : Géo\'DAE' }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  map.createPane('me').style.zIndex = 650;
  const me = L.layerGroup().addTo(map);
  const meRenderer = L.svg({ pane: 'me' });
  const renderer = L.canvas({ padding: 0.3 });
  let seq = 0;

  const colors = (r) => (r.flags & 1 ? '#14845a' : '#f58220');
  async function refresh() {
    const my = ++seq;
    if (map.getZoom() < 13) {
      layer.clearLayers();
      hint.textContent = 'Zoomez pour afficher les défibrillateurs.'; hint.hidden = false;
      return;
    }
    const b = map.getBounds();
    const list = await inBounds(b.getSouth(), b.getWest(), b.getNorth(), b.getEast());
    if (my !== seq) return;
    layer.clearLayers();
    if (!list) { hint.textContent = 'Zone trop grande : zoomez.'; hint.hidden = false; return; }
    hint.hidden = true;
    for (const r of list) {
      L.circleMarker([r.lat, r.lon], { renderer, radius: 8, weight: 2, color: '#343638', fillColor: colors(r), fillOpacity: 0.95 })
        .on('click', () => onSelect(r)).addTo(layer);
    }
  }
  map.on('moveend', refresh);

  function setMe(pos) {
    me.clearLayers();
    if (!pos) return;
    if (pos.acc) L.circle([pos.lat, pos.lon], { radius: pos.acc, weight: 1, color: '#1565c0', fillOpacity: 0.08, renderer: meRenderer, interactive: false }).addTo(me);
    L.circleMarker([pos.lat, pos.lon], { radius: 8, weight: 3, color: '#fff', fillColor: '#1565c0', fillOpacity: 1, renderer: meRenderer, interactive: false }).addTo(me);
  }
  function fit(pos, res) {
    setMe(pos);
    if (pos && res?.length) {
      const pts = [[pos.lat, pos.lon], ...res.slice(0, 3).map((r) => [r.lat, r.lon])];
      map.fitBounds(pts, { padding: [40, 40], maxZoom: 17 });
    } else if (pos) map.setView([pos.lat, pos.lon], 16);
  }

  if (center) fit(center, results); else map.setView([46.6, 2.4], 6);
  map.__fitted = !!center;
  refresh();
  window.__daeMap = {
    showResults: (pos, res) => { setMe(pos); if (!map.__fitted) { fit(pos, res); map.__fitted = true; } },
    invalidate: (pos, res) => { map.invalidateSize(); if (pos && !map.__fitted) { fit(pos, res); map.__fitted = true; } }
  };
  setTimeout(() => map.invalidateSize(), 50);
  return map;
}
