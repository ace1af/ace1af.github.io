/* Visualizzatore clima ARPAV — scheda «Ambiente oggi»
   Dati aperti ARPAV (licenza CC BY 4.0) letti tramite il proxy Supabase (percorso /ext/...):
   - qualità dell'aria in tempo reale (PM10 e ozono) + medie annue PM10 / PM2.5 dal 2002
   - livelli dei fiumi (rete idrografica, ultime 48 ore, dati non validati)
   - pollini (bollettino aerobiologico settimanale)
   - bollettino meteo per 18 zone del Veneto e bollettino neve e valanghe delle Dolomiti

   Questo file viene caricato PRIMA di app.js e definisce solo funzioni: usa le variabili e gli
   aiuti di app.js (S, map, h, $, chart, card, setCards...) solo quando vengono chiamate. */
'use strict';

const HOST_ARPAV = 'www.arpa.veneto.it';
const HOST_ARIA = 'www2.arpa.veneto.it';
const FEED = {
  ariaStaz: [HOST_ARIA, '/aria-json/exported/aria/stats.json'],
  ariaDati: [HOST_ARIA, '/aria-json/exported/aria/data.json'],
  ariaCoord: [HOST_ARIA, '/aria-json/exported/aria/coords.json'],
  fiumi: [HOST_ARPAV, '/api/risorse/data-meteo/xml/Ultime48ore.xml'],
  polliniStaz: [HOST_ARPAV, '/risorse/data-meteo/pollini/pollini.json'],
  polliniDati: f => [HOST_ARPAV, '/risorse/data-meteo/pollini/' + encodeURIComponent(f)],
  meteo: [HOST_ARPAV, '/risorse/data-bollettini/meteo/bollettini/it/xml/bollettino_utenti.xml'],
  meteoZone: [HOST_ARPAV, '/risorse/data-bollettini/meteo/bollettini/it/xml/bollettino_widget.xml'],
  neve: [HOST_ARPAV, '/risorse/data-bollettini/nevevalanghe/bollettini/it/xml/dolomiti_nevevalanghe.xml'],
  pm10: [HOST_ARPAV, '/dati-ambientali/open-data/file-e-allegati/qualita-aria/polveri-pm10_trend.csv/@@download/file'],
  pm25: [HOST_ARPAV, '/dati-ambientali/open-data/file-e-allegati/qualita-aria/trend_polveri_pm2.5.csv/@@download/file']
};
const METEO_ICON = 'https://www.arpa.veneto.it/risorse/data-bollettini/meteo/icone/meteo/';

const NOW = {
  layers: new Set(['meteo', 'aria']),
  airPoll: 'pm10',
  groups: {},      // nome livello -> L.layerGroup
  sel: null,       // elemento aperto nel pannello
  fileTag: 'ambiente'
};

/* Posizione indicativa delle 18 zone del bollettino (le zone non hanno confini nei dati). */
const METEO_ZONES = {
  1: [46.56, 12.40], 2: [46.38, 11.86], 3: [46.13, 12.28], 4: [45.93, 11.80], 5: [45.88, 12.22],
  6: [45.67, 12.30], 7: [45.73, 12.80], 8: [45.80, 11.33], 9: [45.60, 11.55], 10: [45.37, 11.88],
  11: [45.45, 12.30], 12: [44.95, 12.27], 13: [45.07, 11.74], 14: [45.44, 11.02], 15: [45.62, 10.72],
  16: [45.55, 12.88], 17: [45.24, 12.39], 18: [45.08, 12.45]
};

/* ---------------------------------------------------------------- */
/* Lettura dei feed                                                  */
/* ---------------------------------------------------------------- */
async function extFetch([host, path]) {
  const r = await fetch(REMOTE_PROXY + '/ext/' + host + path);
  if (!r.ok) {
    let msg = 'HTTP ' + r.status;
    try { const j = await r.json(); if (j.detail) msg = j.detail; } catch (_) {}
    throw new Error(msg);
  }
  return r;
}
async function extText(feed) {
  const buf = await (await extFetch(feed)).arrayBuffer();
  const head = new TextDecoder('ascii').decode(buf.slice(0, 200));
  let enc = (/encoding="([^"]+)"/i.exec(head) || [])[1] || 'utf-8';
  if (/^iso-8859-1$/i.test(enc)) enc = 'windows-1252';
  return new TextDecoder(enc).decode(buf).replace(/^\ufeff/, '');
}
async function extXML(feed) {
  const doc = new DOMParser().parseFromString(await extText(feed), 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('risposta non leggibile');
  return doc;
}
async function extJSON(feed) { return JSON.parse(await extText(feed)); }

/* Alcuni bollettini contengono caratteri di controllo C1 al posto di trattini e apostrofi (Windows-1252). */
const C1 = { '\u0091': '‘', '\u0092': '’', '\u0093': '“', '\u0094': '”', '\u0096': '–', '\u0097': '—', '\u0085': '…' };
const fixC1 = s => s.replace(/[\u0080-\u009f]/g, c => C1[c] || '');

/* Testo leggibile da un frammento HTML (bollettini con <b>, <br> ed entità): mai inserito come HTML. */
function plainText(s) {
  if (!s) return '';
  const withBreaks = String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n');
  return fixC1(new DOMParser().parseFromString(withBreaks, 'text/html').body.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
const txt = (el, sel) => fixC1(el && el.querySelector(sel)?.textContent || '').trim();
const prettyName = s => String(s || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
const num = v => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
const normName = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/^(bl|pd|ro|tv|ve|vr|vi)[\s_-]+/, '').replace(/[^a-z0-9]+/g, ' ').trim();

/* "202612180010" (ora solare, UTC+1) -> millisecondi */
function idroTime(s) {
  return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10) - 1, +s.slice(10, 12));
}
/* "2026-12-18 01:25:32" (ora locale italiana) -> millisecondi, approssimato a UTC+1 */
function localTime(s) {
  const m = /(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/.exec(s);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 1, +m[5]) : NaN;
}
const fmtDay = ms => new Date(ms).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtDateTime = ms => new Date(ms).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/* ---------------------------------------------------------------- */
/* Caricamento (una volta per sessione, il proxy rinfresca i dati)   */
/* ---------------------------------------------------------------- */
function loadAria() {
  return once('now:aria', async () => {
    const [st, dati, coords] = await Promise.all([extJSON(FEED.ariaStaz), extJSON(FEED.ariaDati), extJSON(FEED.ariaCoord)]);
    const pos = new Map((coords.coordinate || []).map(c => [c.codseqst, [num(c.lat), num(c.lon)]]));
    const mis = new Map();
    for (const s of dati.stazioni || []) {
      const o = {};
      for (const m of s.misurazioni || []) for (const [k, arr] of Object.entries(m)) {
        o[k] = (arr || []).map(v => ({ x: localTime(v.data), y: num(v.mis) })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
      }
      mis.set(s.codseqst, o);
    }
    return (st.stazioni || []).map(s => ({
      id: s.codseqst, name: s.nome, place: s.localita, comune: s.comune, prov: s.provincia, zone: s.tipozona,
      ll: pos.get(s.codseqst), data: mis.get(s.codseqst) || {}
    })).filter(s => s.ll && Number.isFinite(s.ll[0]));
  });
}

function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim()));
}
function loadPMHistory() {
  return once('now:pmstorico', async () => {
    const [t10, t25] = await Promise.all([extText(FEED.pm10), extText(FEED.pm25).catch(() => '')]);
    const byCode = new Map();
    const r10 = parseCSV(t10), head10 = r10[0] || [];
    for (const r of r10.slice(1)) {
      const st = { code: r[2].trim(), name: r[3].trim(), comune: r[1].trim(), prov: r[0].trim(), zone: r[4].trim(), pm10: [], exc: [], pm25: [] };
      head10.forEach((hd, i) => {
        const m = /^(\d{4})-PM10 (N\. superamenti|media)/.exec(hd); if (!m) return;
        const v = num(r[i]); if (!Number.isFinite(v)) return;
        (m[2].startsWith('N.') ? st.exc : st.pm10).push({ x: +m[1], y: v });
      });
      byCode.set(st.code, st);
    }
    if (t25) {
      const r25 = parseCSV(t25), head25 = r25[0] || [];
      for (const r of r25.slice(1)) {
        const code = r[3].trim();
        let st = byCode.get(code);
        if (!st) { st = { code, name: r[2].trim(), comune: r[1].trim(), prov: r[0].trim(), zone: r[4].trim(), pm10: [], exc: [], pm25: [] }; byCode.set(code, st); }
        head25.forEach((hd, i) => {
          const m = /^(\d{4})\s*-\s*PM2\.?5/.exec(hd); if (!m) return;
          const v = num(r[i]); if (Number.isFinite(v)) st.pm25.push({ x: +m[1], y: v });
        });
      }
    }
    return [...byCode.values()].sort((a, b) => (a.prov + a.name).localeCompare(b.prov + b.name, 'it'));
  });
}
/* Stazioni che nelle due fonti hanno nomi diversi. */
const PM_ALIASES = { 'rovigo centro': 'largo martiri', 'verona c so milano': 'borgo milano', 'pieve di alpago': 'pieve d alpago',
  'belluno citta': 'parco citta di bologna', 'badia polesine villafora': 'badia polesine' };
