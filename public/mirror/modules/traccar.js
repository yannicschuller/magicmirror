// Traccar renderer: where the trackers are – a small map and one line per device.
// Pi friendly: the map and markers change only when new data arrives, no animation.
import { esc } from '../renderers.js';
import { icons } from '../icons.js';
import { loadLeaflet, TILES } from '../flights.js';

const battery = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="7.5" width="16" height="9" rx="2"/><path d="M21 10.5v3"/></svg>';

export default function render(el, mod, ctx) {
  const s = mod.settings;
  const { t } = ctx.fmt;
  const accent = ctx.general.accentColor || '#7dd3fc';
  let data = null;
  let lastHtml = '';
  let mapBox = null; // { el, map, layer, obs, key }

  const ago = (iso) => {
    const ms = Date.now() - Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const min = Math.round(ms / 60000);
    if (min < 1) return t('just now');
    const rtf = new Intl.RelativeTimeFormat(ctx.fmt.locale, { numeric: 'always', style: 'short' });
    if (min < 60) return rtf.format(-min, 'minute');
    const h = Math.round(min / 60);
    if (h < 48) return rtf.format(-h, 'hour');
    return rtf.format(-Math.round(h / 24), 'day');
  };
  const km = (v) => (v < 1 ? `${Math.round(v * 1000 / 10) * 10} m` : `${v.toLocaleString(ctx.fmt.locale, { maximumFractionDigits: v < 10 ? 1 : 0 })} km`);

  const where = (d) => {
    const p = d.position;
    if (!p) return `<span class="dim">${esc(t('No position yet'))}</span>`;
    const parts = [];
    if (d.atHome) parts.push(`<span class="trc-home">${esc(t('At home'))}</span>`);
    else if (s.showAddress !== false) {
      const place = p.geofences[0] || p.address;
      if (place) parts.push(`<span class="trc-place">${esc(place)}</span>`);
    }
    if (!d.atHome && s.showDistance !== false && d.distanceKm !== null) parts.push(`<span class="trc-dist">${esc(t('{distance} away', { distance: km(d.distanceKm) }))}</span>`);
    if (!parts.length) return '';
    return `<div class="trc-where">${icons.pin}<span>${parts.join('<span class="dim"> · </span>')}</span></div>`;
  };

  const extra = (d) => {
    const p = d.position;
    const out = [];
    if (s.showSpeed !== false && d.moving && p?.speed) out.push(`<span>${p.speed} km/h</span>`);
    if (s.showBattery !== false && p?.battery !== null && p?.battery !== undefined) {
      out.push(`<span class="trc-bat${p.battery <= 15 && !p.charging ? ' low' : ''}">${battery}${Math.round(p.battery)} %${p.charging ? ' ⚡' : ''}</span>`);
    }
    if (s.showLastUpdate !== false && d.lastUpdate) out.push(`<span>${esc(ago(d.lastUpdate))}</span>`);
    return out.length ? `<div class="trc-extra dim small">${out.join('')}</div>` : '';
  };

  const row = (d) => `<li class="trc-dev st-${d.status}${d.moving ? ' moving' : ''}">`
    + `<span class="trc-dot" title="${esc(t(d.status === 'online' ? 'Online' : d.status === 'offline' ? 'Offline' : 'Unknown'))}"></span>`
    + `<div class="trc-main"><div class="trc-name">${esc(d.name)}</div>${where(d)}${extra(d)}</div></li>`;

  const withMap = () => s.showMap !== false && data?.devices.some((d) => d.position);

  const fit = () => {
    if (!mapBox?.map || !mapBox.el.offsetWidth || !mapBox.el.offsetHeight) return;
    const L = window.L;
    mapBox.map.invalidateSize({ pan: false, animate: false });
    const pts = data.devices.filter((d) => d.position).map((d) => [d.position.lat, d.position.lon]);
    if (s.showHome !== false && data.home) pts.push([data.home.lat, data.home.lon]);
    if (!pts.length) return;
    if (pts.length === 1) mapBox.map.setView(pts[0], 14, { animate: false });
    else {
      // names sit right of their dot: keep room for them on the right
      const right = Math.min(110, Math.round(mapBox.el.offsetWidth * 0.3));
      mapBox.map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [16, 20], paddingBottomRight: [right, 16], maxZoom: 15, animate: false });
    }
  };

  const drawMap = () => {
    const L = window.L;
    const box = el.querySelector('.trc-map');
    if (!box || !L) return;
    if (mapBox?.el !== box) {
      closeMap();
      if (!box.offsetWidth) return; // hidden page: again on show()
      const map = L.map(box, { zoomControl: false, attributionControl: true, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, zoomSnap: 0.5, fadeAnimation: false, zoomAnimation: false, markerZoomAnimation: false });
      map.attributionControl.setPrefix('');
      const tiles = TILES[s.tiles] || TILES.esri_dark;
      L.tileLayer(tiles.url, { maxZoom: 18, attribution: tiles.attribution, className: tiles.className || '' }).addTo(map);
      mapBox = { el: box, map, layer: L.layerGroup().addTo(map), obs: null, key: '' };
      if (window.ResizeObserver) {
        let timer = 0;
        mapBox.obs = new ResizeObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(fit, 80);
        });
        mapBox.obs.observe(box);
      }
    }
    const key = JSON.stringify([data.home, data.devices.map((d) => [d.name, d.status, d.position?.lat, d.position?.lon])]);
    if (key === mapBox.key) return;
    mapBox.key = key;
    mapBox.layer.clearLayers();
    if (s.showHome !== false && data.home) {
      L.circleMarker([data.home.lat, data.home.lon], { radius: 4, color: '#fff', weight: 1.5, fillColor: '#000', fillOpacity: 1, interactive: false }).addTo(mapBox.layer);
    }
    for (const d of data.devices) {
      if (!d.position) continue;
      const on = d.status === 'online';
      L.circleMarker([d.position.lat, d.position.lon], { radius: 6, color: '#fff', weight: 2, fillColor: on ? accent : '#9ca3af', fillOpacity: 1, interactive: false }).addTo(mapBox.layer);
      L.marker([d.position.lat, d.position.lon], { icon: L.divIcon({ className: 'trc-label', html: `<span>${esc(d.name)}</span>`, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, keyboard: false }).addTo(mapBox.layer);
    }
    fit();
  };

  function closeMap() {
    if (!mapBox) return;
    mapBox.obs?.disconnect();
    mapBox.map.remove();
    mapBox = null;
  }

  const draw = () => {
    if (!data) return;
    const devices = data.devices;
    el.closest('.module')?.classList.toggle('empty', !devices.length && !!s.hideOffline);
    const map = withMap();
    const html = !devices.length
      ? `<div class="dim">${esc(t(s.hideOffline ? 'No device online' : 'No devices'))}</div>`
      : `<div class="trc${map ? ' has-map' : ''}">${map ? '<div class="trc-map"></div>' : ''}<ul class="trc-list">${devices.map(row).join('')}</ul></div>`;
    if (html !== lastHtml) {
      // keep the map element (and Leaflet with it) when only the list changes
      const keepMap = map && mapBox && el.querySelector('.trc-list');
      if (keepMap) el.querySelector('.trc-list').outerHTML = `<ul class="trc-list">${devices.map(row).join('')}</ul>`;
      else el.innerHTML = html;
      lastHtml = html;
    }
    if (map) loadLeaflet().then(drawMap).catch(() => {});
    else closeMap();
  };

  return {
    update(d) {
      data = d;
      draw();
    },
    tick: draw, // "vor 5 Min." moves on
    tickEvery: 60000,
    show() {
      draw();
      if (mapBox) setTimeout(fit, 50);
    },
    destroy: closeMap,
  };
}
