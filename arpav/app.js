/* Visualizzatore clima ARPAV — logica dell'interfaccia */
'use strict';

/* Da dove arrivano i dati.
   - In locale con server.py: stesso indirizzo (/api/v2), il proxy è server.py.
   - Online (GitHub Pages): l'API ARPAV non manda gli header CORS, quindi le richieste
     passano dalla Edge Function Supabase "arpav-proxy" (supabase/functions/arpav-proxy). */
const REMOTE_PROXY = 'https://upylfcisqsjypxlwowrt.supabase.co/functions/v1/arpav-proxy';
let API_ORIGIN = '';
let API = '/api/v2';
async function resolveApi() {
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
    // server.py risponde a /__health; un server statico qualsiasi no
    try { const r = await fetch('/__health', { cache: 'no-store' }); API_ORIGIN = r.ok && (await r.json()).ok ? '' : REMOTE_PROXY; }
    catch (_) { API_ORIGIN = REMOTE_PROXY; }
  } else API_ORIGIN = REMOTE_PROXY;
  API = API_ORIGIN + '/api/v2';
}
const UPSTREAM_RE = /^https?:\/\/clima\.arpa\.veneto\.it/;
const NOW_YEAR = new Date().getFullYear();

/* ------------------------------------------------------------------ */
/* Etichette e colori                                                  */
/* ------------------------------------------------------------------ */
const L_PERIOD = {
  all_year: 'Anno', winter: 'Inverno', spring: 'Primavera', summer: 'Estate', autumn: 'Autunno',
  january: 'Gen', february: 'Feb', march: 'Mar', april: 'Apr', may: 'Mag', june: 'Giu',
  july: 'Lug', august: 'Ago', september: 'Set', october: 'Ott', november: 'Nov', december: 'Dic'
};
const L_PERIOD_LONG = {
  january: 'Gennaio', february: 'Febbraio', march: 'Marzo', april: 'Aprile', may: 'Maggio', june: 'Giugno',
  july: 'Luglio', august: 'Agosto', september: 'Settembre', october: 'Ottobre', november: 'Novembre', december: 'Dicembre'
};
const L_SCEN = { rcp26: 'RCP2.6', rcp45: 'RCP4.5', rcp85: 'RCP8.5' };
const SCEN_DESC = { rcp26: 'forte mitigazione', rcp45: 'intermedio', rcp85: 'nessuna mitigazione' };
const SCEN_COLOR = { rcp26: '#4ea1ff', rcp45: '#f5b041', rcp85: '#ff5d5d' };
const L_TW = { tw1: '2021–2050', tw2: '2071–2100' };
const TW_RANGE = { tw1: [2021, 2050], tw2: [2071, 2100] };
const L_PARAM = {
  scenario: 'Scenario', climatological_model: 'Modello climatico', year_period: "Periodo dell'anno",
  time_window: 'Orizzonte temporale', reference_period: 'Periodo di riferimento', decade: 'Decennio'
};
const VAR_GROUPS = [
  ['Temperatura', ['tas', 'tasmin', 'tasmax']],
  ['Caldo estremo', ['su30', 'tr', 'hwdi']],
  ['Freddo e neve', ['fd', 'snwdays']],
  ['Energia', ['hdds', 'cdds']],
  ['Precipitazione', ['pr', 'r95ptot', 'cdd']]
];
const VAR_SHORT = {
  tas: 'Temp. media', tasmin: 'Temp. minima', tasmax: 'Temp. massima', tr: 'Notti tropicali',
  su30: 'Giorni > 30 °C', fd: 'Giorni di gelo', hwdi: 'Ondate di calore', hdds: 'Gradi giorno risc.',
  cdds: 'Gradi giorno raffr.', pr: 'Precipitazione', r95ptot: 'Pioggia estrema', cdd: 'Giorni secchi',
  snwdays: 'Giorni con neve'
};

function kindLabel(agg, meas) {
  const k = agg + '|' + meas;
  return ({
    'annual|absolute': 'Serie annuale', 'annual|anomaly': 'Anomalia annuale',
    '30yr|anomaly': 'Anomalia trentennale', '30yr|absolute': 'Media trentennale',
    'ten_year|absolute': 'Media decennale', 'ten_year|anomaly': 'Anomalia decennale'
  })[k] || (agg + ' · ' + meas);
}
const AGG_KEY = { annual: 'annual', '30yr': 'thirty_year', thirty_year: 'thirty_year', ten_year: 'ten_year' };

/* ------------------------------------------------------------------ */
/* Utilità                                                             */
/* ------------------------------------------------------------------ */
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const local = url => url.replace(UPSTREAM_RE, '');
const memo = new Map();
function once(key, fn) {
  if (!memo.has(key)) memo.set(key, fn().catch(e => { memo.delete(key); throw e; }));
  return memo.get(key);
}
async function getJSON(path) {
  const url = path.startsWith('/api/') ? API_ORIGIN + path : API + path;
  const r = await fetch(url);
  if (!r.ok) {
    let msg = r.status + '';
    try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail || j).slice(0, 200); } catch (_) {}
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return r.json();
}
async function getText(path) {
  const r = await fetch(path.startsWith('/api/') ? API_ORIGIN + path : API + path);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const mean = a => { const v = a.filter(Number.isFinite); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
const yearOf = iso => new Date(iso).getUTCFullYear();
function argbToHex(c) { return c && c.length === 9 ? '#' + c.slice(3) : c; }
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function lerpColor(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const c = [16, 8, 0].map(s => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t));
  return '#' + c.map(x => x.toString(16).padStart(2, '0')).join('');
}
function colorFor(legend, v) {
  if (!legend || !legend.length || !Number.isFinite(v)) return '#888';
  if (v <= legend[0].value) return legend[0].color;
  for (let i = 1; i < legend.length; i++) {
    if (v <= legend[i].value) {
      const a = legend[i - 1], b = legend[i];
      return lerpColor(a.color, b.color, (v - a.value) / (b.value - a.value || 1));
    }
  }
  return legend[legend.length - 1].color;
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.className = 'toast', 3200);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* Stato                                                               */
/* ------------------------------------------------------------------ */
const S = {
  mode: 'forecast',
  sel: { forecast: {}, historical: {} },
  combos: { forecast: [], historical: [] },
  combo: null,
  cfg: {},            // configuration parameters: name -> {value: label}
  indicators: {},     // identifier -> indicator
  municipalities: [],
  stations: null,
  point: null,
  coverage: null,
  times: [],
  timeIdx: 0,
  opacity: 0.82,
  showUncert: true,
  showStations: false,
  chartOpts: { raw: true, models: false, obs: true },
  playing: false,
  tokens: { cov: 0, ana: 0 }
};
let map, wmsLayer, pointMarker, stationsLayer, chart;

function fmt(v, prec = 1) {
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('it-IT', { minimumFractionDigits: prec, maximumFractionDigits: prec });
}
function fmtDelta(v, prec = 1) {
  if (!Number.isFinite(v)) return '—';
  return (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(v), prec);
}
function label(param, value) {
  if (param === 'scenario') return L_SCEN[value] || value;
  if (param === 'time_window') return L_TW[value] || value;
  if (param === 'year_period') return L_PERIOD_LONG[value] || L_PERIOD[value] || value;
  const c = S.cfg[param] || S.cfg['historical_' + param];
  return (c && c[value]) || value.replace(/^decade_/, '').replace(/^climate_standard_normal_/, '').replace(/_/g, '–');
}
function varLabel(v) { return (S.cfg.climatological_variable || {})[v] || v; }

/* ------------------------------------------------------------------ */
/* Avvio                                                               */
/* ------------------------------------------------------------------ */
async function boot() {
  try {
    await resolveApi();
    const [cp, fc, hc, ind] = await Promise.all([
      getJSON('/coverages/configuration-parameters?limit=100'),
      getJSON('/coverages/forecast-variable-combinations?navigation_section=advanced'),
      getJSON('/coverages/historical-variable-combinations?navigation_section=advanced'),
      getJSON('/climatic-indicators?limit=100')
    ]);
    for (const p of cp.items || []) {
      S.cfg[p.name] = {};
      for (const v of p.allowed_values || []) S.cfg[p.name][v.name] = v.display_name_italian || v.display_name_english || v.name;
    }
    S.combos.forecast = fc.combinations || [];
    S.combos.historical = hc.combinations || [];
    for (const i of ind.items || []) S.indicators[i.identifier] = i;
  } catch (e) {
    $('.boot-text').innerHTML = 'Non riesco a contattare il server dei dati.<br><small>' + (e.message || e) + '</small><br><br>Controlla la connessione e ricarica la pagina.';
    $('.boot-logo').style.animation = 'none';
    return;
  }

  initMap();
  restoreFromHash();
  bindUI();
  setMode(S.mode, true);
  $('#boot').classList.add('gone');
  $('#app').classList.remove('booting');
  setTimeout(() => $('#boot').remove(), 500);

  getJSON('/municipalities/municipality-centroids?limit=2000').then(j => {
    S.municipalities = (j.features || []).map(f => ({
      name: f.properties.name, prov: f.properties.province_name, region: f.properties.region_name,
      lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], key: norm(f.properties.name)
    }));
    if (S.point && !S.point.name) { S.point.name = nearestName(S.point.lat, S.point.lon); updatePanelTitle(); }
  }).catch(() => {});
}

/* ------------------------------------------------------------------ */
/* Mappa                                                               */
/* ------------------------------------------------------------------ */
function initMap() {
  map = L.map('map', { zoomControl: false, minZoom: 6, maxZoom: 13, maxBounds: [[42.5, 7.5], [49, 17]], worldCopyJump: false })
    .setView([45.95, 12.35], 8);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/';
  L.tileLayer(ESRI + 'World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
    maxNativeZoom: 16, attribution: 'Sfondo © Esri, HERE, Garmin, © OpenStreetMap'
  }).addTo(map);
  map.createPane('labels');
  map.getPane('labels').style.zIndex = 650;
  map.getPane('labels').style.pointerEvents = 'none';
  L.tileLayer(ESRI + 'World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, pane: 'labels' }).addTo(map);
  map.createPane('stations'); map.getPane('stations').style.zIndex = 660;
  map.on('click', e => setPoint({ lat: e.latlng.lat, lon: e.latlng.lng }, { popup: true }));
}

function makeWms(cov, time) {
  const layer = (S.showUncert || !cov.wms_secondary_layer_name) ? cov.wms_main_layer_name : cov.wms_secondary_layer_name;
  const opts = {
    layers: layer, format: 'image/png', transparent: true, version: '1.3.0',
    opacity: S.opacity, attribution: 'Dati © ARPAV · ARPA FVG', className: 'wms-layer'
  };
  if (time) opts.time = time;
  return L.tileLayer.wms(cov.wms_base_url, opts);
}