function matchHistory(list, st) {
  const n0 = normName(st.name), n = PM_ALIASES[n0] || n0, p = normName(st.place);
  return list.find(x => normName(x.name) === n) || list.find(x => normName(x.name) === p)
    || list.find(x => n.length > 4 && (normName(x.name).includes(n) || n.includes(normName(x.name))));
}

function loadFiumi() {
  return once('now:fiumi', async () => {
    const doc = await extXML(FEED.fiumi);
    const out = [];
    for (const s of doc.querySelectorAll('STAZIONE')) {
      const sensors = {};
      for (const se of s.querySelectorAll('SENSORE')) {
        const type = txt(se, 'TYPE');
        if (type !== 'LIVIDRO' && type !== 'PORTATA') continue;
        if (sensors[type]) continue;
        const pts = [...se.querySelectorAll('DATI')].map(d => ({ x: idroTime(d.getAttribute('ISTANTE') || ''), y: num(txt(d, 'VM')) }))
          .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
        sensors[type] = { unit: txt(se, 'UNITNM'), pts, g: [1, 2, 3].map(i => num(txt(se, 'GUARDIA' + i))).filter(Number.isFinite) };
      }
      if (!sensors.LIVIDRO || !sensors.LIVIDRO.pts.length) continue;
      out.push({
        id: txt(s, 'IDSTAZ'), name: txt(s, 'NOME'), comune: txt(s, 'COMUNE'), prov: txt(s, 'PROVINCIA'),
        quota: num(txt(s, 'QUOTA')), ll: [num(txt(s, 'Y')), num(txt(s, 'X'))], lev: sensors.LIVIDRO, flow: sensors.PORTATA || null
      });
    }
    return { period: txt(doc, 'PERIODO'), stations: out.filter(s => Number.isFinite(s.ll[0])) };
  });
}

function loadPollini() {
  return once('now:pollini', async () => {
    const st = await extJSON(FEED.polliniStaz);
    const list = (st.data || []).filter(s => s.file_dati);
    const det = await Promise.all(list.map(s => extJSON(FEED.polliniDati(s.file_dati)).then(j => (j.data || [])[0]).catch(() => null)));
    return list.map((s, i) => {
      const d = det[i] || {};
      const species = (d.grafici || []).map(g => ({
        name: g.nome_specie, judge: g.giudizio || '', fc: g.previsione || '',
        lim: [num(g.limiteassente), num(g.limitebasso), num(g.limitemedio)],
        pts: (g.misure || []).map(m => ({ x: Date.parse(m.dataora + 'Z') - 3600e3, y: num(m.valore) })).filter(p => Number.isFinite(p.y))
      }));
      return {
        id: s.codice_stazione, name: s.nome_stazione, place: s.sede, prov: s.provincia,
        ll: [num(s.latitudine), num(s.longitudine)], period: d.periodo || '', note: plainText(d.commento || ''), species
      };
    }).filter(s => Number.isFinite(s.ll[0]));
  });
}

function loadMeteo() {
  return once('now:meteo', async () => {
    const [doc, zdoc] = await Promise.all([extXML(FEED.meteo), extXML(FEED.meteoZone)]);
    const mv = doc.querySelector('bollettino[bollettinoid="MV"]') || doc.querySelector('bollettino');
    const days = mv ? [...mv.querySelectorAll('giorno')].map(g => ({ date: g.getAttribute('data'), text: plainText(txt(g, 'text')) })) : [];
    const zones = [...zdoc.querySelectorAll('meteogram')].map(z => ({
      id: +z.getAttribute('zoneid'), name: z.getAttribute('name'),
      slots: [...z.querySelectorAll('day')].map(d => {
        const temps = [...d.querySelectorAll('temp')].map(t => ({ m: t.getAttribute('meters'), min: t.getAttribute('min'), max: t.getAttribute('max') }));
        const sky = d.querySelector('sky'), rain = d.querySelector('rain');
        return {
          date: d.getAttribute('date'), time: d.getAttribute('time'), temps,
          sky: sky ? plainText(sky.textContent) : '', img: sky?.getAttribute('img') || '',
          rainPerc: num((rain?.getAttribute('perc') || '').replace('%', '')), rain: rain ? plainText(rain.textContent) : ''
        };
      })
    }));
    return {
      issued: doc.querySelector('data_emissione')?.getAttribute('date') || '',
      updated: doc.querySelector('data_aggiornamento')?.getAttribute('date') || '',
      evolution: plainText(mv ? txt(mv, 'evoluzionegenerale') : ''),
      warning: plainText(mv ? txt(mv, 'avviso') : ''),
      days, zones
    };
  });
}

