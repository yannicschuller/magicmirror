// Rain radar renderer: a static Leaflet map with the radar pictures painted onto one canvas
// that lies exactly over the box the server resampled (Mercator-aligned cells, see
// src/providers/radar.js). Pi 3 friendly: every picture is turned into pixels once per data
// update; the animation only swaps them on a small canvas that the browser scales up, and the
// timeline moves by transform. No requestAnimationFrame – the mirror's tick timer runs it and
// pauses it on hidden pages and with the screen off.
import { esc } from '../renderers.js';
import { loadLeaflet, TILES } from '../flights.js';
import { icons } from '../icons.js';

// colour per level (see LEVELS in the provider: 0.1 / 0.5 / 1 / 2 / 5 / 10 / 20 / 50 mm/h)
export const PALETTE = [
  null,
  [140, 200, 255, 110],
  [80, 160, 255, 150],
  [40, 200, 150, 175],
  [140, 225, 60, 190],
  [250, 220, 40, 205],
  [255, 150, 30, 215],
  [240, 60, 50, 225],
  [225, 70, 225, 235],
];
const SPEED = { slow: 900, normal: 500, fast: 250 };
const HOLD = 4; // extra ticks on the last picture before it starts over

function unrle(b64, size) {
  const bin = atob(b64);
  const out = new Uint8Array(size);
  let p = 0;
  for (let i = 0; i + 1 < bin.length; i += 2) {
    const n = bin.charCodeAt(i + 1);
    out.fill(bin.charCodeAt(i), p, p + n);
    p += n;
  }
  return out;
}