function swapLayer(next) {
  return new Promise(resolve => {
    const prev = wmsLayer;
    wmsLayer = next;
    let done = false;
    const finish = () => {
      if (done) return; done = true;
      if (prev && map.hasLayer(prev)) map.removeLayer(prev);
      $('#mapLoading').classList.add('hidden');
      resolve();
    };
    next.on('load', finish);
    next.on('tileerror', () => {});
    $('#mapLoading').classList.remove('hidden');
    next.addTo(map);
    setTimeout(finish, 6000);
  });
}

function expandTimes(txt) {
  const out = [];
  for (const raw of (txt || '').split(',')) {
    const part = raw.trim(); if (!part) continue;
    if (part.includes('/')) {
      const [a, b, p] = part.split('/');
      let t = new Date(a); const end = new Date(b);
      const m = /P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?/.exec(p || '') || [];
      const Y = +m[1] || 0, M = +m[2] || 0, D = +m[3] || 0;
      if (!Y && !M && !D) { out.push(a); continue; }
      let guard = 0;
      while (t <= end && guard++ < 600) {
        out.push(t.toISOString());
        t = new Date(t); t.setUTCFullYear(t.getUTCFullYear() + Y); t.setUTCMonth(t.getUTCMonth() + M); t.setUTCDate(t.getUTCDate() + D);
      }
    } else out.push(part);
  }
  return out;
}

function capabilities(cov) {
  return once('cap:' + cov.identifier, async () => {
    const xml = await getText(local(cov.wms_base_url) + '?service=WMS&request=GetCapabilities&version=1.3.0');
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const layers = {};
    for (const l of doc.getElementsByTagName('Layer')) {
      const nameEl = [...l.children].find(c => c.tagName === 'Name');
      if (!nameEl) continue;
      const dim = [...l.children].find(c => c.tagName === 'Dimension' && c.getAttribute('name') === 'time');
      layers[nameEl.textContent.trim()] = {
        times: dim ? expandTimes(dim.textContent) : [],
        def: dim ? dim.getAttribute('default') : null
      };
    }
    return layers;
  });
}

async function featureValue(cov, layer, lat, lon, time) {
  const d = 0.004;
  const q = new URLSearchParams({
    service: 'WMS', version: '1.3.0', request: 'GetFeatureInfo', layers: layer, query_layers: layer,
    crs: 'EPSG:4326', bbox: [lat - d, lon - d, lat + d, lon + d].map(x => x.toFixed(5)).join(','),
    width: '9', height: '9', i: '4', j: '4', info_format: 'text/xml'
  });
  if (time) q.set('time', time);
  try {
    const t = await getText(local(cov.wms_base_url) + '?' + q);
    const m = /<value>\s*([^<\s]+)\s*<\/value>/.exec(t);
    const v = m ? parseFloat(m[1]) : NaN;
    return Number.isFinite(v) ? v : null;
  } catch (_) { return null; }
}
const valueLayer = cov => cov.wms_secondary_layer_name || cov.wms_main_layer_name;

/* ------------------------------------------------------------------ */
/* Selezione e risoluzione delle coverage                              */
/* ------------------------------------------------------------------ */
function defaultFor(key, vals, mode) {
  const pref = {
    scenario: ['rcp45'], climatological_model: ['model_ensemble'], year_period: ['all_year', 'summer'],
    time_window: ['tw2'], reference_period: ['climate_standard_normal_1991_2020']
  }[key] || [];
  for (const p of pref) if (vals.includes(p)) return p;
  if (key === 'decade') return vals[vals.length - 1];
  return vals[0];
}

function syncSelection() {
  const mode = S.mode, sel = S.sel[mode], combos = S.combos[mode];
  const vars = [...new Set(combos.map(c => c.climatological_variable))];
  if (!vars.includes(sel.variable)) sel.variable = vars.includes('tas') ? 'tas' : vars[0];
  const vc = combos.filter(c => c.climatological_variable === sel.variable);
  const kinds = vc.map(c => c.aggregation_period + '|' + c.measure);
  if (!kinds.includes(sel.kind)) {
    sel.kind = ['annual|absolute', '30yr|anomaly', 'annual|anomaly'].find(k => kinds.includes(k)) || kinds[0];
  }
  const combo = vc.find(c => c.aggregation_period + '|' + c.measure === sel.kind);
  for (const [k, vals] of Object.entries(combo.other_parameters || {})) {
    if (k === 'archive') continue;
    if (!vals.includes(sel[k])) sel[k] = defaultFor(k, vals, mode);
  }
  S.combo = combo;
  return { vars, vc, combo };
}

function paramsFor(mode, overrides = {}, comboOverride) {
  const sel = { ...S.sel[mode], ...overrides };
  const combo = comboOverride || S.combo;
  const [agg, meas] = sel.kind.split('|');
  const p = { climatological_variable: sel.variable, aggregation_period: agg, measure: meas, archive: mode };
  for (const k of Object.keys(combo.other_parameters || {})) if (k !== 'archive' && sel[k] != null) p[k] = sel[k];
  return p;
}

function resolveCoverage(params) {
  const key = 'cov:' + JSON.stringify(Object.entries(params).sort());
  return once(key, async () => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) q.append('possible_value', `${k}:${v}`);
    q.set('limit', '50');
    const j = await getJSON('/coverages/coverages?' + q);
    let items = (j.items || []).filter(i => i.identifier.startsWith(params.archive + '-'));
    if (!items.length) throw new Error('Nessun dataset per questa combinazione');
    if (items.length > 1) {
      const want = Object.values(params).map(v => v === '30yr' ? 'thirty_year' : v);
      const score = it => (it.possible_values || []).filter(pv => want.includes(pv.configuration_parameter_value === '30yr' ? 'thirty_year' : pv.configuration_parameter_value)).length;
      items.sort((a, b) => score(b) - score(a) || a.identifier.length - b.identifier.length);
    }
    return items[0];
  });
}
/* Risolve molte coverage "sorelle" (stessa selezione, cambiano solo alcuni parametri) con
   UNA sola ricerca invece di una per combinazione. L'API restituisce al massimo 20 risultati
   e la paginazione non funziona: se il gruppo è più grande si torna a resolveCoverage.
   I risultati della ricerca contengono già indirizzo WMS e nomi dei layer, quindi per
   GetFeatureInfo non serve leggere anche i dettagli della coverage. */
const v30 = v => v === '30yr' ? 'thirty_year' : v;
function resolveInGroup(params, varyKeys) {
  const base = { ...params };
  for (const k of varyKeys) delete base[k];
  const key = 'grp:' + JSON.stringify(Object.entries(base).sort());
  return once(key, async () => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(base)) q.append('possible_value', `${k}:${v}`);
    q.set('limit', '50');
    const j = await getJSON('/coverages/coverages?' + q);
    const items = (j.items || []).filter(i => i.identifier.startsWith(base.archive + '-'));
    const m = j.meta || {};
    return { items, complete: !(m.total_filtered_records > (j.items || []).length) };
  }).then(g => {
    if (!g.complete) return resolveCoverage(params);
    const want = Object.entries(params).filter(([k]) => k !== 'archive');
    const hits = g.items.filter(it => want.every(([k, v]) => (it.possible_values || [])
      .some(pv => pv.configuration_parameter_name === k && v30(pv.configuration_parameter_value) === v30(v))));
    return hits.length === 1 ? hits[0] : resolveCoverage(params);
  });
}
const coverageDetail = id => once('det:' + id, () => getJSON('/coverages/coverages/' + encodeURIComponent(id)));
// Alcuni risultati della ricerca (es. storico decennale) non hanno i nomi dei layer WMS:
// in quel caso servono i dettagli completi
const withLayers = it => it.wms_main_layer_name ? it : coverageDetail(it.identifier);

/* ------------------------------------------------------------------ */
/* Interfaccia: controlli                                              */
/* ------------------------------------------------------------------ */
function renderControls() {
  const box = $('#controls');
  box.innerHTML = '';
  if (S.mode === 'now') { renderNowControls(box); return; }
  if (S.mode === 'barometer') {
    box.append(h('div', { class: 'baro-intro' },
      h('h3', null, 'Barometro del clima'),
      h('p', null, "La temperatura media annuale di Veneto e Friuli Venezia Giulia: quella misurata negli ultimi decenni e quella proiettata fino al 2100 con tre scenari di emissioni."),
      h('div', { class: 'key' }, h('i', { style: { background: SCEN_COLOR.rcp26 } }), 'RCP2.6 · forte mitigazione'),
      h('div', { class: 'key' }, h('i', { style: { background: SCEN_COLOR.rcp45 } }), 'RCP4.5 · scenario intermedio'),
      h('div', { class: 'key' }, h('i', { style: { background: SCEN_COLOR.rcp85 } }), 'RCP8.5 · nessuna mitigazione'),
      h('div', { class: 'key' }, h('i', { style: { background: '#fff' } }), 'Osservazioni'),
      h('p', { style: { marginTop: '12px' } }, 'Le linee spesse sono medie mobili su 11 anni, le fasce indicano l\u2019incertezza tra i modelli. Il valore del singolo anno ha senso solo dentro una tendenza trentennale.')
    ));
    return;
  }
  const mode = S.mode, sel = S.sel[mode];
  const { vars, vc, combo } = syncSelection();

  // Variabile
  const varCtl = h('div', { class: 'ctl' }, h('div', { class: 'ctl-label' }, 'Indicatore'));
  const known = new Set(VAR_GROUPS.flatMap(g => g[1]));
  const groups = VAR_GROUPS.map(([name, list]) => [name, list.filter(v => vars.includes(v))]).filter(g => g[1].length);
  const extra = vars.filter(v => !known.has(v));
  if (extra.length) groups.push(['Altro', extra]);
  for (const [name, list] of groups) {
    varCtl.append(h('div', { class: 'var-group' }, h('h4', null, name),
      h('div', { class: 'var-grid' }, list.map(v => h('button', {
        class: 'var-btn' + (v === sel.variable ? ' active' : ''), title: varLabel(v),
        onclick: () => { sel.variable = v; onSelectionChange(); }
      }, h('b', null, VAR_SHORT[v] || varLabel(v)), h('small', null, v.toUpperCase()))))));
  }
  box.append(varCtl);

  // Tipo (aggregazione + misura)
  const kinds = vc.map(c => c.aggregation_period + '|' + c.measure);
  if (kinds.length > 1) {
    box.append(h('div', { class: 'ctl' }, h('div', { class: 'ctl-label' }, 'Tipo di dato'),
      h('div', { class: 'seg kinds' }, kinds.map(k => h('button', {
        class: k === sel.kind ? 'active' : '', onclick: () => { sel.kind = k; onSelectionChange(); }
      }, kindLabel(...k.split('|')))))));
  }

  // Altri parametri, in un ordine sensato
  const order = ['scenario', 'time_window', 'year_period', 'climatological_model', 'reference_period', 'decade'];
  const keys = Object.keys(combo.other_parameters || {}).filter(k => k !== 'archive')
    .sort((a, b) => (order.indexOf(a) + 99) % 99 - (order.indexOf(b) + 99) % 99);
  for (const k of keys) {
    const vals = combo.other_parameters[k];
    if (vals.length < 2 && k !== 'scenario') continue;
    const set = v => { sel[k] = v; onSelectionChange(); };
    let ctl;
    if (k === 'scenario') {
      ctl = h('div', { class: 'seg scen' }, vals.map(v => h('button', { class: v === sel[k] ? 'active' : '', onclick: () => set(v) },
        h('b', null, h('span', { class: 'dot', style: { background: SCEN_COLOR[v] } }), L_SCEN[v] || v),
        h('small', null, SCEN_DESC[v] || ''))));
    } else if (k === 'time_window') {
      ctl = h('div', { class: 'seg' }, vals.map(v => h('button', { class: v === sel[k] ? 'active' : '', onclick: () => set(v) }, L_TW[v] || v)));
    } else if (k === 'year_period') {
      const main = vals.filter(v => !L_PERIOD_LONG[v]), months = vals.filter(v => L_PERIOD_LONG[v]);
      ctl = h('div', null,
        h('div', { class: 'chips' }, main.map(v => h('button', { class: v === sel[k] ? 'active' : '', onclick: () => set(v) }, L_PERIOD[v] || v))),
        months.length ? h('div', { class: 'chips small', style: { marginTop: '6px' } }, months.map(v => h('button', { class: v === sel[k] ? 'active' : '', onclick: () => set(v) }, L_PERIOD[v]))) : null);
    } else {
      const s = h('select', { onchange: e => set(e.target.value) }, vals.map(v => h('option', { value: v, selected: v === sel[k] }, label(k, v))));
      ctl = h('div', { class: 'sel' }, s);
    }
    box.append(h('div', { class: 'ctl' }, h('div', { class: 'ctl-label' }, L_PARAM[k] || k), ctl));
  }
}