function loadNeve() {
  return once('now:neve', async () => {
    const doc = await extXML(FEED.neve);
    const b = doc.querySelector('bollettino');
    return {
      issued: doc.querySelector('data_emissione')?.getAttribute('date') || '',
      situation: plainText(txt(b, 'situazione')), forecast: plainText(txt(b, 'previsione')), advice: plainText(txt(b, 'indicazioni')),
      days: [...doc.querySelectorAll('scadenza')].map(s => ({
        date: s.getAttribute('data'),
        areas: [...s.querySelectorAll('area')].map(a => {
          const danger = txt(a, 'pericolo');
          const grade = +((/grado\s*(\d)/i.exec(danger) || [])[1] || 0);
          return {
            name: a.getAttribute('nome'), danger, grade,
            snow: txt(a, 'neve_fresca'), where: txt(a, 'luoghi_pericolosi'), quote: txt(a, 'quote'),
            type: txt(a, 'tipodivalanga'), scope: txt(a, 'ambitidelpericolo'),
            limit: a.querySelector('LIMITENEVE')?.getAttribute('quota') || ''
          };
        })
      }))
    };
  });
}

/* ---------------------------------------------------------------- */
/* Colori e classi                                                   */
/* ---------------------------------------------------------------- */
const PM10_BANDS = [[20, '#50f0e6', 'Buona'], [40, '#50ccaa', 'Discreta'], [50, '#f0e641', 'Moderata'], [100, '#ff5050', 'Scadente'], [Infinity, '#960032', 'Pessima']];
const O3_BANDS = [[80, '#50ccaa', 'Buona'], [120, '#f0e641', 'Discreta'], [180, '#ff9a3c', 'Sopra il valore obiettivo'], [240, '#ff5050', 'Soglia di informazione'], [Infinity, '#960032', 'Soglia di allarme']];
const RIVER_COLORS = ['#4ea1ff', '#f0e641', '#ff9a3c', '#ff5050'];
const RIVER_LABELS = ['Sotto la prima soglia', '1ª soglia di guardia', '2ª soglia di guardia', '3ª soglia di guardia'];
const POLLEN_LEVELS = [['assente', '#7c8798'], ['bass', '#f0e641'], ['medi', '#ff9a3c'], ['elevat', '#ff5050']];
const AVA_COLORS = ['#7c8798', '#ccff66', '#ffff00', '#ff9900', '#ff0000', '#9a0000'];
const AVA_NAMES = ['', 'debole', 'moderato', 'marcato', 'forte', 'molto forte'];

const band = (bands, v) => bands.find(b => v < b[0]) || bands[bands.length - 1];
const last = pts => pts && pts.length ? pts[pts.length - 1] : null;
function riverLevel(st) {
  const v = last(st.lev.pts)?.y;
  if (!st.lev.g.length || !Number.isFinite(v)) return -1;
  let k = 0; st.lev.g.forEach((g, i) => { if (v >= g) k = i + 1; });
  return k;
}
function pollenClass(text) {
  const t = (text || '').toLowerCase();
  for (let i = POLLEN_LEVELS.length - 1; i >= 0; i--) if (t.includes(POLLEN_LEVELS[i][0])) return i;
  return -1;
}
function pollenStationClass(st) { return Math.max(-1, ...st.species.map(s => Math.max(pollenClass(s.judge), pollenClass(s.fc)))); }

/* ---------------------------------------------------------------- */
/* Entrata / uscita dalla scheda                                     */
/* ---------------------------------------------------------------- */
function enterNow() {
  S.tokens.cov++;                       // ferma un eventuale caricamento della mappa clima
  if (wmsLayer) { map.removeLayer(wmsLayer); wmsLayer = null; }
  if (stationsLayer && map.hasLayer(stationsLayer)) map.removeLayer(stationsLayer);
  if (S.point) { S.point = null; if (pointMarker) { map.removeLayer(pointMarker); pointMarker = null; } $('#main').classList.remove('has-point'); }
  map.closePopup();
  $('#timebar').classList.add('hidden');
  $('#mapLoading').classList.add('hidden');
  closePanel(true);
  setTimeout(() => map.invalidateSize(), 50);
  renderNowMapTitle();
  refreshNowLayers();
}
function exitNow() {
  for (const g of Object.values(NOW.groups)) map.removeLayer(g);
  NOW.groups = {}; NOW.sel = null;
  setPanelTextMode(false);
  closePanel(true);
  map.closePopup();
  if (S.showStations && stationsLayer) stationsLayer.addTo(map);
}

function renderNowMapTitle() {
  const box = $('#mapTitle'); box.innerHTML = '';
  const names = { meteo: 'Previsioni', aria: NOW.airPoll === 'pm10' ? 'PM10' : 'Ozono', fiumi: 'Fiumi', pollini: 'Pollini' };
  box.append(h('div', { class: 't' }, 'Ambiente oggi'),
    h('div', { class: 's' }, [...NOW.layers].map(l => h('span', null, names[l])), h('span', null, 'Clicca un simbolo per i dettagli')));
}

function renderNowLegend() {
  const box = $('#legend'); box.innerHTML = '';
  const rows = [];
  if (NOW.layers.has('aria')) {
    const bands = NOW.airPoll === 'pm10' ? PM10_BANDS : O3_BANDS;
    rows.push(h('div', { class: 'lt' }, h('b', null, NOW.airPoll === 'pm10' ? 'PM10 · ultima media giornaliera' : 'Ozono · ultima media oraria'), h('span', null, 'µg/m³')));
    rows.push(h('div', { class: 'now-keys' }, bands.map((b, i) => h('span', null, h('i', { style: { background: b[1] } }),
      i === 0 ? `< ${b[0]}` : b[0] === Infinity ? `> ${bands[i - 1][0]}` : `${bands[i - 1][0]}–${b[0]}`))));
  }
  if (NOW.layers.has('fiumi')) {
    rows.push(h('div', { class: 'lt' }, h('b', null, 'Livello dei fiumi'), h('span', null, 'soglie di guardia')));
    rows.push(h('div', { class: 'now-keys' }, h('span', null, h('i', { style: { background: '#7c8798' } }), 'senza soglie'),
      RIVER_COLORS.map((c, i) => h('span', null, h('i', { style: { background: c } }), i === 0 ? 'sotto' : i + 'ª'))));
  }
  if (NOW.layers.has('pollini')) {
    rows.push(h('div', { class: 'lt' }, h('b', null, 'Pollini'), h('span', null, 'livello più alto')));
    rows.push(h('div', { class: 'now-keys' }, ['assente', 'bassa', 'media', 'elevata'].map((t, i) => h('span', null, h('i', { style: { background: POLLEN_LEVELS[i][1] } }), t))));
  }
  box.classList.toggle('hidden', !rows.length);
  box.append(...rows);
}