export default function render(el, mod, ctx, region) {
  const s = mod.settings;
  const { t } = ctx.fmt;
  const full = region === 'fullscreen';
  const animate = s.animate !== false && !ctx.general.ecoMode;
  // height 0: square map, or the region's free height with "fill height" (CSS)
  const fixedH = s.height > 0 && !full;
  if (!full) el.closest('.module')?.classList.add('rd-flex');

  el.innerHTML = `<div class="radar${full ? ' full' : ''}">`
    + (s.showSummary !== false ? '<div class="rd-sum"></div>' : '')
    + `<div class="rd-map"${fixedH ? ` style="flex-basis:${s.height}vh;aspect-ratio:auto;max-height:none"` : ''}></div>`
    + (s.showTimeline !== false ? '<div class="rd-line"><span class="rd-clock"></span><span class="rd-tag"></span><div class="rd-bar"><i class="rd-fill"></i><b class="rd-now"></b></div></div>' : '')
    + (s.showLegend ? `<div class="rd-legend small dim"><span>${esc(t('light'))}</span><i style="background:linear-gradient(90deg,${PALETTE.slice(1).map((c) => `rgba(${c[0]},${c[1]},${c[2]},1)`).join(',')})"></i><span>${esc(t('heavy'))}</span></div>` : '')
    + '</div>';
  const mapEl = el.querySelector('.rd-map');
  const sumEl = el.querySelector('.rd-sum');
  const clockEl = el.querySelector('.rd-clock');
  const tagEl = el.querySelector('.rd-tag');
  const fillEl = el.querySelector('.rd-fill');
  const nowEl = el.querySelector('.rd-now');

  let data = null;
  let pictures = []; // ImageData per frame
  let labels = []; // its time
  let frame = 0;
  let hold = 0;
  let sumMinute = 0;
  let map = null;
  let boundsKey = '';
  let resizeObs = null;
  const canvas = document.createElement('canvas');
  canvas.className = 'rd-canvas';
  const c2d = canvas.getContext('2d');
  let leafletReady = false;
  loadLeaflet().then(() => {
    leafletReady = true;
    if (data) setup();
  });

  function setup() {
    const L = window.L;
    const b = data.bounds;
    const key = JSON.stringify(b);
    if (map && key === boundsKey) return place();
    boundsKey = key;
    if (!map) {
      map = L.map(mapEl, { zoomControl: false, attributionControl: true, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, fadeAnimation: false, zoomAnimation: false, markerZoomAnimation: false, zoomSnap: 0 });
      const tiles = s.tiles === 'none' ? null : TILES[s.tiles] || { url: s.tileUrl, attribution: '' };
      if (tiles?.url) L.tileLayer(tiles.url, { maxZoom: 18, attribution: tiles.attribution, className: tiles.className || '' }).addTo(map);
      map.attributionControl.addAttribution('Radar © DWD');
      map.getPane('overlayPane').append(canvas);
      map.on('zoomend viewreset moveend', place);
      if (window.ResizeObserver) {
        let timer = 0;
        resizeObs = new ResizeObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(relayout, 60);
        });
        resizeObs.observe(mapEl);
      }
    }
    if (data.center) {
      map.eachLayer((l) => l.options?.home && map.removeLayer(l));
      L.circleMarker([data.center.lat, data.center.lon], { home: true, radius: 5, color: '#fff', weight: 2, fillColor: ctx.general.accentColor, fillOpacity: 1, interactive: false }).addTo(map);
    }
    relayout();
  }

  // Fill the map's box with the radar box (cropping its edges rather than leaving empty map).
  function relayout() {
    if (!map || !mapEl.offsetWidth || !mapEl.offsetHeight) return;
    map.invalidateSize({ pan: false, animate: false });
    const b = data.bounds;
    const bounds = window.L.latLngBounds([b.s, b.w], [b.n, b.e]);
    map.setView(bounds.getCenter(), map.getBoundsZoom(bounds, true), { animate: false, reset: true });
    place();
  }

  function place() {
    if (!map || !data) return;
    const L = window.L;
    const b = data.bounds;
    const nw = map.latLngToLayerPoint([b.n, b.w]);
    const se = map.latLngToLayerPoint([b.s, b.e]);
    L.DomUtil.setPosition(canvas, nw);
    canvas.style.width = `${se.x - nw.x}px`;
    canvas.style.height = `${se.y - nw.y}px`;
  }

  function prepare(d) {
    const n = d.size;
    canvas.width = n;
    canvas.height = n;
    labels = d.frames.map((f) => ctx.fmt.time(new Date(f.t)));
    pictures = d.frames.map((f) => {
      const levels = unrle(f.d, n * n);
      const img = c2d.createImageData(n, n);
      for (let i = 0; i < levels.length; i++) {
        const c = PALETTE[levels[i]];
        if (!c) continue;
        img.data.set(c, i * 4);
      }
      return img;
    });
  }

  const nowIndex = () => (data.now >= 0 ? data.now : Math.max(0, data.frames.length - 1));

  function paint() {
    if (!data || !pictures.length) return;
    const f = data.frames[frame];
    c2d.putImageData(pictures[frame], 0, 0);
    if (clockEl) {
      // fixed-width digits, so only a changed tag can move anything
      clockEl.textContent = labels[frame];
      const tag = frame === nowIndex() ? (data.stale ? '' : t('now')) : f.fc ? t('Forecast') : '';
      if (tagEl.textContent !== tag) {
        tagEl.textContent = tag;
        tagEl.className = `rd-tag${f.fc ? ' fc' : ''}${frame === nowIndex() ? ' now' : ''}`;
      }
      const last = Math.max(1, data.frames.length - 1);
      fillEl.style.transform = `scaleX(${(frame / last).toFixed(4)})`;
    }
  }

  function summary() {
    if (!sumEl || !data) return;
    const r = data.summary || { kind: 'none' };
    const fcMin = Number(s.forecastMinutes ?? 120);
    let text;
    // measured more than 30 min ago: say so instead of "no rain" (nothing newer to go by)
    if (data.stale) text = t('Last update: {when}', { when: ctx.fmt.time(new Date(data.measuredAt)) });
    else if (r.kind === 'none') text = fcMin >= 120 ? t('No rain in the next 2 hours') : fcMin > 0 ? t('No rain in the next hour') : t('No rain right now');
    else if (r.kind === 'continues') text = fcMin >= 120 ? t('Rain for the next 2 hours') : fcMin > 0 ? t('Rain for the next hour') : t('Raining right now');
    else {
      const mins = Math.round((Date.parse(r.at) - Date.now()) / 60000);
      const at = ctx.fmt.time(new Date(r.at));
      text = r.kind === 'starts' ? t('Rain from {time}', { time: at }) : t('Rain stops around {time}', { time: at });
      if (mins > 0) text += ` · ${t('in {n} min', { n: mins })}`;
    }
    if (!data.stale && r.intensity && r.intensity !== 'light' && r.kind !== 'stops' && r.kind !== 'none') text += ` (${t(r.intensity)})`;
    const html = `<span class="rd-ico">${icons.umbrella}</span><span>${esc(text)}</span>`;
    if (sumEl.dataset.html !== html) {
      sumEl.dataset.html = html;
      sumEl.innerHTML = html;
      sumEl.className = `rd-sum kind-${data.stale ? 'none' : r.kind}`;
    }
  }

  function draw() {
    if (!data) return;
    if (nowEl) {
      const last = Math.max(1, data.frames.length - 1);
      nowEl.style.left = `${((nowIndex() / last) * 100).toFixed(2)}%`;
      nowEl.hidden = data.frames.length < 2;
    }
    summary();
    paint();
  }

  return {
    update(d) {
      if (d.needsSetup || !Array.isArray(d.frames)) return;
      data = d;
      prepare(d);
      frame = nowIndex();
      hold = HOLD;
      if (leafletReady) setup();
      draw();
    },
    show: () => {
      // same size as before (a page coming back): the map is still right
      const size = map?.getSize();
      if (map && (size.x !== mapEl.clientWidth || size.y !== mapEl.clientHeight)) relayout();
      draw();
    },
    tick() {
      if (!data) return;
      if (animate && data.frames.length > 1) {
        if (hold > 0) hold--;
        else {
          frame = (frame + 1) % data.frames.length;
          if (frame === data.frames.length - 1 || frame === nowIndex()) hold = frame === nowIndex() ? 1 : HOLD;
          paint();
        }
      }
      // the text only counts minutes – no need to format it with every picture
      const minute = Math.floor(Date.now() / 60000);
      if (minute !== sumMinute) {
        sumMinute = minute;
        summary();
      }
    },
    tickEvery: animate ? SPEED[s.speed] || SPEED.normal : 30000,
    destroy() {
      resizeObs?.disconnect();
      map?.remove();
    },
  };
}