function renderLayerOpts() {
  const box = $('#layerOpts'); box.innerHTML = '';
  if (S.mode === 'barometer' || S.mode === 'now') return;
  const cov = S.coverage;
  box.append(h('div', { class: 'ctl-label' }, 'Mappa'));
  const op = h('input', { type: 'range', min: '0', max: '100', value: Math.round(S.opacity * 100) });
  op.addEventListener('input', () => { S.opacity = op.value / 100; if (wmsLayer) wmsLayer.setOpacity(S.opacity); });
  box.append(h('label', { class: 'range-row' }, 'Opacità', op));
  if (cov && cov.wms_secondary_layer_name) {
    box.append(toggleEl('Mostra dove i modelli concordano', S.showUncert, v => { S.showUncert = v; refreshLayer(); }));
  }
  box.append(toggleEl('Stazioni di misura', S.showStations, v => { S.showStations = v; toggleStations(); }));
}
function toggleEl(text, checked, onchange) {
  const i = h('input', { type: 'checkbox' }); i.checked = checked;
  i.addEventListener('change', () => onchange(i.checked));
  return h('label', { class: 'toggle' }, h('span', null, text), i, h('span', { class: 'sw' }));
}

function renderInfo(cov) {
  const box = $('#indicatorInfo');
  if (S.mode === 'barometer' || !cov) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const [agg, meas] = S.sel[S.mode].kind.split('|');
  const ind = S.indicators[`${S.sel[S.mode].variable}-${meas}-${AGG_KEY[agg]}`] || {};
  box.innerHTML = '';
  box.append(
    h('p', null, h('b', null, cov.display_name_italian || ind.display_name_italian || '')),
    h('p', null, cov.description_italian || ind.description_italian || ''),
    meas === 'anomaly' ? h('p', null, S.mode === 'forecast'
      ? 'Anomalia: differenza rispetto al periodo di riferimento 1976–2005.'
      : 'Anomalia: differenza rispetto alla normale climatica di riferimento.') : null,
    h('div', { class: 'row' }, h('span', null, 'Unità'), h('b', null, cov.unit_italian || ind.unit_italian || '—')),
    h('code', { title: 'Clic per copiare l\u2019identificativo', onclick: () => { navigator.clipboard?.writeText(cov.identifier); toast('Identificativo copiato'); } }, cov.identifier)
  );
}

function renderLegend(cov) {
  const box = $('#legend');
  const entries = (cov?.legend?.color_entries || []).map(e => ({ value: e.value, color: argbToHex(e.color) }));
  if (!entries.length) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const min = entries[0].value, max = entries[entries.length - 1].value;
  const stops = entries.map(e => `${e.color} ${((e.value - min) / (max - min || 1)) * 100}%`).join(',');
  const [, meas] = S.sel[S.mode].kind.split('|');
  const prec = cov.data_precision ?? 1;
  const showPrec = entries.some(e => !Number.isInteger(e.value)) ? Math.min(prec, 1) : 0;
  box.innerHTML = '';
  box.append(
    h('div', { class: 'lt' }, h('b', null, meas === 'anomaly' ? 'Anomalia' : 'Valore'), h('span', null, cov.unit_italian || '')),
    h('div', { class: 'bar', style: { background: `linear-gradient(90deg,${stops})` } }),
    h('div', { class: 'ticks' }, entries.map(e => h('span', null, (meas === 'anomaly' && e.value > 0 ? '+' : '') + fmt(e.value, showPrec))))
  );
}

function renderMapTitle() {
  const box = $('#mapTitle');
  if (S.mode === 'barometer') { box.innerHTML = ''; return; }
  if (S.mode === 'now') return;
  const sel = S.sel[S.mode], combo = S.combo, op = combo.other_parameters || {};
  const tags = [h('span', null, kindLabel(...sel.kind.split('|')))];
  if (op.year_period) tags.push(h('span', null, label('year_period', sel.year_period)));
  if (op.scenario) tags.push(h('span', { class: 'sc', style: { background: SCEN_COLOR[sel.scenario] } }, L_SCEN[sel.scenario]));
  if (op.time_window) tags.push(h('span', null, L_TW[sel.time_window]));
  if (op.climatological_model && sel.climatological_model !== 'model_ensemble') tags.push(h('span', null, label('climatological_model', sel.climatological_model)));
  if (op.decade) tags.push(h('span', null, label('decade', sel.decade)));
  if (op.reference_period) tags.push(h('span', null, 'rif. ' + label('reference_period', sel.reference_period)));
  box.innerHTML = '';
  box.append(h('div', { class: 't' }, varLabel(sel.variable)), h('div', { class: 's' }, tags));
}

/* ------------------------------------------------------------------ */
/* Flusso principale                                                   */
/* ------------------------------------------------------------------ */
function setMode(mode, initial = false) {
  const prev = S.mode;
  S.mode = mode;
  stopPlay();
  document.querySelectorAll('#modeTabs button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  moveInk();
  const main = $('#main');
  main.classList.toggle('full', mode === 'barometer');
  main.classList.toggle('now', mode === 'now');
  if (prev === 'now' && mode !== 'now') exitNow();   // ambiente.js
  renderControls();
  if (mode === 'now') {                               // scheda «Ambiente oggi» (ambiente.js)
    renderInfo(null); renderLayerOpts();
    enterNow();
    saveHash();
    return;
  }
  if (mode === 'barometer') {
    renderInfo(null); renderLayerOpts(); renderMapTitle();
    openPanel();
    runBarometer();
    saveHash();
    return;
  }
  if (!S.point) closePanel(true);
  setTimeout(() => map.invalidateSize(), 50);
  updateCoverage(initial);
}

const onSelectionChange = debounce(() => { renderControls(); updateCoverage(); }, 30);

async function updateCoverage() {
  const tok = ++S.tokens.cov;
  stopPlay();
  map.closePopup();
  renderMapTitle();
  saveHash();
  let cov, capsP;
  try {
    const item = await resolveCoverage(paramsFor(S.mode));
    // GetCapabilities parte subito (l'indirizzo WMS è già nel risultato della ricerca),
    // in parallelo con i dettagli della coverage
    capsP = capabilities(item).catch(() => null);
    cov = await coverageDetail(item.identifier);
  } catch (e) {
    if (tok !== S.tokens.cov) return;
    toast('Dataset non disponibile: ' + e.message, true);
    return;
  }
  if (tok !== S.tokens.cov) return;
  S.coverage = cov;
  renderInfo(cov); renderLegend(cov); renderLayerOpts();
  // Il grafico non aspetta più che la mappa abbia finito di disegnarsi
  if (S.point) runAnalysis();

  let times = [], def = null;
  const caps = await capsP;
  if (caps) {
    const lay = caps[cov.wms_main_layer_name] || caps[valueLayer(cov)] || Object.values(caps)[0];
    if (lay) { times = lay.times; def = lay.def; }
  }
  if (tok !== S.tokens.cov) return;
  S.times = times;
  setupTimebar(def);
  await swapLayer(makeWms(cov, S.times[S.timeIdx]));
}

function refreshLayer() { if (S.coverage) swapLayer(makeWms(S.coverage, S.times[S.timeIdx])); }

/* ---------- barra temporale ---------- */
function setupTimebar(def) {
  const bar = $('#timebar'), sl = $('#timeSlider');
  if (S.times.length < 2) { bar.classList.add('hidden'); S.timeIdx = 0; return; }
  bar.classList.remove('hidden');
  sl.max = S.times.length - 1;
  const years = S.times.map(yearOf);
  let idx = S.mode === 'historical' ? years.length - 1 : years.findIndex(y => y >= NOW_YEAR);
  if (S._wantYear) { const j = years.indexOf(S._wantYear); if (j >= 0) idx = j; S._wantYear = null; }
  if (idx < 0) idx = years.length - 1;
  S.timeIdx = idx; sl.value = idx;
  $('#timeLabel').textContent = years[idx];
  const ticks = $('#timeTicks'); ticks.innerHTML = '';
  const first = years[0], last = years[years.length - 1];
  const step = (last - first) > 60 ? 20 : (last - first) > 25 ? 10 : 5;
  for (let y = Math.ceil(first / step) * step; y <= last; y += step) {
    const i = years.indexOf(y); if (i < 0) continue;
    ticks.append(h('span', { style: { left: (i / (years.length - 1) * 100) + '%' } }, y));
  }
}
const onTimeInput = debounce(() => refreshLayer(), 140);
function setTimeIdx(i, apply = true) {
  S.timeIdx = Math.max(0, Math.min(S.times.length - 1, i));
  $('#timeSlider').value = S.timeIdx;
  $('#timeLabel').textContent = yearOf(S.times[S.timeIdx]);
  if (apply) onTimeInput();
  saveHash();
}
async function togglePlay() {
  if (S.playing) return stopPlay();
  if (S.times.length < 2) return;
  S.playing = true; $('#timebar').classList.add('playing');
  if (S.timeIdx >= S.times.length - 1) S.timeIdx = -1;
  // Il server ARPAV impiega 1,5–3 s a disegnare ogni pezzo di mappa: durante l'animazione
  // i prossimi anni si caricano in anticipo, invisibili, mentre si guarda quello corrente.
  const cov = S.coverage, AHEAD = 3, queue = new Map();
  const preload = i => {
    if (i >= S.times.length || queue.has(i)) return;
    const l = makeWms(cov, S.times[i]);
    l.setOpacity(0);
    const ready = new Promise(r => { l.once('load', r); setTimeout(r, 8000); });
    l.addTo(map);
    queue.set(i, { l, ready });
  };
  try {
    while (S.playing && S.coverage === cov) {
      const next = S.timeIdx + 1;
      if (next >= S.times.length) { stopPlay(); break; }
      for (let k = 0; k < AHEAD; k++) preload(next + k);
      const { l, ready } = queue.get(next);
      queue.delete(next);
      await Promise.all([ready, sleep(550)]);
      if (!S.playing || S.coverage !== cov) { map.removeLayer(l); break; }
      setTimeIdx(next, false);
      const prev = wmsLayer;
      wmsLayer = l;
      l.setOpacity(S.opacity);
      if (prev && prev !== l && map.hasLayer(prev)) map.removeLayer(prev);
      $('#mapLoading').classList.add('hidden');
    }
  } finally {
    for (const { l } of queue.values()) if (map.hasLayer(l)) map.removeLayer(l);
  }
}
function stopPlay() { S.playing = false; $('#timebar')?.classList.remove('playing'); }

/* ---------- stazioni ---------- */
async function toggleStations() {
  if (!S.showStations) { if (stationsLayer) map.removeLayer(stationsLayer); return; }
  if (!stationsLayer) {
    try {
      const j = await once('stations', () => getJSON('/observations/stations?limit=1000'));
      stationsLayer = L.geoJSON(j, {
        pane: 'stations',
        pointToLayer: (f, ll) => L.circleMarker(ll, {
          pane: 'stations', radius: 4, weight: 1.5, color: '#0b0e13',
          fillColor: f.properties.managed_by === 'arpa_fvg' ? '#7fd1c7' : '#d7e3ff', fillOpacity: .95
        }),
        onEachFeature: (f, l) => {
          const p = f.properties;
          l.bindTooltip(`<b>${p.name}</b><br><span style="color:#8c96a8">${p.managed_by === 'arpa_fvg' ? 'ARPA FVG' : 'ARPAV'} · ${p.altitude_m != null ? Math.round(p.altitude_m) + ' m' : ''}</span>`, { direction: 'top', offset: [0, -4] });
          l.on('click', e => { L.DomEvent.stopPropagation(e); setPoint({ lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], name: 'Stazione ' + p.name }, { popup: true }); });
        }
      });
    } catch (e) { toast('Stazioni non disponibili', true); return; }
  }
  if (S.showStations) stationsLayer.addTo(map);
}