function setNowLayer(name, on) {
  if (on) NOW.layers.add(name); else NOW.layers.delete(name);
  refreshNowLayers(); saveHash();
}

async function refreshNowLayers() {
  renderNowLegend(); renderNowMapTitle();
  for (const name of ['meteo', 'aria', 'fiumi', 'pollini']) {
    const want = NOW.layers.has(name);
    if (!want) { if (NOW.groups[name]) { map.removeLayer(NOW.groups[name]); delete NOW.groups[name]; } continue; }
    if (NOW.groups[name] && !(name === 'aria' && NOW.groups.aria._poll !== NOW.airPoll)) continue;
    if (NOW.groups[name]) { map.removeLayer(NOW.groups[name]); delete NOW.groups[name]; }
    $('#mapLoading').classList.remove('hidden');
    try {
      const g = await buildLayer(name);
      if (S.mode !== 'now' || !NOW.layers.has(name)) continue;
      if (NOW.groups[name]) map.removeLayer(NOW.groups[name]);
      NOW.groups[name] = g.addTo(map);
    } catch (e) {
      console.error(e);
      toast(`${{ meteo: 'Previsioni', aria: 'Qualità dell’aria', fiumi: 'Livelli dei fiumi', pollini: 'Pollini' }[name]} non disponibili: ${e.message}`, true);
    } finally { $('#mapLoading').classList.add('hidden'); }
  }
}