/* ---------- punto selezionato ---------- */
function nearestName(lat, lon) {
  let best = null, bd = Infinity;
  const k = Math.cos(lat * Math.PI / 180);
  for (const m of S.municipalities) {
    const d = (m.lat - lat) ** 2 + ((m.lon - lon) * k) ** 2;
    if (d < bd) { bd = d; best = m; }
  }
  if (!best) return null;
  const km = Math.sqrt(bd) * 111;
  return km < 2.5 ? best.name : `vicino a ${best.name}`;
}

function setPoint(pt, { popup = false, fly = false } = {}) {
  if (S.mode === 'barometer' || S.mode === 'now') return;
  S.point = { lat: pt.lat, lon: pt.lon, name: pt.name || nearestName(pt.lat, pt.lon) };
  const icon = L.divIcon({ className: '', html: '<div class="pin"><b></b><i></i></div>', iconSize: [22, 22], iconAnchor: [11, 11] });
  if (!pointMarker) pointMarker = L.marker([pt.lat, pt.lon], { icon, zIndexOffset: 1000, interactive: false }).addTo(map);
  else pointMarker.setLatLng([pt.lat, pt.lon]);
  if (fly) map.flyTo([pt.lat, pt.lon], Math.max(map.getZoom(), 10), { duration: .8 });
  $('#main').classList.add('has-point');
  openPanel();
  saveHash();
  if (popup) showValuePopup();
  runAnalysis();
}

async function showValuePopup() {
  const cov = S.coverage, pt = S.point;
  if (!cov || !pt) return;
  const time = S.times[S.timeIdx];
  const v = await featureValue(cov, valueLayer(cov), pt.lat, pt.lon, time);
  if (pt !== S.point) return;
  const [, meas] = S.sel[S.mode].kind.split('|');
  const prec = cov.data_precision ?? 1;
  const when = S.times.length > 1 ? yearOf(time) : (S.sel[S.mode].time_window ? L_TW[S.sel[S.mode].time_window] : '');
  const html = v == null
    ? `<b>${pt.name || 'Punto'}</b><div class="pop-sub">Nessun dato qui (fuori dall’area coperta)</div>`
    : `<b>${pt.name || 'Punto'}</b><div class="pop-val">${meas === 'anomaly' ? fmtDelta(v, prec) : fmt(v, prec)} <small>${cov.unit_italian || ''}</small></div><div class="pop-sub">${when}</div>`;
  L.popup({ offset: [0, -8], closeButton: false, autoPan: false }).setLatLng([pt.lat, pt.lon]).setContent(html).openOn(map);
}

function clearPoint() {
  S.point = null;
  if (pointMarker) { map.removeLayer(pointMarker); pointMarker = null; }
  map.closePopup();
  $('#main').classList.remove('has-point');
  closePanel();
  saveHash();
}

/* ------------------------------------------------------------------ */
/* Pannello analisi                                                    */
/* ------------------------------------------------------------------ */
function openPanel() {
  const p = $('#panel'); const was = p.classList.contains('collapsed');
  p.classList.remove('collapsed', 'mini');
  if (was) setTimeout(() => { map.invalidateSize(); chart?.resize(); }, 380);
}
function closePanel(silent) {
  $('#panel').classList.add('collapsed');
  setTimeout(() => map.invalidateSize(), 380);
}
function panelState(msg, loading = false) {
  const st = $('#panelState');
  if (!msg) { st.classList.add('hidden'); return; }
  st.classList.remove('hidden');
  st.innerHTML = '';
  if (loading) st.append(h('span', { class: 'spinner' }));
  st.append(h('div', null, msg));
}
function updatePanelTitle(eyebrow) {
  if (eyebrow != null) $('#panelEyebrow').textContent = eyebrow;
  const pt = S.point;
  const t = $('#panelTitle'); t.innerHTML = '';
  if (S.mode === 'barometer') { t.append('Veneto e Friuli Venezia Giulia'); return; }
  if (!pt) { t.textContent = '—'; return; }
  t.append(pt.name || 'Punto selezionato', h('small', null, `${pt.lat.toFixed(3)}°N ${pt.lon.toFixed(3)}°E`));
}
function setActions(nodes) { const a = $('#panelActions'); a.innerHTML = ''; a.append(...nodes); }
function setCards(nodes) { const c = $('#cards'); c.innerHTML = ''; c.append(...nodes.filter(Boolean)); }
function card(k, v, unit, d, hl) {
  return h('div', { class: 'card' + (hl ? ' hl' : '') }, h('div', { class: 'k' }, k),
    h('div', { class: 'v' }, v, unit ? h('small', null, unit) : null), d ? h('div', { class: 'd', html: d }) : null);
}

async function runAnalysis() {
  if (!S.point || S.mode === 'barometer') return;
  const tok = ++S.tokens.ana;
  const [agg] = S.sel[S.mode].kind.split('|');
  const what = varLabel(S.sel[S.mode].variable);
  updatePanelTitle(`${S.mode === 'forecast' ? 'Proiezioni' : 'Storico'} · ${what}`);
  panelState('Carico i dati per questo punto…', true);
  try {
    if (S.mode === 'forecast' && agg === 'annual') await analyzeForecastSeries(tok);
    else if (S.mode === 'forecast') await analyzeForecastWindows(tok);
    else if (agg === 'annual') await analyzeHistoricalSeries(tok);
    else await analyzeHistoricalPeriods(tok);
    if (tok === S.tokens.ana) panelState(null);
  } catch (e) {
    if (tok !== S.tokens.ana) return;
    console.error(e);
    destroyChart(); setCards([]); setActions([]); $('#chartLegend').innerHTML = ''; $('#stripes').classList.add('hidden');
    panelState(e.status === 404 || e.status === 422 || /no data|nessun/i.test(e.message)
      ? 'Nessun dato in questo punto: probabilmente è fuori dall\u2019area coperta dal dataset.'
      : 'Non sono riuscito a caricare i dati (' + e.message + ').');
  }
}

/* ---------- serie di proiezione: 3 scenari a confronto ---------- */
function parseSeries(series) {
  return (series || []).map(s => {
    const info = s.info || {};
    let type = info.dataset_type || (/upper_uncertainty/.test(s.name) ? 'forecast_upper_uncertainty' : /lower_uncertainty/.test(s.name) ? 'forecast_lower_uncertainty' : 'main');
    const proc = info.processing_method || (s.name.match(/(no_processing|moving_average_\d+_years|loess_smoothing|decade_aggregation|mann_kendall_trend)$/) || [])[1] || 'no_processing';
    return {
      name: s.name, type, proc, model: info.climatological_model, info,
      pts: s.values.map(v => ({ x: yearOf(v.datetime), y: v.value })).filter(p => Number.isFinite(p.y))
    };
  });
}
const pick = (arr, type, proc, model) => arr.find(s => s.type === type && s.proc === proc && (!model || !s.model || s.model === model));
const avgRange = (pts, a, b) => mean(pts.filter(p => p.x >= a && p.x <= b).map(p => p.y));

async function analyzeForecastSeries(tok) {
  const sel = S.sel.forecast, pt = S.point;
  const scens = S.combo.other_parameters.scenario || [sel.scenario];
  const coords = `POINT(${pt.lon.toFixed(4)} ${pt.lat.toFixed(4)})`;
  const [, meas] = sel.kind.split('|');
  const prec = S.coverage?.data_precision ?? 1;
  const unit = S.coverage?.unit_italian || '';

  // Con le fasce di incertezza l'API ARPAV impiega circa 3 volte tanto (~12 s contro ~4 s):
  // si disegnano subito le serie senza incertezza e le fasce arrivano dopo.
  const tsQuery = (sc, unc) => {
    const q = new URLSearchParams({ coords });
    if (unc) q.append('include_coverage_uncertainty', 'true');
    q.append('coverage_data_smoothing', 'NO_SMOOTHING');
    q.append('coverage_data_smoothing', 'MOVING_AVERAGE_11_YEARS');
    if (S.chartOpts.models && sc === sel.scenario) q.set('include_coverage_related_data', 'true');
    return q;
  };
  const fetchScen = async (sc, unc) => {
    const cov = await resolveCoverage(paramsFor('forecast', { scenario: sc }));
    const q = tsQuery(sc, unc);
    const j = await once('ts:' + cov.identifier + q, () => getJSON(`/coverages/forecast-time-series/${encodeURIComponent(cov.identifier)}?${q}`));
    return { sc, series: parseSeries(j.series) };
  };
  const obsP = (async () => {
    if (meas !== 'absolute' || !S.chartOpts.obs) return null;
    const hcombo = S.combos.historical.find(c => c.climatological_variable === sel.variable && c.aggregation_period === 'annual' && c.measure === 'absolute');
    if (!hcombo || !(hcombo.other_parameters.year_period || []).includes(sel.year_period)) return null;
    try {
      const cov = await resolveCoverage({ climatological_variable: sel.variable, aggregation_period: 'annual', measure: 'absolute', archive: 'historical', year_period: sel.year_period });
      const q = new URLSearchParams({ coords });
      const j = await once('hts:' + cov.identifier + q, () => getJSON(`/coverages/historical-time-series/${encodeURIComponent(cov.identifier)}?${q}`));
      const s = parseSeries(j.series).find(s => s.proc === 'no_processing');
      return s && s.pts.length ? s : null;
    } catch (_) { return null; }
  })();

  // Le due richieste partono insieme; se la versione completa è già in memoria si usa quella
  const fullP = Promise.all(scens.map(sc => fetchScen(sc, true)));
  let full = null;
  fullP.then(r => { full = r; }, () => {});
  const quickP = Promise.all(scens.map(sc => fetchScen(sc, false)));
  let results;
  try { results = await quickP; }
  catch (e) {
    if (e.status === 404 || e.status === 422) throw e;  // nessun dato nel punto: inutile aspettare
    results = await fullP;  // altrimenti si aspetta la versione completa
  }
  const obs = await obsP;
  if (tok !== S.tokens.ana) return;
  if (full) { drawForecastSeries(full, obs, false); return; }
  drawForecastSeries(results, obs, true);
  fullP.then(r => { if (tok === S.tokens.ana && S.mode === 'forecast') drawForecastSeries(r, obs, false); })
    .catch(() => { if (tok === S.tokens.ana) $('#chartLegend .lg-pending')?.remove(); });

  function drawForecastSeries(results, obs, pendingUnc) {
  const model = sel.climatological_model;

  const datasets = [], legend = [];
  const rows = [];
  for (const { sc, series } of results) {
    const c = SCEN_COLOR[sc];
    const raw = pick(series, 'main', 'no_processing', model);
    const ma = pick(series, 'main', 'moving_average_11_years', model);
    const up = pick(series, 'forecast_upper_uncertainty', 'moving_average_11_years');
    const lo = pick(series, 'forecast_lower_uncertainty', 'moving_average_11_years');
    const idx = [];
    if (up && lo) {
      idx.push(datasets.length, datasets.length + 1);
      datasets.push({ label: `${L_SCEN[sc]} – limite superiore`, data: up.pts, borderWidth: 0, pointRadius: 0, backgroundColor: hexA(c, .13), fill: '+1', tooltip: false, order: 5 });
      datasets.push({ label: `${L_SCEN[sc]} – limite inferiore`, data: lo.pts, borderWidth: 0, pointRadius: 0, fill: false, tooltip: false, order: 5 });
    }
    if (raw && S.chartOpts.raw) {
      idx.push(datasets.length);
      datasets.push({ label: `${L_SCEN[sc]} – annuale`, data: raw.pts, borderColor: hexA(c, .38), borderWidth: 1, pointRadius: 0, tension: 0, tooltip: !ma, order: 3 });
    }
    if (ma) {
      idx.push(datasets.length);
      datasets.push({ label: `${L_SCEN[sc]} (media 11 anni)`, data: ma.pts, borderColor: c, borderWidth: sc === sel.scenario ? 3 : 2.2, pointRadius: 0, tension: .25, tooltip: true, order: 1 });
    }
    legend.push({ label: `${L_SCEN[sc]} · ${SCEN_DESC[sc]}`, color: c, idx, kind: 'line' });

    if (S.chartOpts.models && sc === sel.scenario) {
      const others = series.filter(s => s.type === 'main' && s.proc === 'moving_average_11_years' && s.model && s.model !== model);
      const mIdx = [];
      others.forEach((s, i) => {
        mIdx.push(datasets.length);
        datasets.push({ label: label('climatological_model', s.model), data: s.pts, borderColor: hexA(c, .55), borderDash: [4, 3], borderWidth: 1.2, pointRadius: 0, tension: .25, tooltip: true, order: 2 });
      });
      if (mIdx.length) legend.push({ label: `Singoli modelli (${L_SCEN[sc]})`, color: c, idx: mIdx, kind: 'dash' });
    }
    const base = raw ? avgRange(raw.pts, 1976, 2005) : NaN;
    rows.push({ sc, base, a: raw ? avgRange(raw.pts, 2021, 2050) : NaN, b: raw ? avgRange(raw.pts, 2071, 2100) : NaN });
  }
  if (obs) {
    legend.push({ label: 'Osservazioni ARPAV', color: '#ffffff', idx: [datasets.length], kind: 'dot' });
    datasets.push({ label: 'Osservazioni', data: obs.pts, borderColor: '#fff', backgroundColor: '#fff', borderWidth: 1.5, pointRadius: 2.2, pointHoverRadius: 4, tension: 0, tooltip: true, order: 0 });
  }
  if (!datasets.length) throw Object.assign(new Error('nessun dato'), { status: 404 });

  drawLineChart(datasets, legend, { unit, prec, periods: true, anomaly: meas === 'anomaly' });
  if (pendingUnc) $('#chartLegend').append(h('span', { class: 'lg lg-pending' }, h('span', { class: 'spinner' }), 'Carico le fasce di incertezza…'));

  // Riepilogo
  const isAnom = meas === 'anomaly';
  const pct = unit.trim() === 'mm';
  const base = mean(rows.map(r => r.base));
  const sel_ = rows.find(r => r.sc === sel.scenario) || rows[0];
  const deltaB = isAnom ? sel_.b : sel_.b - sel_.base;
  const table = h('table', { class: 'ctable' },
    h('tr', null, h('th', null, 'Scenario'), h('th', null, '2021–50'), h('th', null, '2071–2100')),
    rows.map(r => {
      const da = isAnom ? r.a : r.a - r.base, db = isAnom ? r.b : r.b - r.base;
      const cell = (v, d) => h('td', null, h('span', { class: d > 0 ? 'up' : d < 0 ? 'down' : '' }, fmtDelta(d, prec)),
        h('span', { class: 'dl' }, isAnom ? '' : (pct && r.base ? fmtDelta(d / r.base * 100, 0) + ' %' : fmt(v, prec))));
      return h('tr', null, h('td', null, h('i', { style: { background: SCEN_COLOR[r.sc] } }), L_SCEN[r.sc]), cell(r.a, da), cell(r.b, db));
    }));
  setCards([
    card(`Fine secolo · ${L_SCEN[sel_.sc]}`, fmtDelta(deltaB, prec), unit,
      isAnom ? 'Anomalia media 2071–2100 rispetto a 1976–2005' : `Variazione media 2071–2100 rispetto a 1976–2005 (${fmt(sel_.base, prec)} ${unit})`, true),
    isAnom ? null : card('Riferimento 1976–2005', fmt(base, prec), unit, 'Media dei modelli nel periodo storico simulato'),
    h('div', { class: 'card' }, h('div', { class: 'k' }, isAnom ? 'Anomalia media per periodo' : 'Variazione per periodo'), table),
    obs ? card('Ultimo dato osservato', fmt(obs.pts[obs.pts.length - 1].y, prec), unit, `Anno ${obs.pts[obs.pts.length - 1].x} · stazioni ARPAV interpolate`) : null
  ]);
  $('#stripes').classList.add('hidden');
  setActions([
    toggleEl('Valori annuali', S.chartOpts.raw, v => { S.chartOpts.raw = v; runAnalysis(); }),
    toggleEl('Singoli modelli', S.chartOpts.models, v => { S.chartOpts.models = v; runAnalysis(); }),
    meas === 'absolute' ? toggleEl('Osservazioni', S.chartOpts.obs, v => { S.chartOpts.obs = v; runAnalysis(); }) : null
  ].filter(Boolean));
  }
}

/* ---------- anomalie trentennali: scenari × orizzonti ---------- */
async function analyzeForecastWindows(tok) {
  const sel = S.sel.forecast, pt = S.point, op = S.combo.other_parameters;
  const scens = op.scenario || [sel.scenario];
  const tws = op.time_window || [sel.time_window];
  const prec = S.coverage?.data_precision ?? 1;
  const unit = S.coverage?.unit_italian || '';
  // L'intervallo tra i modelli si ricava dai 5 modelli regionali singoli
  const others = sel.climatological_model === 'model_ensemble'
    ? (op.climatological_model || []).filter(m => m !== 'model_ensemble') : [];
  const valueAt = async over => {
    try {
      const cov = await withLayers(await resolveInGroup(paramsFor('forecast', over), ['time_window', 'climatological_model']));
      return await featureValue(cov, valueLayer(cov), pt.lat, pt.lon);
    } catch (_) { return null; }
  };
  const jobs = [];
  for (const sc of scens) for (const tw of tws) jobs.push((async () => {
    const [v, ...mv] = await Promise.all([
      valueAt({ scenario: sc, time_window: tw }),
      ...others.map(m => valueAt({ scenario: sc, time_window: tw, climatological_model: m }))
    ]);
    const ok = mv.filter(Number.isFinite);
    const lo = ok.length >= 2 ? Math.min(...ok) : null, hi = ok.length >= 2 ? Math.max(...ok) : null;
    return { sc, tw, v, lo, hi };
  })());
  const res = await Promise.all(jobs);
  if (tok !== S.tokens.ana) return;
  if (res.every(r => r.v == null)) throw Object.assign(new Error('nessun dato'), { status: 404 });

  const datasets = scens.map(sc => ({
    label: L_SCEN[sc], scen: sc,
    data: tws.map(tw => res.find(r => r.sc === sc && r.tw === tw)?.v ?? null),
    errors: tws.map(tw => { const r = res.find(r => r.sc === sc && r.tw === tw); return r && r.lo != null && r.hi != null ? [r.lo, r.hi] : null; }),
    backgroundColor: hexA(SCEN_COLOR[sc], sc === sel.scenario ? .9 : .6), borderColor: SCEN_COLOR[sc], borderWidth: sc === sel.scenario ? 2 : 0,
    borderRadius: 6, maxBarThickness: 64
  }));
  drawBarChart(tws.map(tw => L_TW[tw]), datasets, { unit, prec, anomaly: true, errorBars: true });
  $('#chartLegend').innerHTML = '';
  $('#chartLegend').append(...scens.map(sc => h('span', { class: 'lg' }, h('i', { class: 'dot', style: { background: SCEN_COLOR[sc] } }), `${L_SCEN[sc]} · ${SCEN_DESC[sc]}`)),
    res.some(r => r.lo != null) ? h('span', { class: 'lg' }, h('i', { style: { background: '#cfd6e2' } }), 'Min–max dei 5 modelli') : '');
  $('#stripes').classList.add('hidden');

  const cur = res.find(r => r.sc === sel.scenario && r.tw === sel.time_window) || res[0];
  const worst = res.filter(r => r.v != null).sort((a, b) => Math.abs(b.v) - Math.abs(a.v))[0];
  setCards([
    card(`${L_SCEN[cur.sc]} · ${L_TW[cur.tw]}`, fmtDelta(cur.v, prec), unit,
      (cur.lo != null && cur.hi != null ? `I 5 modelli vanno da ${fmtDelta(cur.lo, prec)} a ${fmtDelta(cur.hi, prec)} ${unit}<br>` : '') + 'Anomalia rispetto al 1976–2005, ' + label('year_period', sel.year_period).toLowerCase(), true),
    h('div', { class: 'card' }, h('div', { class: 'k' }, 'Tutti gli scenari'),
      h('table', { class: 'ctable' },
        h('tr', null, h('th', null, 'Scenario'), tws.map(tw => h('th', null, L_TW[tw]))),
        scens.map(sc => h('tr', null, h('td', null, h('i', { style: { background: SCEN_COLOR[sc] } }), L_SCEN[sc]),
          tws.map(tw => { const r = res.find(r => r.sc === sc && r.tw === tw); return h('td', null, h('span', { class: r?.v > 0 ? 'up' : r?.v < 0 ? 'down' : '' }, fmtDelta(r?.v, prec))); }))))),
    worst ? card('Caso più estremo', fmtDelta(worst.v, prec), unit, `${L_SCEN[worst.sc]} nel ${L_TW[worst.tw]}`) : null
  ]);
  setActions([]);
}