const LAYER_Z = { meteo: -200, fiumi: 0, pollini: 200, aria: 400 };
function dotMarker(ll, color, { r = 7, label = null, cls = '', z = 0 } = {}) {
  const html = `<div class="now-dot ${cls}" style="--c:${color}">${label != null ? `<b>${label}</b>` : ''}</div>`;
  const size = label != null ? 26 : r * 2;
  return L.marker(ll, { icon: L.divIcon({ className: '', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }), pane: 'stations', zIndexOffset: z });
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function buildLayer(name) {
  const g = L.layerGroup();
  if (name === 'aria') {
    const list = await loadAria();
    g._poll = NOW.airPoll;
    for (const st of list) {
      const pts = st.data[NOW.airPoll];
      const v = last(pts)?.y;
      if (!Number.isFinite(v)) continue;
      const b = band(NOW.airPoll === 'pm10' ? PM10_BANDS : O3_BANDS, v);
      const m = dotMarker(st.ll, b[1], { label: Math.round(v), cls: 'air', z: LAYER_Z.aria });
      m.bindTooltip(`<b>${esc(st.name)}</b><br>${NOW.airPoll === 'pm10' ? 'PM10' : 'Ozono'} ${Math.round(v)} µg/m³ · ${esc(b[2])}`, { direction: 'top', offset: [0, -12] });
      m.on('click', () => openAir(st));
      g.addLayer(m);
    }
  } else if (name === 'fiumi') {
    const { stations } = await loadFiumi();
    for (const st of stations) {
      const k = riverLevel(st);
      const v = last(st.lev.pts)?.y;
      const m = dotMarker(st.ll, k < 0 ? '#7c8798' : RIVER_COLORS[k], { r: k > 0 ? 8 : 6, cls: 'river' + (k > 0 ? ' alert' : ''), z: LAYER_Z.fiumi + (k > 0 ? 100 : 0) });
      m.bindTooltip(`<b>${esc(st.name)}</b><br>${fmt(v, 2)} m${k >= 0 ? ' · ' + RIVER_LABELS[k] : ''}`, { direction: 'top', offset: [0, -8] });
      m.on('click', () => openRiver(st));
      g.addLayer(m);
    }
  } else if (name === 'pollini') {
    const list = await loadPollini();
    for (const st of list) {
      const k = pollenStationClass(st);
      const m = dotMarker(st.ll, k < 0 ? '#7c8798' : POLLEN_LEVELS[k][1], { label: '✿', cls: 'pollen', z: LAYER_Z.pollini });
      m.bindTooltip(`<b>Pollini · ${esc(st.name)}</b><br>${esc(st.period)}`, { direction: 'top', offset: [0, -12] });
      m.on('click', () => openPollen(st));
      g.addLayer(m);
    }
  } else if (name === 'meteo') {
    const met = await loadMeteo();
    for (const z of met.zones) {
      const ll = METEO_ZONES[z.id]; if (!ll) continue;
      const s0 = z.slots[0]; if (!s0) continue;
      const icon = L.divIcon({
        className: '', iconSize: [40, 40], iconAnchor: [20, 20],
        html: `<div class="now-wx">${s0.img && /^[\w.-]+$/.test(s0.img) ? `<img src="${METEO_ICON}${s0.img}" alt="">` : ''}</div>`
      });
      const m = L.marker(ll, { icon, pane: 'stations', zIndexOffset: LAYER_Z.meteo });
      m.bindTooltip(`<b>${esc(z.name)}</b><br>${esc(s0.sky)}${Number.isFinite(s0.rainPerc) ? ' · pioggia ' + s0.rainPerc + '%' : ''}`, { direction: 'top', offset: [0, -16] });
      m.on('click', () => openZone(z, met));
      g.addLayer(m);
    }
  }
  return g;
}

/* ---------------------------------------------------------------- */
/* Barra laterale                                                    */
/* ---------------------------------------------------------------- */
function renderNowControls(box) {
  box.append(h('div', { class: 'baro-intro' },
    h('h3', null, 'Ambiente oggi'),
    h('p', null, 'Dati in tempo reale e bollettini di ARPAV: previsioni, qualità dell’aria, livelli dei fiumi, pollini, neve e valanghe.')));

  const lay = h('div', { class: 'ctl' }, h('div', { class: 'ctl-label' }, 'Sulla mappa'));
  lay.append(toggleEl('Previsioni meteo per zona', NOW.layers.has('meteo'), v => setNowLayer('meteo', v)));
  lay.append(toggleEl('Qualità dell’aria', NOW.layers.has('aria'), v => { setNowLayer('aria', v); renderControls(); }));
  if (NOW.layers.has('aria')) {
    const seg = h('div', { class: 'seg' });
    for (const [k, l] of [['pm10', 'PM10'], ['ozono', 'Ozono']]) {
      seg.append(h('button', { class: NOW.airPoll === k ? 'active' : '', onclick: () => { NOW.airPoll = k; renderControls(); refreshNowLayers(); saveHash(); } }, l));
    }
    lay.append(seg);
  }
  lay.append(toggleEl('Livelli dei fiumi', NOW.layers.has('fiumi'), v => setNowLayer('fiumi', v)));
  lay.append(toggleEl('Pollini', NOW.layers.has('pollini'), v => setNowLayer('pollini', v)));
  box.append(lay);

  const wx = h('div', { class: 'info-card now-side' }, h('div', { class: 'ctl-label' }, 'Previsioni Veneto'), h('div', { class: 'now-muted' }, 'Carico il bollettino…'));
  const snow = h('div', { class: 'info-card now-side' }, h('div', { class: 'ctl-label' }, 'Neve e valanghe · Dolomiti'), h('div', { class: 'now-muted' }, 'Carico il bollettino…'));
  const pm = h('div', { class: 'info-card now-side' }, h('div', { class: 'ctl-label' }, 'Polveri sottili dal 2002'),
    h('p', null, 'Medie annue di PM10 e PM2.5 e giorni oltre il limite, per ogni stazione di misura.'),
    h('button', { class: 'now-link', onclick: () => openPMHistory(null) }, 'Apri le serie storiche →'));
  box.append(wx, snow, pm);

  loadMeteo().then(met => {
    wx.replaceChildren(h('div', { class: 'ctl-label' }, 'Previsioni Veneto', h('em', null, met.issued ? 'del ' + met.issued : '')));
    if (met.warning) wx.append(h('div', { class: 'now-warn' }, met.warning));
    wx.append(h('p', null, met.evolution.length > 260 ? met.evolution.slice(0, 257).replace(/\s+\S*$/, '') + '…' : met.evolution),
      h('button', { class: 'now-link', onclick: () => openBulletin(met) }, 'Bollettino completo →'));
  }).catch(e => wx.replaceChildren(h('div', { class: 'ctl-label' }, 'Previsioni Veneto'), h('div', { class: 'now-muted' }, 'Non disponibile (' + e.message + ')')));

  loadNeve().then(nv => {
    snow.replaceChildren(h('div', { class: 'ctl-label' }, 'Neve e valanghe · Dolomiti', h('em', null, nv.issued ? 'del ' + nv.issued : '')));
    const tbl = h('table', { class: 'ctable now-ava' }, h('tr', null, h('th', null, ''), (nv.days[0]?.areas || []).map(a => h('th', null, cap(a.name)))));
    for (const d of nv.days) tbl.append(h('tr', null, h('td', null, d.date), d.areas.map(a => h('td', null, avaChip(a.grade)))));
    snow.append(tbl, h('button', { class: 'now-link', onclick: () => openSnow(nv) }, 'Bollettino completo →'));
  }).catch(e => snow.replaceChildren(h('div', { class: 'ctl-label' }, 'Neve e valanghe · Dolomiti'), h('div', { class: 'now-muted' }, 'Non disponibile (' + e.message + ')')));

  box.append(h('p', { class: 'now-src' }, 'Fonte: ARPAV, dati aperti con licenza CC BY 4.0. Livelli dei fiumi e qualità dell’aria in tempo reale non sono validati.'));
}
const cap = s => s ? s.charAt(0) + s.slice(1).toLowerCase() : '';
function avaChip(g) {
  return h('span', { class: 'ava', style: { background: AVA_COLORS[g] || AVA_COLORS[0], color: g >= 4 ? '#fff' : '#111' }, title: g ? `Grado ${g} · ${AVA_NAMES[g]}` : 'Grado non indicato' }, g ? String(g) : '–');
}

/* ---------------------------------------------------------------- */
/* Pannello                                                          */
/* ---------------------------------------------------------------- */
function nowPanel(eyebrow, title, sub, tag) {
  NOW.fileTag = tag;
  $('#panelEyebrow').textContent = eyebrow;
  const t = $('#panelTitle'); t.innerHTML = '';
  t.append(title, sub ? h('small', null, sub) : '');
  $('#stripes').classList.add('hidden');
  setActions([]); $('#chartLegend').innerHTML = '';
  setPanelTextMode(false);
  panelState(null);
  openPanel();
}
function setPanelTextMode(on, nodes = []) {
  const area = $('.chart-area');
  let box = $('#nowText');
  if (!box) { box = h('div', { id: 'nowText', class: 'now-text hidden' }); area.append(box); }
  box.replaceChildren(...nodes);
  box.classList.toggle('hidden', !on);
  $('.chart-box').classList.toggle('hidden', on);
  if (on) destroyChart();
}

const hlinesPlugin = {
  id: 'hlines',
  afterDatasetsDraw(c, _a, opts) {
    if (!opts || !opts.lines || !opts.lines.length) return;
    const { ctx, chartArea: a, scales: { y } } = c;
    ctx.save(); ctx.font = "600 10px Inter, sans-serif";
    for (const l of opts.lines) {
      const py = y.getPixelForValue(l.y); if (py < a.top || py > a.bottom) continue;
      ctx.strokeStyle = l.color; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(a.left, py); ctx.lineTo(a.right, py); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = l.color; ctx.textAlign = 'right'; ctx.fillText(l.label, a.right - 4, py - 4);
    }
    ctx.restore();
  }
};

/* Grafico con asse x temporale (millisecondi) o annuale. */
function drawNowChart(datasets, legend, { unit = '', prec = 1, lines = [], time = true, bars = false } = {}) {
  destroyChart();
  if (!Chart.registry.plugins.get('hlines')) Chart.register(hlinesPlugin);
  const ys = [...datasets.flatMap(d => d.data.map(p => p.y)), ...lines.map(l => l.y)].filter(Number.isFinite);
  const xs = datasets.flatMap(d => d.data.map(p => p.x));
  const span = Math.max(...xs) - Math.min(...xs);
  const multiDay = span > 36 * 3600e3;
  chart = new Chart($('#chart'), {
    type: bars ? 'bar' : 'line',
    data: { datasets: datasets.map(d => ({ pointHitRadius: 6, spanGaps: false, tension: .2, ...d })) },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 400 }, parsing: true,
      interaction: { mode: 'x', intersect: false },
      layout: { padding: { top: 4, right: 6 } },
      scales: {
        x: {
          type: 'linear', offset: bars, grid: { color: 'rgba(255,255,255,.04)' },
          min: bars ? undefined : Math.min(...xs), max: bars ? undefined : Math.max(...xs),
          ticks: {
            maxRotation: 0, autoSkipPadding: 18,
            ...(time ? (multiDay ? { stepSize: span > 20 * 864e5 ? 7 * 864e5 : 864e5 } : { stepSize: 3 * 3600e3 }) : { stepSize: span > 20 ? 4 : 2 }),
            callback: v => time ? (multiDay ? new Date(v).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })
              : new Date(v).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })) : (Number.isInteger(v) ? v : '')
          }
        },
        y: {
          grid: { color: 'rgba(255,255,255,.06)' }, grace: '6%', beginAtZero: bars,
          suggestedMax: ys.length ? Math.max(...ys) : undefined,
          title: { display: !!unit, text: unit, color: '#5c6577', font: { weight: '600' } },
          ticks: { callback: v => v.toLocaleString('it-IT', { maximumFractionDigits: 2 }) }
        }
      },
      plugins: {
        legend: { display: false }, periods: { enabled: false }, zeroLine: { enabled: false }, errorBars: { enabled: false },
        hlines: { lines },
        tooltip: {
          ...tooltipBase(unit, prec, false),
          callbacks: {
            ...tooltipBase(unit, prec, false).callbacks,
            title: items => items.length ? (time ? fmtDateTime(items[0].parsed.x) : String(Math.round(items[0].parsed.x))) : ''
          }
        }
      }
    }
  });
  chart.$timeX = time;
  renderChartLegend(legend);
}