/* ---------- serie storica ---------- */
async function analyzeHistoricalSeries(tok) {
  const sel = S.sel.historical, pt = S.point;
  const coords = `POINT(${pt.lon.toFixed(4)} ${pt.lat.toFixed(4)})`;
  const [, meas] = sel.kind.split('|');
  const cov = S.coverage;
  const prec = cov?.data_precision ?? 1;
  const unit = cov?.unit_italian || '';
  const q = new URLSearchParams({ coords, include_moving_average_series: 'true', include_decade_aggregation_series: 'true', include_loess_series: 'true', mann_kendall_datetime: '../..' });
  const j = await once('hts:' + cov.identifier + q, () => getJSON(`/coverages/historical-time-series/${encodeURIComponent(cov.identifier)}?${q}`));
  if (tok !== S.tokens.ana) return;
  const ser = parseSeries(j.series);
  const raw = ser.find(s => s.proc === 'no_processing');
  if (!raw || !raw.pts.length) throw Object.assign(new Error('nessun dato'), { status: 404 });
  const loess = ser.find(s => s.proc === 'loess_smoothing');
  const ma = ser.find(s => /^moving_average/.test(s.proc));
  const dec = ser.find(s => s.proc === 'decade_aggregation');
  const mk = ser.find(s => s.proc === 'mann_kendall_trend');
  const legendEntries = (cov.legend?.color_entries || []).map(e => ({ value: e.value, color: argbToHex(e.color) }));

  const datasets = [], legend = [];
  const isAnom = meas === 'anomaly';
  if (isAnom) {
    legend.push({ label: 'Anomalia annuale', color: '#ff7a59', idx: [0], kind: 'dot' });
    datasets.push({ type: 'bar', label: 'Anomalia annuale', data: raw.pts, backgroundColor: raw.pts.map(p => p.y >= 0 ? 'rgba(255,107,74,.75)' : 'rgba(78,161,255,.75)'), borderRadius: 2, barPercentage: .9, categoryPercentage: 1, tooltip: true, order: 4 });
  } else {
    legend.push({ label: 'Valore annuale', color: '#ff9a5a', idx: [0], kind: 'dot' });
    datasets.push({ label: 'Valore annuale', data: raw.pts, borderColor: 'rgba(255,255,255,.28)', backgroundColor: raw.pts.map(p => colorFor(legendEntries, p.y)), pointBorderColor: 'rgba(0,0,0,.4)', pointRadius: 3.5, pointHoverRadius: 5, borderWidth: 1, tension: 0, tooltip: true, order: 2 });
  }
  if (loess) { legend.push({ label: 'Tendenza (LOESS)', color: '#ffffff', idx: [datasets.length], kind: 'line' });
    datasets.push({ label: 'Tendenza LOESS', data: loess.pts, borderColor: 'rgba(255,255,255,.92)', borderWidth: 3, pointRadius: 0, tension: .35, tooltip: true, order: 1 }); }
  if (ma) { const n = (ma.proc.match(/\d+/) || ['5'])[0]; legend.push({ label: `Media mobile ${n} anni`, color: '#7fd1c7', idx: [datasets.length], kind: 'line' });
    datasets.push({ label: `Media mobile ${n} anni`, data: ma.pts, borderColor: '#7fd1c7', borderWidth: 1.8, pointRadius: 0, tension: .3, tooltip: true, order: 1 }); }
  if (mk) { legend.push({ label: 'Trend di Mann-Kendall', color: '#ff5d5d', idx: [datasets.length], kind: 'dash' });
    datasets.push({ label: 'Trend Mann-Kendall', data: mk.pts, borderColor: '#ff5d5d', borderDash: [6, 4], borderWidth: 1.8, pointRadius: 0, tooltip: false, order: 1 }); }
  if (dec) { legend.push({ label: 'Media per decennio', color: '#b59cff', idx: [datasets.length], kind: 'line' });
    datasets.push({ label: 'Media decennio', data: dec.pts, borderColor: 'rgba(181,156,255,.85)', borderWidth: 2, stepped: true, pointRadius: 0, tooltip: true, order: 1, hidden: true }); }

  drawLineChart(datasets, legend, { unit, prec, anomaly: isAnom, periods: false });
  renderStripes(raw.pts);

  const info = mk?.info?.processing_method_info;
  const vals = raw.pts.map(p => p.y);
  const max = raw.pts.reduce((a, b) => b.y > a.y ? b : a), min = raw.pts.reduce((a, b) => b.y < a.y ? b : a);
  const last = raw.pts[raw.pts.length - 1];
  const cards = [];
  if (info) {
    const perDec = info.slope * 10;
    cards.push(card('Tendenza', fmtDelta(perDec, prec + (Math.abs(perDec) < 1 ? 1 : 0)), unit + ' / decennio',
      `Stima di Sen ${info.start_year}–${info.end_year}<br>` +
      (info.is_statistically_significant
        ? `<span class="badge ok">● Statisticamente significativa</span> <span style="color:#5c6577">p = ${info.p < 0.001 ? info.p.toExponential(1) : info.p.toFixed(3)}</span>`
        : `<span class="badge no">○ Non significativa</span> <span style="color:#5c6577">p = ${info.p.toFixed(2)}</span>`), true));
  }
  cards.push(card(`Ultimo anno · ${last.x}`, isAnom ? fmtDelta(last.y, prec) : fmt(last.y, prec), unit));
  cards.push(card('Media del periodo', isAnom ? fmtDelta(mean(vals), prec) : fmt(mean(vals), prec), unit, `${raw.pts[0].x}–${last.x}`));
  cards.push(card('Record', isAnom ? fmtDelta(max.y, prec) : fmt(max.y, prec), unit, `massimo nel ${max.x} · minimo ${isAnom ? fmtDelta(min.y, prec) : fmt(min.y, prec)} nel ${min.x}`));
  setCards(cards);
  setActions([]);
}

function renderStripes(pts) {
  const box = $('#stripes'); box.innerHTML = '';
  if (pts.length < 8) { box.classList.add('hidden'); return; }
  const m = mean(pts.map(p => p.y));
  const dev = Math.max(...pts.map(p => Math.abs(p.y - m))) || 1;
  const cold = '#2166ac', mid = '#f7f7f7', warm = '#b2182b';
  const reversed = ['fd', 'snwdays', 'pr', 'hdds'].includes(S.sel[S.mode].variable);
  for (const p of pts) {
    let t = (p.y - m) / dev; if (reversed) t = -t;
    const c = t < 0 ? lerpColor(mid, cold, Math.min(1, -t)) : lerpColor(mid, warm, Math.min(1, t));
    box.append(h('i', { style: { background: c }, title: `${p.x}: ${fmt(p.y, 1)}` }));
  }
  box.classList.remove('hidden');
}

/* ---------- storico decennale / trentennale ---------- */
async function analyzeHistoricalPeriods(tok) {
  const sel = S.sel.historical, pt = S.point, op = S.combo.other_parameters;
  const iterKey = op.decade ? 'decade' : op.reference_period ? 'reference_period' : null;
  const vals = iterKey ? op[iterKey] : [null];
  const prec = S.coverage?.data_precision ?? 1;
  const unit = S.coverage?.unit_italian || '';
  const [, meas] = sel.kind.split('|');
  const res = await Promise.all(vals.map(async val => {
    try {
      const params = paramsFor('historical', iterKey ? { [iterKey]: val } : {});
      const cov = await withLayers(iterKey ? await resolveInGroup(params, [iterKey]) : await resolveCoverage(params));
      return { val, v: await featureValue(cov, valueLayer(cov), pt.lat, pt.lon), cov };
    } catch (_) { return { val, v: null }; }
  }));
  if (tok !== S.tokens.ana) return;
  const ok = res.filter(r => r.v != null);
  if (!ok.length) throw Object.assign(new Error('nessun dato'), { status: 404 });
  const legendEntries = (S.coverage?.legend?.color_entries || []).map(e => ({ value: e.value, color: argbToHex(e.color) }));
  const labels = ok.map(r => iterKey ? label(iterKey, r.val) : 'Valore');
  drawBarChart(labels, [{
    label: varLabel(sel.variable), data: ok.map(r => r.v),
    backgroundColor: ok.map(r => colorFor(legendEntries, r.v)), borderColor: ok.map(r => r.val === sel[iterKey] ? '#fff' : 'transparent'),
    borderWidth: 2, borderRadius: 6, maxBarThickness: 70
  }], { unit, prec, anomaly: meas === 'anomaly' });
  $('#chartLegend').innerHTML = '';
  $('#stripes').classList.add('hidden');
  const cur = ok.find(r => r.val === sel[iterKey]) || ok[ok.length - 1];
  const first = ok[0], last = ok[ok.length - 1];
  const fv = v => meas === 'anomaly' ? fmtDelta(v, prec) : fmt(v, prec);
  setCards([
    card(iterKey ? label(iterKey, cur.val) : 'Valore', fv(cur.v), unit, meas === 'anomaly' ? 'Anomalia rispetto alla normale climatica' : 'Valore medio del periodo', true),
    ok.length > 1 ? card('Variazione', fmtDelta(last.v - first.v, prec), unit, `da ${labels[0]} a ${labels[labels.length - 1]}`) : null
  ]);
  setActions([]);
}

/* ---------- barometro ---------- */
async function runBarometer() {
  const tok = ++S.tokens.ana;
  updatePanelTitle('Barometro del clima · temperatura media annuale');
  panelState('Carico il barometro…', true);
  try {
    const q = new URLSearchParams({ include_uncertainty: 'true' });
    q.append('data_smoothing', 'NO_SMOOTHING'); q.append('data_smoothing', 'MOVING_AVERAGE_11_YEARS');
    const j = await once('baro', () => getJSON('/coverages/time-series/climate-barometer?' + q));
    if (tok !== S.tokens.ana || S.mode !== 'barometer') return;
    const ser = (j.series || []).map(s => ({
      name: s.name, pts: s.values.map(v => ({ x: yearOf(v.datetime), y: v.value })).filter(p => Number.isFinite(p.y))
    }));
    const get = re => ser.find(s => re.test(s.name));
    const datasets = [], legend = [], rows = [];
    for (const sc of ['rcp26', 'rcp45', 'rcp85']) {
      const c = SCEN_COLOR[sc];
      const ma = get(new RegExp(`${sc}-main-moving_average`)), raw = get(new RegExp(`${sc}-main-no_processing`));
      const up = get(new RegExp(`${sc}-forecast_upper_uncertainty-moving_average`)), lo = get(new RegExp(`${sc}-forecast_lower_uncertainty-moving_average`));
      const idx = [];
      if (up && lo) { idx.push(datasets.length, datasets.length + 1);
        datasets.push({ label: `${L_SCEN[sc]} sup`, data: up.pts, borderWidth: 0, pointRadius: 0, backgroundColor: hexA(c, .14), fill: '+1', tooltip: false, order: 5 });
        datasets.push({ label: `${L_SCEN[sc]} inf`, data: lo.pts, borderWidth: 0, pointRadius: 0, fill: false, tooltip: false, order: 5 }); }
      if (raw && S.chartOpts.raw) { idx.push(datasets.length); datasets.push({ label: `${L_SCEN[sc]} annuale`, data: raw.pts, borderColor: hexA(c, .35), borderWidth: 1, pointRadius: 0, tooltip: false, order: 3 }); }
      if (ma) { idx.push(datasets.length); datasets.push({ label: L_SCEN[sc], data: ma.pts, borderColor: c, borderWidth: 2.8, pointRadius: 0, tension: .25, tooltip: true, order: 1 }); }
      legend.push({ label: `${L_SCEN[sc]} · ${SCEN_DESC[sc]}`, color: c, idx, kind: 'line' });
      if (raw) rows.push({ sc, base: avgRange(raw.pts, 1976, 2005), a: avgRange(raw.pts, 2021, 2050), b: avgRange(raw.pts, 2071, 2100) });
    }
    const obs = get(/historical.*no_processing/), obsMa = get(/historical.*moving_average/);
    if (obs) { const idx = [datasets.length];
      datasets.push({ label: 'Osservazioni', data: obs.pts, borderColor: '#fff', backgroundColor: '#fff', borderWidth: 1.6, pointRadius: 2.4, tension: 0, tooltip: true, order: 0 });
      if (obsMa) { idx.push(datasets.length); datasets.push({ label: 'Osservazioni (media 11 anni)', data: obsMa.pts, borderColor: 'rgba(255,255,255,.75)', borderDash: [5, 4], borderWidth: 1.8, pointRadius: 0, tooltip: true, order: 0 }); }
      legend.push({ label: 'Osservazioni', color: '#fff', idx, kind: 'dot' }); }
    drawLineChart(datasets, legend, { unit: '°C', prec: 1, periods: true });
    $('#stripes').classList.add('hidden');
    const base = mean(rows.map(r => r.base));
    const lastObs = obs ? obs.pts[obs.pts.length - 1] : null;
    const obsRecent = obs ? mean(obs.pts.slice(-10).map(p => p.y)) : NaN;
    setCards([
      card('Fine secolo con RCP8.5', fmtDelta(rows.find(r => r.sc === 'rcp85')?.b - base, 1), '°C', 'Media 2071–2100 rispetto a 1976–2005, senza politiche di mitigazione', true),
      card('Riferimento 1976–2005', fmt(base, 1), '°C', 'Temperatura media annuale simulata'),
      obs ? card('Ultimi 10 anni osservati', fmt(obsRecent, 1), '°C', `${obs.pts[obs.pts.length - 10]?.x ?? ''}–${lastObs.x} · ${fmtDelta(obsRecent - base, 1)} °C sul riferimento`) : null,
      h('div', { class: 'card' }, h('div', { class: 'k' }, 'Variazione per scenario'),
        h('table', { class: 'ctable' },
          h('tr', null, h('th', null, 'Scenario'), h('th', null, '2021–50'), h('th', null, '2071–2100')),
          rows.map(r => h('tr', null, h('td', null, h('i', { style: { background: SCEN_COLOR[r.sc] } }), L_SCEN[r.sc]),
            h('td', null, h('span', { class: 'up' }, fmtDelta(r.a - r.base, 1))), h('td', null, h('span', { class: 'up' }, fmtDelta(r.b - r.base, 1)))))))
    ]);
    setActions([toggleEl('Valori annuali', S.chartOpts.raw, v => { S.chartOpts.raw = v; runBarometer(); })]);
    panelState(null);
  } catch (e) {
    if (tok !== S.tokens.ana) return;
    panelState('Non sono riuscito a caricare il barometro (' + e.message + ').');
  }
}

/* ------------------------------------------------------------------ */
/* Grafici                                                             */
/* ------------------------------------------------------------------ */
Chart.defaults.color = '#8c96a8';
Chart.defaults.font.family = "'Inter', system-ui, sans-serif";
Chart.defaults.font.size = 11.5;
Chart.defaults.borderColor = 'rgba(255,255,255,.06)';

const periodsPlugin = {
  id: 'periods',
  beforeDatasetsDraw(c, _a, opts) {
    if (!opts || !opts.enabled) return;
    const { ctx, chartArea: a, scales: { x } } = c;
    ctx.save();
    for (const [lo, hi, txt] of [[1976, 2005, 'riferimento'], [2021, 2050, '2021–2050'], [2071, 2100, '2071–2100']]) {
      const x0 = Math.max(a.left, x.getPixelForValue(lo)), x1 = Math.min(a.right, x.getPixelForValue(hi));
      if (x1 <= x0) continue;
      ctx.fillStyle = 'rgba(255,255,255,.028)'; ctx.fillRect(x0, a.top, x1 - x0, a.bottom - a.top);
      ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.font = "600 10px Inter, sans-serif"; ctx.textAlign = 'center';
      ctx.fillText(txt.toUpperCase(), (x0 + x1) / 2, a.top + 12);
    }
    const xn = x.getPixelForValue(NOW_YEAR);
    if (xn > a.left && xn < a.right) {
      ctx.strokeStyle = 'rgba(255,179,71,.5)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(xn, a.top + 18); ctx.lineTo(xn, a.bottom); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = 'rgba(255,179,71,.8)'; ctx.textAlign = 'left'; ctx.fillText('oggi', xn + 4, a.bottom - 6);
    }
    ctx.restore();
  }
};
const zeroPlugin = {
  id: 'zeroLine',
  beforeDatasetsDraw(c, _a, opts) {
    if (!opts || !opts.enabled) return;
    const { ctx, chartArea: a, scales: { y } } = c;
    const y0 = y.getPixelForValue(0);
    if (y0 < a.top || y0 > a.bottom) return;
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.moveTo(a.left, y0); ctx.lineTo(a.right, y0); ctx.stroke(); ctx.restore();
  }
};
const errorBarsPlugin = {
  id: 'errorBars',
  afterDatasetsDraw(c, _a, opts) {
    if (!opts || !opts.enabled) return;
    const { ctx } = c;
    ctx.save(); ctx.strokeStyle = 'rgba(230,236,245,.85)'; ctx.lineWidth = 1.5;
    c.data.datasets.forEach((ds, di) => {
      const meta = c.getDatasetMeta(di); if (meta.hidden || !ds.errors) return;
      meta.data.forEach((bar, i) => {
        const e = ds.errors[i]; if (!e) return;
        const yl = c.scales.y.getPixelForValue(e[0]), yh = c.scales.y.getPixelForValue(e[1]);
        const w = Math.min(10, bar.width / 4);
        ctx.beginPath(); ctx.moveTo(bar.x, yl); ctx.lineTo(bar.x, yh);
        ctx.moveTo(bar.x - w, yl); ctx.lineTo(bar.x + w, yl); ctx.moveTo(bar.x - w, yh); ctx.lineTo(bar.x + w, yh); ctx.stroke();
      });
    });
    ctx.restore();
  }
};
const bgPlugin = {
  id: 'bg',
  beforeDraw(c, _a, opts) { if (!opts || !opts.color) return; const { ctx } = c; ctx.save(); ctx.fillStyle = opts.color; ctx.fillRect(0, 0, c.width, c.height); ctx.restore(); }
};
Chart.register(periodsPlugin, zeroPlugin, errorBarsPlugin, bgPlugin);

function destroyChart() { if (chart) { chart.destroy(); chart = null; } }

function tooltipBase(unit, prec, anomaly) {
  return {
    backgroundColor: 'rgba(21,26,35,.96)', borderColor: 'rgba(255,255,255,.12)', borderWidth: 1,
    titleColor: '#e8ecf3', bodyColor: '#c8d0dc', padding: 10, cornerRadius: 8, boxPadding: 4, usePointStyle: true,
    titleFont: { weight: '700', size: 12.5 },
    callbacks: {
      label: ctx => {
        const v = ctx.parsed.y;
        const ds = ctx.dataset;
        let s = ` ${ds.label}: ${anomaly ? fmtDelta(v, prec) : fmt(v, prec)} ${unit}`;
        if (ds.errors && ds.errors[ctx.dataIndex]) { const e = ds.errors[ctx.dataIndex]; s += `  (${fmtDelta(e[0], prec)} … ${fmtDelta(e[1], prec)})`; }
        return s;
      },
      labelColor: ctx => {
        const ds = ctx.dataset; let c = ds.borderColor;
        if (Array.isArray(ds.backgroundColor)) c = ds.backgroundColor[ctx.dataIndex];
        else if (!c || c === 'transparent' || Array.isArray(c)) c = ds.backgroundColor;
        return { borderColor: c, backgroundColor: c };
      }
    }
  };
}

function drawLineChart(datasets, legend, { unit = '', prec = 1, periods = false, anomaly = false } = {}) {
  destroyChart();
  const allX = datasets.flatMap(d => d.data.map(p => p.x));
  const xmin = Math.min(...allX), xmax = Math.max(...allX);
  const hasBar = datasets.some(d => d.type === 'bar');
  chart = new Chart($('#chart'), {
    type: 'line',
    data: { datasets: datasets.map(d => ({ pointHitRadius: 6, spanGaps: true, ...d, tension: d.tension ?? 0 })) },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 450 },
      parsing: true, normalized: true,
      interaction: { mode: 'x', intersect: false },
      layout: { padding: { top: 4, right: 6 } },
      scales: {
        x: {
          type: 'linear', min: xmin - (hasBar ? .6 : 0), max: xmax + (hasBar ? .6 : 0), offset: false,
          grid: { color: 'rgba(255,255,255,.04)' },
          ticks: { stepSize: (xmax - xmin) > 60 ? 10 : 5, callback: v => Number.isInteger(v) ? v : '', maxRotation: 0, autoSkipPadding: 12 }
        },
        y: {
          grid: { color: 'rgba(255,255,255,.06)' }, grace: '6%',
          title: { display: !!unit, text: unit, color: '#5c6577', font: { weight: '600' } },
          ticks: { callback: v => (anomaly && v > 0 ? '+' : '') + v.toLocaleString('it-IT', { maximumFractionDigits: 2 }) }
        }
      },
      plugins: {
        legend: { display: false },
        periods: { enabled: periods },
        zeroLine: { enabled: anomaly },
        errorBars: { enabled: false },
        tooltip: {
          ...tooltipBase(unit, prec, anomaly),
          filter: it => it.dataset.tooltip !== false,
          itemSort: (a, b) => b.parsed.y - a.parsed.y,
          callbacks: { ...tooltipBase(unit, prec, anomaly).callbacks, title: items => items.length ? String(Math.round(items[0].parsed.x)) : '' }
        }
      }
    }
  });
  renderChartLegend(legend);
}