/* ---------- qualità dell'aria ---------- */
async function openAir(st, view) {
  NOW.sel = { kind: 'aria', st };
  const has = { pm10: !!st.data.pm10?.length, ozono: !!st.data.ozono?.length };
  view = view || (has[NOW.airPoll] ? NOW.airPoll : has.pm10 ? 'pm10' : 'ozono');
  nowPanel('Qualità dell’aria · ' + [st.comune, st.zone && zoneName(st.zone)].filter(Boolean).join(' · '), st.name, st.prov, 'aria_' + st.name);
  const cards = [];
  if (has.pm10) {
    const l = last(st.data.pm10), b = band(PM10_BANDS, l.y);
    const over = st.data.pm10.filter(p => p.y > 50).length;
    cards.push(card('PM10 · ultima media giornaliera', fmt(l.y, 0), 'µg/m³', `${fmtDay(l.x)} · ${b[2]}<br>${over} giorni su ${st.data.pm10.length} sopra 50 µg/m³`, l.y > 50));
  }
  if (has.ozono) {
    const l = last(st.data.ozono), mx = st.data.ozono.reduce((a, p) => p.y > a.y ? p : a);
    cards.push(card('Ozono · ultima media oraria', fmt(l.y, 0), 'µg/m³', `${fmtDateTime(l.x)} · ${band(O3_BANDS, l.y)[2]}`));
    cards.push(card('Ozono · massimo 48 ore', fmt(mx.y, 0), 'µg/m³', fmtDateTime(mx.x), mx.y >= 180));
  }
  cards.push(h('div', { class: 'card' }, h('div', { class: 'k' }, 'Storico'), h('div', { class: 'd' }, 'Medie annue dal 2002 per questa stazione: scegli «Medie annue» sopra il grafico.')));
  setCards(cards);
  const views = [...(has.pm10 ? [['pm10', 'PM10 ultimi giorni']] : []), ...(has.ozono ? [['ozono', 'Ozono 48 ore']] : []), ['storico', 'Medie annue']];
  setActions([segButtons(views, view, v => openAir(st, v))]);
  if (view === 'storico') {
    const list = await loadPMHistory().catch(e => { panelState('Serie storiche non disponibili (' + e.message + ').'); return null; });
    if (!list || NOW.sel?.st !== st) return;
    const m = matchHistory(list, st);
    if (!m) { destroyChart(); $('#chartLegend').innerHTML = ''; panelState('Questa stazione non ha una serie storica con lo stesso nome. Apri «Polveri sottili dal 2002» nella barra a sinistra per sceglierne una.'); return; }
    drawPMHistory(m);
    return;
  }
  const pts = st.data[view];
  const color = view === 'pm10' ? '#ffb347' : '#7fd1c7';
  drawNowChart([{ label: view === 'pm10' ? 'PM10 media giornaliera' : 'Ozono media oraria', data: pts, borderColor: color, backgroundColor: hexA(color, .25), borderWidth: 2.2, pointRadius: view === 'pm10' ? 3.5 : 0, fill: true }],
    [{ label: view === 'pm10' ? 'PM10 (media giornaliera)' : 'Ozono (media oraria)', color, idx: [0], kind: 'line' }],
    { unit: 'µg/m³', prec: 0, lines: view === 'pm10' ? [{ y: 50, label: 'limite giornaliero 50', color: 'rgba(255,90,90,.8)' }] : [{ y: 120, label: 'valore obiettivo 120', color: 'rgba(255,154,60,.8)' }, { y: 180, label: 'informazione 180', color: 'rgba(255,90,90,.8)' }] });
}
const ZONES = { T: 'traffico', B: 'fondo', I: 'industriale', U: 'urbana', S: 'suburbana', R: 'rurale' };
function zoneName(z) { return z.length >= 2 ? `${ZONES[z[0]] || ''} ${ZONES[z[1]] || ''}`.trim() : z; }
function segButtons(opts, active, onpick) {
  const seg = h('div', { class: 'seg now-seg' });
  for (const [k, l] of opts) seg.append(h('button', { class: k === active ? 'active' : '', onclick: () => onpick(k) }, l));
  return seg;
}

function drawPMHistory(st, view = 'medie') {
  NOW.fileTag = 'polveri_' + st.name;
  const lines = view === 'medie'
    ? [{ y: 40, label: 'limite PM10 40', color: 'rgba(255,179,71,.75)' }, { y: 25, label: 'limite PM2.5 25', color: 'rgba(127,209,199,.75)' }]
    : [{ y: 35, label: '35 giorni consentiti', color: 'rgba(255,90,90,.8)' }];
  if (view === 'medie') {
    const ds = [], lg = [];
    if (st.pm10.length) { lg.push({ label: 'PM10 media annua', color: '#ffb347', idx: [ds.length], kind: 'line' }); ds.push({ label: 'PM10 media annua', data: st.pm10, borderColor: '#ffb347', backgroundColor: '#ffb347', borderWidth: 2.4, pointRadius: 3 }); }
    if (st.pm25.length) { lg.push({ label: 'PM2.5 media annua', color: '#7fd1c7', idx: [ds.length], kind: 'line' }); ds.push({ label: 'PM2.5 media annua', data: st.pm25, borderColor: '#7fd1c7', backgroundColor: '#7fd1c7', borderWidth: 2.4, pointRadius: 3 }); }
    if (!ds.length) { destroyChart(); panelState('Nessuna media annua per questa stazione.'); return; }
    drawNowChart(ds, lg, { unit: 'µg/m³', prec: 0, lines, time: false });
  } else {
    if (!st.exc.length) { destroyChart(); panelState('Nessun conteggio dei superamenti per questa stazione.'); return; }
    drawNowChart([{ label: 'Giorni oltre 50 µg/m³', data: st.exc, backgroundColor: st.exc.map(p => p.y > 35 ? '#ff5050' : '#ffb347'), borderColor: 'transparent' }],
      [{ label: 'Giorni con PM10 oltre 50 µg/m³', color: '#ffb347', idx: [0], kind: 'line' }], { unit: 'giorni', prec: 0, lines, time: false, bars: true });
  }
  panelState(null);
}

async function openPMHistory(code, view = 'medie') {
  NOW.sel = { kind: 'pm', code };
  nowPanel('Polveri sottili · medie annue dal 2002', 'Serie storiche PM10 e PM2.5', '', 'polveri');
  panelState('Carico le serie storiche…', true);
  let list;
  try { list = await loadPMHistory(); } catch (e) { panelState('Serie storiche non disponibili (' + e.message + ').'); return; }
  if (NOW.sel?.kind !== 'pm') return;
  const st = list.find(s => s.code === code) || list.find(s => /mandria/i.test(s.name)) || list[0];
  const sel = h('select', null, list.map(s => h('option', { value: s.code, selected: s === st ? true : null }, `${s.prov} · ${prettyName(s.name)}`)));
  sel.addEventListener('change', () => openPMHistory(sel.value, view));
  setActions([h('div', { class: 'sel now-sel' }, sel), segButtons([['medie', 'Medie annue'], ['sup', 'Giorni oltre il limite']], view, v => openPMHistory(st.code, v))]);
  $('#panelTitle').replaceChildren(prettyName(st.name), h('small', null, `${st.comune} (${st.prov})`));
  const l10 = last(st.pm10), l25 = last(st.pm25), le = last(st.exc), f10 = st.pm10[0];
  setCards([
    l10 ? card(`PM10 media ${l10.x}`, fmt(l10.y, 0), 'µg/m³', f10 && f10.x < l10.x ? `${f10.y > l10.y ? '−' : '+'}${fmt(Math.abs(l10.y - f10.y), 0)} µg/m³ rispetto al ${f10.x} · limite annuo 40` : 'limite annuo 40', l10.y > 40) : null,
    le ? card(`Giorni oltre 50 µg/m³ nel ${le.x}`, fmt(le.y, 0), 'giorni', 'Ne sono consentiti al massimo 35 all’anno', le.y > 35) : null,
    l25 ? card(`PM2.5 media ${l25.x}`, fmt(l25.y, 0), 'µg/m³', 'limite annuo 25') : null,
    h('div', { class: 'card' }, h('div', { class: 'k' }, 'Tipo di stazione'), h('div', { class: 'd' }, st.zone + ' · ' + zoneName(st.zone.split('/')[0])))
  ]);
  drawPMHistory(st, view);
}

/* ---------- fiumi ---------- */
function openRiver(st, view = 'lev') {
  NOW.sel = { kind: 'fiume', st };
  nowPanel('Livello del fiume · ' + cap(st.comune) + (st.prov ? ` (${st.prov})` : ''), st.name, Number.isFinite(st.quota) ? Math.round(st.quota) + ' m s.l.m.' : '', 'fiume_' + st.name);
  const lv = st.lev, l = last(lv.pts);
  const dayAgo = lv.pts.find(p => p.x >= l.x - 24 * 3600e3);
  const k = riverLevel(st);
  const fl = st.flow && last(st.flow.pts);
  setCards([
    card('Livello attuale', fmt(l.y, 2), lv.unit || 'm', fmtDateTime(l.x) + (k >= 0 ? ' · ' + RIVER_LABELS[k] : ''), k > 0),
    dayAgo ? card('Variazione in 24 ore', (l.y - dayAgo.y >= 0 ? '+' : '−') + fmt(Math.abs(l.y - dayAgo.y), 2), lv.unit || 'm') : null,
    lv.g.length ? h('div', { class: 'card' }, h('div', { class: 'k' }, 'Soglie di guardia'),
      h('table', { class: 'ctable' }, lv.g.map((g, i) => h('tr', null, h('td', null, h('i', { style: { background: RIVER_COLORS[i + 1] } }), `${i + 1}ª soglia`), h('td', null, fmt(g, 2) + ' m')))))
      : h('div', { class: 'card' }, h('div', { class: 'k' }, 'Soglie di guardia'), h('div', { class: 'd' }, 'Non indicate per questo idrometro.')),
    fl ? card('Portata', fmt(fl.y, 1), st.flow.unit || 'm³/s', fmtDateTime(fl.x)) : null,
    h('div', { class: 'card' }, h('div', { class: 'd' }, 'Dati automatici non validati: dopo la validazione possono cambiare.'))
  ]);
  if (st.flow) setActions([segButtons([['lev', 'Livello'], ['flow', 'Portata']], view, v => openRiver(st, v))]);
  if (view === 'flow' && st.flow) {
    drawNowChart([{ label: 'Portata', data: st.flow.pts, borderColor: '#7fd1c7', backgroundColor: hexA('#7fd1c7', .2), borderWidth: 2, pointRadius: 0, fill: true }],
      [{ label: 'Portata', color: '#7fd1c7', idx: [0], kind: 'line' }], { unit: st.flow.unit || 'm³/s', prec: 1 });
  } else {
    drawNowChart([{ label: 'Livello', data: lv.pts, borderColor: '#4ea1ff', backgroundColor: hexA('#4ea1ff', .2), borderWidth: 2, pointRadius: 0, fill: true }],
      [{ label: 'Livello idrometrico', color: '#4ea1ff', idx: [0], kind: 'line' }],
      { unit: lv.unit || 'm', prec: 2, lines: lv.g.map((g, i) => ({ y: g, label: `${i + 1}ª soglia`, color: hexA(RIVER_COLORS[i + 1], .9) })) });
  }
}