function drawBarChart(labels, datasets, { unit = '', prec = 1, anomaly = false, errorBars = false } = {}) {
  destroyChart();
  const allV = datasets.flatMap(d => [...d.data, ...(d.errors || []).flat()]).filter(Number.isFinite);
  const lo = Math.min(0, ...allV), hi = Math.max(0, ...allV);
  const pad = (hi - lo) * .08 || 1;
  chart = new Chart($('#chart'), {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 450 },
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#c8d0dc', font: { size: 12.5, weight: '600' } } },
        y: {
          beginAtZero: true, suggestedMin: lo < 0 ? lo - pad : 0, suggestedMax: hi > 0 ? hi + pad : 0,
          grid: { color: 'rgba(255,255,255,.06)' },
          title: { display: !!unit, text: unit, color: '#5c6577', font: { weight: '600' } },
          ticks: { callback: v => (anomaly && v > 0 ? '+' : '') + v.toLocaleString('it-IT', { maximumFractionDigits: 2 }) }
        }
      },
      plugins: {
        legend: { display: false },
        periods: { enabled: false },
        zeroLine: { enabled: true },
        errorBars: { enabled: errorBars },
        tooltip: tooltipBase(unit, prec, anomaly)
      }
    }
  });
}

function renderChartLegend(items) {
  const box = $('#chartLegend'); box.innerHTML = '';
  for (const it of items) {
    const sw = h('i', { class: it.kind === 'dot' ? 'dot' : it.kind === 'dash' ? 'dash' : '', style: it.kind === 'dash' ? { borderColor: it.color } : { background: it.color } });
    const el = h('span', { class: 'lg', title: 'Mostra / nascondi' }, sw, it.label);
    const hidden = it.idx.length && it.idx.every(i => chart.getDatasetMeta(i).hidden || chart.data.datasets[i].hidden);
    if (hidden) el.classList.add('off');
    el.addEventListener('click', () => {
      const off = !el.classList.contains('off');
      it.idx.forEach(i => { chart.getDatasetMeta(i).hidden = off; chart.data.datasets[i].hidden = off; });
      el.classList.toggle('off', off);
      chart.update();
    });
    box.append(el);
  }
}

/* ---------- esportazione ---------- */
function exportCSV() {
  if (!chart) return toast('Nessun grafico da esportare');
  const dsets = chart.data.datasets;
  let rows;
  if (chart.config.type === 'bar') {
    rows = [['Categoria', ...dsets.map(d => d.label)]];
    chart.data.labels.forEach((l, i) => rows.push([l, ...dsets.map(d => d.data[i] ?? '')]));
  } else {
    const xs = [...new Set(dsets.flatMap(d => d.data.map(p => p.x)))].sort((a, b) => a - b);
    const timeX = !!chart.$timeX;   // grafici con data e ora (scheda «Ambiente oggi»)
    rows = [[timeX ? 'Data e ora' : 'Anno', ...dsets.map(d => d.label)]];
    const maps = dsets.map(d => new Map(d.data.map(p => [p.x, p.y])));
    for (const x of xs) rows.push([timeX ? new Date(x).toLocaleString('it-IT') : x, ...maps.map(m => m.has(x) ? m.get(x) : '')]);
  }
  const csv = rows.map(r => r.map(v => typeof v === 'number' ? String(+v.toFixed(4)).replace('.', ',') : `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  download(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), fileBase() + '.csv');
}
function exportPNG() {
  if (!chart) return toast('Nessun grafico da esportare');
  chart.options.plugins.bg = { color: '#10141b' }; chart.update('none');
  const url = chart.toBase64Image('image/png', 1);
  chart.options.plugins.bg = {}; chart.update('none');
  const a = h('a', { href: url, download: fileBase() + '.png' }); document.body.append(a); a.click(); a.remove();
}
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function fileBase() {
  if (S.mode === 'barometer') return 'barometro-clima';
  if (S.mode === 'now') return (NOW.fileTag || 'ambiente').replace(/[^\p{L}\p{N}]+/gu, '-');
  const sel = S.sel[S.mode];
  const place = (S.point?.name || 'punto').replace(/^vicino a /, '').replace(/[^\p{L}\p{N}]+/gu, '-');
  return ['clima', S.mode === 'forecast' ? 'proiezioni' : 'storico', sel.variable, sel.kind.replace('|', '-'), sel.year_period, place].filter(Boolean).join('_');
}

/* ------------------------------------------------------------------ */
/* Ricerca comuni                                                      */
/* ------------------------------------------------------------------ */
function bindSearch() {
  const inp = $('#search'), dd = $('#searchResults');
  let items = [], active = 0;
  const render = () => {
    dd.innerHTML = '';
    const q = norm(inp.value.trim());
    if (!q) { dd.classList.remove('open'); return; }
    if (!S.municipalities.length) { dd.append(h('div', { class: 'empty' }, 'Carico l\u2019elenco dei comuni…')); dd.classList.add('open'); return; }
    items = S.municipalities.filter(m => m.key.includes(q))
      .sort((a, b) => (b.key.startsWith(q) - a.key.startsWith(q)) || (b.region === 'Veneto') - (a.region === 'Veneto') || a.name.length - b.name.length)
      .slice(0, 8);
    if (!items.length) dd.append(h('div', { class: 'empty' }, 'Nessun comune trovato'));
    items.forEach((m, i) => {
      const k = m.key.indexOf(q);
      const nameEl = h('span', null, m.name.slice(0, k), h('mark', null, m.name.slice(k, k + q.length)), m.name.slice(k + q.length));
      dd.append(h('div', { class: 'opt' + (i === active ? ' active' : ''), onmousedown: e => { e.preventDefault(); choose(m); } }, nameEl, h('small', null, `${m.prov} · ${m.region}`)));
    });
    dd.classList.add('open');
  };
  const choose = m => {
    inp.value = m.name; dd.classList.remove('open'); inp.blur();
    if (S.mode === 'barometer') setMode('forecast');
    setPoint({ lat: m.lat, lon: m.lon, name: m.name }, { fly: true, popup: true });
  };
  inp.addEventListener('input', () => { active = 0; render(); });
  inp.addEventListener('focus', render);
  inp.addEventListener('blur', () => setTimeout(() => dd.classList.remove('open'), 120));
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter' && items[active]) choose(items[active]);
    else if (e.key === 'Escape') { inp.value = ''; render(); inp.blur(); }
  });
}

/* ------------------------------------------------------------------ */
/* Collegamenti UI, URL                                                */
/* ------------------------------------------------------------------ */
function moveInk() {
  const b = $('#modeTabs button.active'), ink = $('#tabInk');
  if (!b) return;
  ink.style.left = b.offsetLeft + 'px'; ink.style.width = b.offsetWidth + 'px';
}
function bindUI() {
  document.querySelectorAll('#modeTabs button').forEach(b => b.addEventListener('click', () => { if (b.dataset.mode !== S.mode) setMode(b.dataset.mode); }));
  window.addEventListener('resize', moveInk);
  document.fonts?.ready.then(moveInk);
  $('#timeSlider').addEventListener('input', e => { stopPlay(); setTimeIdx(+e.target.value); });
  $('#playBtn').addEventListener('click', togglePlay);
  $('#csvBtn').addEventListener('click', exportCSV);
  $('#pngBtn').addEventListener('click', exportPNG);
  $('#closeBtn').addEventListener('click', () => S.mode === 'now' ? closePanel() : clearPoint());
  $('#collapseBtn').addEventListener('click', () => {
    $('#panel').classList.toggle('mini');
    setTimeout(() => { map.invalidateSize(); chart?.resize(); }, 380);
  });
  bindSearch();
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, select, textarea')) return;
    if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
    else if (e.key === ' ' && S.times.length > 1 && S.mode !== 'barometer' && S.mode !== 'now') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight' && S.times.length > 1 && S.mode !== 'now') { stopPlay(); setTimeIdx(S.timeIdx + 1); }
    else if (e.key === 'ArrowLeft' && S.times.length > 1 && S.mode !== 'now') { stopPlay(); setTimeIdx(S.timeIdx - 1); }
    else if (e.key === 'Escape' && S.point) clearPoint();
    else if (e.key === 'Escape' && S.mode === 'now') closePanel();
  });
  window.addEventListener('resize', debounce(() => map.invalidateSize(), 150));
}

const saveHash = debounce(() => {
  const p = new URLSearchParams();
  p.set('m', S.mode);
  if (S.mode === 'now') nowSaveHash(p);
  else if (S.mode !== 'barometer') {
    const sel = S.sel[S.mode];
    for (const [k, v] of Object.entries(sel)) if (v != null) p.set(k, v);
    if (S.times.length > 1) p.set('y', yearOf(S.times[S.timeIdx]));
    if (S.point) { p.set('lat', S.point.lat.toFixed(4)); p.set('lon', S.point.lon.toFixed(4)); if (S.point.name) p.set('n', S.point.name); }
  }
  history.replaceState(null, '', '#' + p.toString());
}, 250);

function restoreFromHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const m = p.get('m');
  if (['forecast', 'historical', 'barometer', 'now'].includes(m)) S.mode = m;
  if (S.mode === 'now') nowRestore(p);
  else if (S.mode !== 'barometer') {
    const sel = S.sel[S.mode];
    for (const k of ['variable', 'kind', 'scenario', 'time_window', 'year_period', 'climatological_model', 'reference_period', 'decade']) if (p.get(k)) sel[k] = p.get(k);
    if (p.get('y')) S._wantYear = +p.get('y');
    const lat = parseFloat(p.get('lat')), lon = parseFloat(p.get('lon'));
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      S.point = { lat, lon, name: p.get('n') };
      setTimeout(() => {
        const icon = L.divIcon({ className: '', html: '<div class="pin"><b></b><i></i></div>', iconSize: [22, 22], iconAnchor: [11, 11] });
        pointMarker = L.marker([lat, lon], { icon, zIndexOffset: 1000, interactive: false }).addTo(map);
        setTimeout(() => map.setView([lat, lon], 8), 450);
        $('#main').classList.add('has-point');
        openPanel();
      }, 0);
    }
  }
}

boot();