/* ---------- pollini ---------- */
function openPollen(st, idx) {
  NOW.sel = { kind: 'pollini', st };
  nowPanel('Pollini · ' + (st.period || 'bollettino settimanale'), st.name, st.prov, 'pollini_' + st.name);
  const sp = st.species;
  if (idx == null) {
    idx = 0; let best = -2;
    sp.forEach((s, i) => { const c = Math.max(pollenClass(s.judge), pollenClass(s.fc)); if (c > best) { best = c; idx = i; } });
  }
  const rows = sp.map((s, i) => h('tr', { class: i === idx ? 'on' : '', style: { cursor: 'pointer' }, title: 'Mostra il grafico', onclick: () => openPollen(st, i) },
    h('td', null, h('i', { style: { background: (POLLEN_LEVELS[Math.max(pollenClass(s.judge), 0)] || POLLEN_LEVELS[0])[1] } }),
      h('span', null, s.name, h('small', null, `Settimana: ${s.judge || '–'} · tendenza: ${s.fc || '–'}`)))));
  setCards([
    st.note ? h('div', { class: 'card' }, h('div', { class: 'd' }, st.note)) : null,
    h('div', { class: 'card' }, h('div', { class: 'k' }, 'Famiglie di pollini e spore'), h('table', { class: 'ctable now-pollen' }, rows))
  ]);
  const s = sp[idx];
  if (!s || !s.pts.length) { destroyChart(); $('#chartLegend').innerHTML = ''; panelState('Nessuna misura per questa famiglia.'); return; }
  drawNowChart([{ label: s.name, data: s.pts, backgroundColor: s.pts.map(p => colorPollen(p.y, s.lim)), borderColor: 'transparent' }],
    [{ label: s.name + ' (granuli/m³)', color: '#ffb347', idx: [0], kind: 'line' }],
    { unit: 'granuli/m³', prec: 1, bars: true, lines: [{ y: s.lim[1], label: 'bassa', color: 'rgba(240,230,65,.7)' }, { y: s.lim[2], label: 'media', color: 'rgba(255,154,60,.8)' }].filter(l => Number.isFinite(l.y) && l.y > 0) });
}
function colorPollen(v, lim) {
  if (!(v > (lim[0] || 0))) return POLLEN_LEVELS[0][1];
  if (v <= lim[1]) return POLLEN_LEVELS[1][1];
  if (v <= lim[2]) return POLLEN_LEVELS[2][1];
  return POLLEN_LEVELS[3][1];
}

/* ---------- previsioni ---------- */
const SLOT = { am: 'mattina', pm: 'pomeriggio', all: 'giornata', night: 'notte' };
function openZone(z, met) {
  NOW.sel = { kind: 'zona', z };
  nowPanel('Previsioni meteo · ' + (met.issued ? 'bollettino del ' + met.issued : 'ARPAV'), z.name, 'zona ' + z.id, 'previsioni_' + z.name);
  setCards(z.slots.map(s => {
    const day = new Date(s.date + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'short' });
    const temps = s.temps.filter(t => t.min || t.max).map(t => `${t.m ? t.m + ' m: ' : ''}${t.min ? 'min ' + t.min + '°' : ''}${t.min && t.max ? ' · ' : ''}${t.max ? 'max ' + t.max + '°' : ''}`);
    return h('div', { class: 'card now-slot' },
      s.img && /^[\w.-]+$/.test(s.img) ? h('img', { src: METEO_ICON + s.img, alt: '' }) : null,
      h('div', null, h('div', { class: 'k' }, `${day} · ${SLOT[s.time] || s.time}`), h('div', { class: 'd' }, h('b', null, s.sky)),
        h('div', { class: 'd' }, [s.rain, Number.isFinite(s.rainPerc) ? `probabilità ${s.rainPerc}%` : ''].filter(Boolean).join(' · ')),
        temps.length ? h('div', { class: 'd' }, temps.join(' — ')) : null));
  }));
  const labels = z.slots.map(s => new Date(s.date + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' }) + ' ' + (SLOT[s.time] || ''));
  drawBarChart(labels, [{ label: 'Probabilità di precipitazione', data: z.slots.map(s => Number.isFinite(s.rainPerc) ? s.rainPerc : null), backgroundColor: z.slots.map(s => hexA('#4ea1ff', .35 + (s.rainPerc || 0) / 160)), borderRadius: 5 }], { unit: '%', prec: 0 });
  renderChartLegend([{ label: 'Probabilità di precipitazione', color: '#4ea1ff', idx: [0], kind: 'line' }]);
  setActions([h('button', { class: 'now-link', onclick: () => openBulletin(met) }, 'Bollettino regionale →')]);
}

function openBulletin(met) {
  NOW.sel = { kind: 'bollettino' };
  nowPanel('Previsioni meteo · ' + (met.updated ? 'aggiornato il ' + met.updated : 'ARPAV'), 'Bollettino Meteo Veneto', met.issued, 'bollettino_meteo');
  setCards([
    met.warning ? h('div', { class: 'card hl' }, h('div', { class: 'k' }, 'Avviso'), h('div', { class: 'd' }, met.warning)) : null,
    h('div', { class: 'card' }, h('div', { class: 'k' }, 'Evoluzione generale'), h('div', { class: 'd' }, met.evolution))
  ]);
  setPanelTextMode(true, met.days.map(d => h('section', null, h('h4', null, d.date), ...d.text.split('\n').map(p => h('p', null, p)))));
}

function openSnow(nv) {
  NOW.sel = { kind: 'neve' };
  nowPanel('Neve e valanghe · bollettino del ' + nv.issued, 'Dolomiti e Prealpi venete', '', 'bollettino_valanghe');
  setCards(nv.days.flatMap(d => d.areas.map(a => h('div', { class: 'card now-ava-card' },
    h('div', { class: 'k' }, `${d.date} · ${cap(a.name)}`),
    h('div', { class: 'v' }, avaChip(a.grade), h('small', null, a.grade ? AVA_NAMES[a.grade] : '')),
    h('div', { class: 'd' }, [a.snow, a.limit ? 'Limite neve ' + a.limit : '', a.type, a.where && 'Versanti: ' + a.where, a.quote].filter(Boolean).join(' · '))))));
  setPanelTextMode(true, [
    ['Situazione', nv.situation], ['Previsione', nv.forecast], ['Indicazioni', nv.advice]
  ].filter(x => x[1]).map(([t, b]) => h('section', null, h('h4', null, t), h('p', null, b))));
}

/* ---------------------------------------------------------------- */
/* URL                                                               */
/* ---------------------------------------------------------------- */
function nowSaveHash(p) {
  p.set('l', [...NOW.layers].join(','));
  if (NOW.layers.has('aria')) p.set('aria', NOW.airPoll);
}
function nowRestore(p) {
  if (p.has('l')) NOW.layers = new Set(p.get('l').split(',').filter(x => ['meteo', 'aria', 'fiumi', 'pollini'].includes(x)));
  if (p.get('aria') === 'ozono') NOW.airPoll = 'ozono';
}
