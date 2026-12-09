// Tracker Clash Royale: legge da Supabase (sola lettura, API REST) e disegna il grafico in SVG, senza librerie.
// Idea del grafico: "fuoco e contesto". Tutti i giocatori sono linee grigie sottili; quelli che tocchi
// (fino a 4) diventano colorati, con nome e valore. La scala si adatta ai giocatori evidenziati.
// Progetto Supabase "cela clash tracker" (separato dal sito di musica). La publishable key permette solo di leggere.
const SUPABASE = {
  url: 'https://upylfcisqsjypxlwowrt.supabase.co',
  anonKey: 'sb_publishable_8j3gd2Lt6fGClPSGufuIVg_4g2Y0a03',
};
const ME = '#9YPPJ8Y';   // Cela: evidenziato la prima volta
// tre colori che restano distinguibili tra loro anche per chi non vede bene i colori (verificati per lo sfondo scuro).
// Il colore va al giocatore quando lo evidenzi e resta suo finché non lo togli.
const SLOTS = ['#e76624', '#338ced', '#00a888'];
const MAX_SEL = SLOTS.length;
const METRICS = {
  ladder: { label: 'Coppe ladder', field: 'trophies' },
  ranked: { label: 'Ranked' },
  wins:   { label: 'Vittorie', field: 'wins' },
  level:  { label: 'Livello', field: 'exp_level' },
};
const RANGE_NAME = { 2: 'ultime 2 ore', 24: 'ultime 24 ore', 72: 'ultimi 3 giorni', 168: 'ultimi 7 giorni', 720: 'ultimi 30 giorni', 8760: "ultimo anno", 0: 'da sempre' };

const store = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privata */ } },
};
const state = {
  metric: store.get('clash-metric2', 'ladder'),
  hours: store.get('clash-hours2', 168),
  mode: store.get('clash-mode', 'delta'),
  sel: store.get('clash-sel', null),          // tag evidenziati, in ordine di scelta
  slot: store.get('clash-slot', {}),          // tag → indice del colore
  players: [], byTag: new Map(), histBy: new Map(), battles: [], marks: [], seasons: [], resets: [],
  ranked: new Map(), S: new Map(), x0: 0, x1: 0,
};
if (!METRICS[state.metric]) state.metric = 'ladder';

// ─────────── utilità ───────────
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n ?? n === 0) && !Number.isNaN(n) ? Number(n).toLocaleString('it-IT') : '—';
const signed = (n) => n == null ? '—' : n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '±0';
const cls = (n) => n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = (t) => {
  if (!t) return 'mai';
  const m = Math.round((Date.now() - new Date(t)) / 60000);
  return m < 1 ? 'adesso' : m < 60 ? `${m} min fa` : m < 1440 ? `${Math.round(m / 60)} h fa` : `${Math.round(m / 1440)} g fa`;
};
const fromMs = () => state.hours ? Date.now() - state.hours * 36e5 : 0;
const isDelta = () => state.metric === 'wins' || (state.metric === 'ladder' && state.mode === 'delta');
const save = () => {
  store.set('clash-metric2', state.metric); store.set('clash-hours2', state.hours);
  store.set('clash-mode', state.mode); store.set('clash-sel', state.sel); store.set('clash-slot', state.slot);
};
const colorOf = (tag) => SLOTS[state.slot[tag]] || '#5a6070';
// dà a ogni evidenziato un colore libero, senza cambiare quello degli altri
function fixSlots() {
  const slot = {};
  for (const t of state.sel) if (state.slot[t] != null && !Object.values(slot).includes(state.slot[t])) slot[t] = state.slot[t];
  for (const t of state.sel) if (slot[t] == null) slot[t] = SLOTS.findIndex((_, i) => !Object.values(slot).includes(i));
  state.slot = slot;
}
const dateFmt = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const hourFmt = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

// lettura REST da Supabase, a pagine da 1000 righe
async function rest(table, params = '', optional = false) {
  const rows = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${SUPABASE.url}/rest/v1/${table}?select=*${params}&limit=1000&offset=${off}`, {
      headers: { apikey: SUPABASE.anonKey, Authorization: `Bearer ${SUPABASE.anonKey}` },
    });
    if (!r.ok) {
      if (optional) return [];
      const e = await r.json().catch(() => ({}));
      throw new Error(e.message || `HTTP ${r.status} su ${table}`);
    }
    const data = await r.json();
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

// stagione ladder in corso secondo il calendario dei reset (cr_season_resets), es. '202612'
const seasonKey = () => (state.resets || []).filter((r) => new Date(r.at) <= new Date()).at(-1)?.season_key || null;

// coppe ladder vere: sopra 14.000 stanno nel trophy road stagionale (stessa regola di cr_ladder in Supabase).
// Dopo un reset vale la stagione nuova anche se il giocatore non ci ha ancora giocato (= 14.000).
function ladder(d) {
  d = d || {};
  const key = seasonKey(), curKey = key && `seasonal-trophy-road-${key}`;
  const roads = Object.entries(d.progress || {}).filter(([k]) => k.startsWith('seasonal-trophy-road-'));
  const cur = roads.filter(([k, v]) => (!curKey || k >= curKey)
    && ((v?.bestTrophies || 0) > 0 || (k === curKey && (d.trophies || 0) >= 14000)))
    .sort(([a], [b]) => b.localeCompare(a))[0];
  const best = Math.max(d.bestTrophies || 0, ...roads.map(([, v]) => v?.bestTrophies || 0));
  return { now: cur ? Math.max(d.trophies || 0, cur[1].trophies) : d.trophies, best: best || null };
}

// Ranked: l'API dà solo vittoria/sconfitta e lega. Scalini ricostruiti: +1 vittoria, −1 sconfitta,
// da 0 a ogni cambio di lega; i punti fermi (calibrazione / inizio stagione) fissano lega e scalino.
// Gradini d'oro: nelle leghe 1-4 ogni N vittorie nella lega lo scalino raggiunto diventa d'oro
// e perdendo non si scende più sotto. Il conto delle vittorie è sicuro solo partendo dall'inizio
// della lega (cambio lega o inizio stagione); dopo una calibrazione a mano non si sa, finché non si cambia lega.
const GOLD_EVERY = { 1: 5, 2: 6, 3: 7, 4: 8 };   // lega 1 confermata in gioco; 2-4 = +1 a lega (da confermare)
function rankedSeries(tag) {
  const mine = state.battles.filter((b) => b.tag === tag && b.league);
  // i reset di stagione valgono solo per chi la ranked ce l'ha (partite, calibrazione o lega nel profilo)
  const plays = mine.length || state.marks.some((m) => m.tag === tag)
    || state.byTag.get(tag)?.last_data?.currentPathOfLegendSeasonResult?.leagueNumber;
  const ev = [
    ...mine.map((b) => ({ t: b.battle_time, b })),
    ...state.marks.filter((m) => m.tag === tag || (!m.tag && plays)).map((m) => ({ t: m.at, m })),
  ].sort((a, b) => new Date(a.t) - new Date(b.t));
  const out = [];
  let lg = null, steps = 0, w = 0, l = 0, exact = false, gold = 0, known = false;
  for (const e of ev) {
    if (e.m) {
      if (new Date(e.t) > new Date()) continue;   // punto fermo nel futuro (es. prossima stagione)
      if (e.m.league) lg = e.m.league;
      steps = e.m.steps; w = 0; l = 0; exact = true;
      gold = e.m.kind === 'stagione' ? steps : 0;   // a inizio stagione lo scalino di partenza è il pavimento
      known = e.m.kind !== 'manuale';             // inizio stagione: tutti ripartono da zero vittorie
      if (lg) out.push({ x: e.t, y: lg + Math.min(steps, 9) / 10, lg, steps, w, l, exact, gold: known ? gold : null, mark: e.m.kind });
      continue;
    }
    const b = e.b, every = GOLD_EVERY[b.league];
    if (b.league !== lg) { if (lg !== null) { exact = true; known = true; } lg = b.league; steps = 0; w = 0; l = 0; gold = 0; }
    if (b.result === 'win') {
      steps++; w++;
      if (known && every && w % every === 0) gold = steps;
    } else if (b.result === 'loss') {
      if (!known && every && steps > 0) exact = false;   // potrebbe essere su un gradino d'oro che non vediamo
      steps = Math.max(gold, steps - 1); l++;
    }
    out.push({ x: b.battle_time, y: lg + Math.min(steps, 9) / 10, lg, steps, w, l, exact, gold: known && every ? gold : null, res: b.result, opp: b.opponent });
  }
  return out;
}
const rankedNow = (p) => state.ranked.get(p.tag)?.at(-1) || null;
const rankedLabel = (r, p) => {
  if (r) return `L${r.lg} · ${r.steps}${r.exact ? '' : '*'}`;
  const lg = p?.last_data?.currentPathOfLegendSeasonResult?.leagueNumber;
  return lg ? `L${lg}` : '—';
};

// ─────────── serie per il grafico ───────────
// punti {t, y} a gradini, dal bordo sinistro del periodo fino ad adesso
function buildSeries(p) {
  const from = fromMs(), now = Date.now();
  let pts = [];
  if (state.metric === 'ranked') {
    let src = (state.ranked.get(p.tag) || []).map((q) => ({ ...q, t: Date.parse(q.x) }));
    if (!src.length) {
      src = (state.histBy.get(p.tag) || []).filter((r) => r.pol_league)
        .map((r) => ({ t: Date.parse(r.ts), y: r.pol_league, lg: r.pol_league, steps: null }));
    }
    const before = src.filter((q) => q.t < from).at(-1);
    pts = src.filter((q) => q.t >= from);
    if (before) pts.unshift({ ...before, t: from, edge: true });
  } else {
    const field = METRICS[state.metric].field;
    const rows = (state.histBy.get(p.tag) || []).filter((r) => r[field] != null);
    let before = null;
    for (const r of rows) {
      const t = Date.parse(r.ts);
      if (t < from) { before = r; continue; }
      const q = { t, y: r[field] };
      if (state.metric === 'ladder' && r.trophies_min != null && r.trophies_max != null && r.trophies_min !== r.trophies_max) {
        q.lo = r.trophies_min; q.hi = r.trophies_max;
      }
      pts.push(q);
    }
    if (before) pts.unshift({ t: from, y: before[field], edge: true });
  }
  if (!pts.length) return null;
  pts.push({ ...pts.at(-1), t: now, now: true, lo: undefined, hi: undefined });
  const base = pts[0].y;
  const last = pts.at(-1).y;
  if (isDelta()) for (const q of pts) { q.abs = q.y; q.y -= base; if (q.lo != null) { q.lo -= base; q.hi -= base; } }
  return { pts, base, last: isDelta() ? last - base : last, change: last - base };
}

function computeSeries() {
  state.S = new Map();
  for (const p of state.players) {
    const s = buildSeries(p);
    if (s) state.S.set(p.tag, s);
  }
  const from = fromMs();
  state.x1 = Date.now();
  state.x0 = from || Math.min(...[...state.S.values()].map((s) => s.pts[0].t), state.x1 - 36e5);
}

// valore a un certo istante (linea a gradini = ultimo punto non successivo)
function at(pts, t) {
  let lo = 0, hi = pts.length - 1;
  if (t < pts[0].t) return null;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pts[m].t <= t) lo = m; else hi = m - 1; }
  return pts[lo];
}

// valore principale per un giocatore (per ordinare la lista)
function sortValue(p) {
  const s = state.S.get(p.tag);
  if (state.metric === 'ranked') { const r = rankedNow(p); return r ? r.lg + r.steps / 100 : (p.last_data?.currentPathOfLegendSeasonResult?.leagueNumber ?? -1); }
  if (state.metric === 'ladder' && !isDelta()) return ladder(p.last_data).now ?? -1;
  if (state.metric === 'level') return p.last_data?.expLevel ?? -1;
  return s ? s.last : -Infinity;
}

// ─────────── scale ───────────
function niceTicks(lo, hi, n, integer) {
  if (lo === hi) { lo -= integer ? 1 : 10; hi += integer ? 1 : 10; }
  const span = hi - lo, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => span / s <= n) || 10 * mag;
  if (integer) step = Math.max(1, Math.round(step));
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(+v.toFixed(6));
  return { lo: a, hi: b, ticks };
}
const MIN = 6e4;
const T_STEPS = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 4320, 10080, 20160, 43200, 86400, 129600, 259200].map((m) => m * MIN);
function timeTicks(t0, t1, n) {
  const step = T_STEPS.find((s) => (t1 - t0) / s <= n) || T_STEPS.at(-1);
  const off = new Date(t0).getTimezoneOffset() * MIN;
  const ticks = [];
  for (let t = Math.ceil((t0 - off) / step) * step + off; t <= t1; t += step) {
    // corregge l'ora legale: riallinea a mezzanotte locale per i passi da giorni
    const d = new Date(t);
    if (step >= 1440 * MIN && d.getHours() !== 0) { d.setHours(d.getHours() < 12 ? 0 : 24, 0, 0, 0); }
    ticks.push(d.getTime());
  }
  const label = (t) => {
    const d = new Date(t);
    return step >= 1440 * MIN || (d.getHours() === 0 && d.getMinutes() === 0) ? dayFmt.format(d) : hourFmt.format(d);
  };
  return { ticks, label };
}

// ─────────── grafico (SVG) ───────────
const plot = $('plot');
let geo = null;     // geometria dell'ultimo disegno, per il dito/mouse
let peekTag = null;

function valueText(v, short = false) {
  if (v == null) return '—';
  if (state.metric === 'ranked') return short ? `L${Math.floor(v)}` : `Lega ${Math.floor(v)}`;
  return isDelta() ? signed(v) : fmt(v);
}

function stepPath(pts, X, Y, key = 'y') {
  let d = '';
  for (let i = 0; i < pts.length; i++) {
    const x = X(pts[i].t).toFixed(1), y = Y(pts[i][key] ?? pts[i].y).toFixed(1);
    d += i === 0 ? `M${x} ${y}` : `H${x}V${y}`;
  }
  return d;
}

function draw() {
  const W = plot.clientWidth, H = plot.clientHeight;
  if (!W || !H) return;
  const mobile = W < 520;
  const sel = (state.sel || []).filter((t) => state.S.has(t));
  const focus = sel.length ? sel : [...state.S.keys()];
  const integer = state.metric === 'level' || state.metric === 'wins';

  // scala y sui giocatori evidenziati (o su tutti se nessuno)
  let lo = Infinity, hi = -Infinity;
  for (const t of focus) for (const q of state.S.get(t).pts) {
    lo = Math.min(lo, q.lo ?? q.y, q.y); hi = Math.max(hi, q.hi ?? q.y, q.y);
  }
  if (isDelta()) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  let yt;
  if (!Number.isFinite(lo)) yt = { lo: 0, hi: 1, ticks: [] };
  else if (state.metric === 'ranked') {
    const a = Math.floor(lo), b = Math.max(Math.ceil(hi + 0.001), a + 1);
    yt = { lo: a, hi: b, ticks: Array.from({ length: b - a + 1 }, (_, i) => a + i) };
  } else {
    const pad = (hi - lo) * 0.08 || (integer ? 1 : 10);
    yt = niceTicks(lo - (isDelta() && lo === 0 ? 0 : pad), hi + (isDelta() && hi === 0 ? 0 : pad), mobile ? 4 : 6, integer);
  }

  const labelW = sel.length ? (mobile ? 74 : 112) : 8;
  const yLabW = Math.max(...yt.ticks.map((v) => valueText(v, true).length), 2) * 6.4 + 10;
  const L = yLabW, R = W - labelW, T = 8, B = H - 22;
  const X = (t) => L + (t - state.x0) / (state.x1 - state.x0 || 1) * (R - L);
  const Y = (v) => B - (v - yt.lo) / (yt.hi - yt.lo || 1) * (B - T);
  geo = { L, R, T, B, X, Y, W, H, invX: (x) => state.x0 + (x - L) / (R - L) * (state.x1 - state.x0) };

  const out = [];
  out.push(`<defs><clipPath id="clip"><rect x="${L}" y="${T - 4}" width="${R - L + 6}" height="${B - T + 8}"/></clipPath>`);
  for (const t of sel) {
    const c = colorOf(t);
    out.push(`<linearGradient id="g${sel.indexOf(t)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".22"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient>`);
  }
  out.push('</defs>');

  // griglia e assi
  for (const v of yt.ticks) {
    const y = Y(v).toFixed(1);
    out.push(`<line class="${isDelta() && v === 0 ? 'zero' : 'grid'}" x1="${L}" x2="${R}" y1="${y}" y2="${y}"/>`);
    out.push(`<text class="tick" x="${L - 8}" y="${y}" dy="3.5" text-anchor="end">${esc(valueText(v, true))}</text>`);
  }
  const tt = timeTicks(state.x0, state.x1, Math.max(2, Math.floor((R - L) / (mobile ? 70 : 90))));
  for (const t of tt.ticks) {
    const x = X(t);
    if (x < L + 14 || x > R - 14) continue;
    out.push(`<text class="tick" x="${x.toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(tt.label(t))}</text>`);
  }

  out.push('<g clip-path="url(#clip)">');
  // contesto: tutti gli altri in grigio
  for (const [t, s] of state.S) {
    if (sel.includes(t)) continue;
    out.push(`<path class="ghost${t === peekTag ? ' peek' : ''}" d="${stepPath(s.pts, X, Y)}"/>`);
  }
  // evidenziati: fascia min/max, area (se è uno solo), alone, linea
  sel.forEach((t, i) => {
    const s = state.S.get(t), c = colorOf(t);
    const band = s.pts.filter((q) => q.lo != null);
    for (const q of band) {
      const nx = s.pts[s.pts.indexOf(q) + 1];
      out.push(`<rect x="${X(q.t).toFixed(1)}" y="${Y(q.hi).toFixed(1)}" width="${Math.max(1, X(nx.t) - X(q.t)).toFixed(1)}" height="${Math.max(1, Y(q.lo) - Y(q.hi)).toFixed(1)}" fill="${c}" opacity=".16"/>`);
    }
    const d = stepPath(s.pts, X, Y);
    if (sel.length === 1) out.push(`<path d="${d}V${B}H${X(s.pts[0].t).toFixed(1)}Z" fill="url(#g${i})"/>`);
    out.push(`<path class="halo" stroke="${c}" d="${d}"/><path class="line" stroke="${c}" d="${d}"/>`);
  });
  out.push('</g>');

  // pallino finale + etichette nella colonna a destra, senza sovrapporsi
  const labs = sel.map((t) => {
    const s = state.S.get(t), q = s.pts.at(-1);
    return { t, c: colorOf(t), name: state.byTag.get(t).name, y: Y(q.y), v: q.y, x: X(q.t) };
  }).sort((a, b) => a.y - b.y);
  const gap = mobile ? 28 : 30;
  for (let i = 1; i < labs.length; i++) labs[i].y = Math.max(labs[i].y, labs[i - 1].y + gap);
  const over = labs.length ? labs.at(-1).y - (B - 6) : 0;
  if (over > 0) for (const l of labs) l.y -= over;
  for (let i = labs.length - 2; i >= 0; i--) labs[i].y = Math.min(labs[i].y, labs[i + 1].y - gap);
  for (const l of labs) {
    const s = state.S.get(l.t), q = s.pts.at(-1);
    out.push(`<circle cx="${l.x.toFixed(1)}" cy="${Y(q.y).toFixed(1)}" r="4" fill="${l.c}" stroke="#12151c" stroke-width="2"/>`);
    const name = mobile && l.name.length > 9 ? l.name.slice(0, 8) + '…' : l.name;
    out.push(`<text class="lab" x="${R + 10}" y="${l.y.toFixed(1)}" dy="-1">${esc(name)}</text>`);
    out.push(`<text class="lab-v" x="${R + 10}" y="${l.y.toFixed(1)}" dy="12">${esc(endText(l.t))}</text>`);
  }
  if (!state.S.size) out.push(`<text class="empty" x="${(L + R) / 2}" y="${(T + B) / 2}" text-anchor="middle">Nessun dato in questo periodo</text>`);
  out.push('<g id="hover"></g>');
  plot.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(METRICS[state.metric].label)}">${out.join('')}</svg>`;
}

function endText(tag) {
  const s = state.S.get(tag), p = state.byTag.get(tag);
  if (state.metric === 'ranked') return rankedLabel(rankedNow(p), p);
  return valueText(s.pts.at(-1).y);
}

// ─────────── lettura in alto (valori, e quelli sotto il dito) ───────────
function readout(t = null) {
  const sel = (state.sel || []).filter((x) => state.byTag.has(x));
  const when = t == null ? `<b>${esc(RANGE_NAME[state.hours] ?? '')}</b>` : `<b>${esc(dateFmt.format(new Date(t)))}</b>`;
  if (!sel.length) {
    const peek = peekTag && state.byTag.get(peekTag);
    $('readout').innerHTML = `<div class="ro-time">${esc(METRICS[state.metric].label)} · ${when}</div>` + (peek
      ? `<div class="ro-hint"><b>${esc(peek.name)}</b> · ${esc(valueAtText(peekTag, t))} — tocca per evidenziarlo</div>`
      : '<div class="ro-hint">Tocca un giocatore qui sotto, o una linea, per evidenziarlo. Puoi confrontarne fino a 3.</div>');
    return;
  }
  const many = sel.length > 2 ? ' many' : '';
  $('readout').innerHTML = `<div class="ro-time">${esc(METRICS[state.metric].label)} · ${when}</div><div class="ro-items">${sel.map((tag) => {
    const p = state.byTag.get(tag), [big, small, c] = roValues(p, t);
    return `<button class="ro${many}" data-tag="${esc(tag)}" style="--c:${colorOf(p.tag)}" aria-label="Togli ${esc(p.name)}">
      <span class="who"><i></i><b>${esc(p.name)}</b><s>×</s></span><span class="big ${c}">${esc(big)}</span><span class="small">${small}</span></button>`;
  }).join('')}</div>`;
}

function valueAtText(tag, t) {
  const s = state.S.get(tag);
  if (!s) return '—';
  const q = t == null ? s.pts.at(-1) : at(s.pts, t);
  if (!q) return '—';
  if (state.metric === 'ranked') return q.steps == null ? `Lega ${q.lg}` : `L${q.lg} · scalino ${q.steps}${q.exact ? '' : '*'}`;
  return valueText(q.y);
}

// [numero grande, riga piccola, classe colore]
function roValues(p, t) {
  const s = state.S.get(p.tag);
  if (!s) return ['—', 'nessun dato', ''];
  const q = t == null ? s.pts.at(-1) : at(s.pts, t);
  if (!q) return ['—', 'non ancora tracciato', ''];
  const per = t == null ? 'nel periodo' : 'da inizio periodo';
  switch (state.metric) {
    case 'ladder': {
      const abs = isDelta() ? q.abs : q.y, ch = abs - s.base;
      return isDelta() ? [signed(q.y), `${fmt(abs)} coppe`, cls(q.y)] : [fmt(q.y), `<span class="${cls(ch)}">${signed(ch)}</span> ${per}`, ''];
    }
    case 'wins': return [signed(q.y), `vittorie ${per} · ${fmt(q.abs)} totali`, cls(q.y)];
    case 'level': { const ch = q.y - s.base; return [`Liv. ${q.y}`, ch ? `<span class="up">+${ch}</span> ${per}` : `uguale ${per}`, '']; }
    default: {
      if (q.steps == null) return [`Lega ${q.lg}`, 'scalini sconosciuti', ''];
      const res = q.res && t != null && !q.now && !q.edge ? ` · ${q.res === 'win' ? 'vinta' : q.res === 'loss' ? 'persa' : 'pari'}` : '';
      return [`L${q.lg} · ${q.steps}${q.exact ? '' : '*'}`, `${q.w}V ${q.l}S in lega${q.gold ? ' · oro ' + q.gold : ''}${res}`, ''];
    }
  }
}

// ─────────── dito / mouse sul grafico ───────────
function nearestTag(x, y) {
  if (!geo) return null;
  const t = geo.invX(x);
  let best = null, bd = 26;
  for (const [tag, s] of state.S) {
    const q = at(s.pts, t);
    if (!q) continue;
    const d = Math.abs(geo.Y(q.y) - y);
    if (d < bd) { bd = d; best = tag; }
  }
  return best;
}

function hover(x, y) {
  if (!geo) return;
  const g = plot.querySelector('#hover');
  if (!g) return;
  x = Math.min(Math.max(x, geo.L), geo.R);
  const t = geo.invX(x);
  const sel = (state.sel || []).filter((tag) => state.S.has(tag));
  let html = `<line class="cross" x1="${x}" x2="${x}" y1="${geo.T}" y2="${geo.B}"/>`;
  if (!sel.length) {
    const tag = nearestTag(x, y);
    if (tag !== peekTag) { peekTag = tag; draw(); return hover(x, y); }
  }
  for (const tag of sel) {
    const q = at(state.S.get(tag).pts, t);
    if (q) html += `<circle cx="${x}" cy="${geo.Y(q.y).toFixed(1)}" r="4.5" fill="${colorOf(tag)}" stroke="#12151c" stroke-width="2"/>`;
  }
  g.innerHTML = html;
  readout(t);
}
function unhover() {
  const g = plot.querySelector('#hover');
  if (g) g.innerHTML = '';
  if (peekTag) { peekTag = null; draw(); }
  readout();
}

let press = null;
plot.addEventListener('pointerdown', (e) => {
  const r = plot.getBoundingClientRect();
  press = { x: e.clientX, y: e.clientY, t: Date.now(), rx: e.clientX - r.left, ry: e.clientY - r.top };
  if (e.pointerType !== 'mouse') hover(press.rx, press.ry);
});
plot.addEventListener('pointermove', (e) => {
  const r = plot.getBoundingClientRect();
  if (e.pointerType === 'mouse' || press) hover(e.clientX - r.left, e.clientY - r.top);
});
plot.addEventListener('pointerup', (e) => {
  const p = press; press = null;
  if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8 && Date.now() - p.t < 600) {
    const tag = nearestTag(p.rx, p.ry);
    if (tag) { peekTag = null; toggleSel(tag); }
  }
  if (e.pointerType !== 'mouse') setTimeout(unhover, 1200);
});
plot.addEventListener('pointercancel', () => { press = null; unhover(); });
plot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') unhover(); });

// ─────────── selezione ───────────
function toggleSel(tag) {
  const i = state.sel.indexOf(tag);
  if (i >= 0) state.sel.splice(i, 1);
  else { state.sel.push(tag); if (state.sel.length > MAX_SEL) state.sel.shift(); }
  fixSlots(); save();
  draw(); readout(); renderList();
}

// ─────────── lista giocatori ───────────
function sparkPath(s, w, h) {
  if (!s || s.pts.length < 2) return '';
  const ys = s.pts.map((q) => q.y), lo = Math.min(...ys), hi = Math.max(...ys);
  const t0 = s.pts[0].t, t1 = s.pts.at(-1).t;
  const X = (t) => 1 + (t - t0) / (t1 - t0 || 1) * (w - 2);
  const Y = (v) => hi === lo ? h / 2 : h - 2 - (v - lo) / (hi - lo) * (h - 4);
  return stepPath(s.pts, X, Y);
}

function rowValues(p) {
  const d = p.last_data || {}, s = state.S.get(p.tag);
  switch (state.metric) {
    case 'ladder': {
      const now = ladder(d).now, ch = s?.change;
      return isDelta()
        ? [signed(ch), `${fmt(now)}`, cls(ch), true]
        : [fmt(now), ch == null ? '' : signed(ch), cls(ch), false];
    }
    case 'wins': return [signed(s?.change), `${fmt(d.wins)} tot.`, cls(s?.change), true];
    case 'level': return [`${fmt(d.expLevel)}`, s?.change ? `+${s.change}` : '', 'up', false];
    default: {
      const r = rankedNow(p);
      const mine = state.battles.filter((b) => b.tag === p.tag && Date.parse(b.battle_time) >= fromMs());
      const w = mine.filter((b) => b.result === 'win').length, l = mine.filter((b) => b.result === 'loss').length;
      return [rankedLabel(r, p), w + l ? `${w}V ${l}S` : '', '', false];
    }
  }
}

function pips(r) {
  if (!r || r.steps == null) return '';
  const n = Math.max(10, r.steps);
  if (n > 14) return '';
  return `<span class="pips">${Array.from({ length: n }, (_, i) => `<i class="${i < r.steps ? 'on' : ''}${r.gold && i === r.gold - 1 ? ' gold' : ''}"></i>`).join('')}</span>`;
}

function detail(p) {
  const d = p.last_data || {}, lad = ladder(d), r = rankedNow(p);
  const wr = d.wins + d.losses ? Math.round(d.wins * 100 / (d.wins + d.losses)) : null;
  const rk = state.battles.filter((b) => b.tag === p.tag).slice(-10);
  const stat = (k, v) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`;
  return `<div class="detail">
    <div class="stats">
      ${stat('Coppe', fmt(lad.now))}${stat('Record', fmt(lad.best))}${stat('Livello', fmt(d.expLevel))}
      ${stat('Ranked', esc(r ? `L${r.lg} · ${r.steps}${r.exact ? '' : '*'}` : rankedLabel(null, p)) + pips(r))}${stat('Vittorie', wr == null ? '—' : wr + '%')}${stat('Clan', esc(d.clan?.name || '—'))}
    </div>
    ${rk.length ? `<div class="form"><em>Ultime ranked</em>${rk.map((b) => `<span class="${b.result}">${b.result === 'win' ? 'V' : b.result === 'loss' ? 'S' : '='}</span>`).join('')}</div>` : ''}
  </div>`;
}

function renderList() {
  const rows = [...state.players].sort((a, b) => sortValue(b) - sortValue(a));
  const titles = { ladder: isDelta() ? 'Chi sale di più' : 'Classifica coppe', ranked: 'Classifica ranked', wins: 'Vittorie nel periodo', level: 'Livello' };
  $('list-title').textContent = titles[state.metric];
  $('clear').hidden = !state.sel.length;
  $('rows').innerHTML = rows.map((p, i) => {
    const d = p.last_data || {}, sel = state.sel.includes(p.tag);
    const [v, small, c, bigColored] = rowValues(p);
    const r = rankedNow(p);
    const meta = state.metric === 'ranked'
      ? `liv ${fmt(d.expLevel)} · ${fmt(ladder(d).now)} coppe`
      : `liv ${fmt(d.expLevel)} · ${rankedLabel(r, p)} · ${esc(d.clan?.name || 'senza clan')}`;
    return `<button class="row${sel ? ' sel' : ''}" style="--c:${colorOf(p.tag)}" data-tag="${esc(p.tag)}" aria-pressed="${sel}">
      <span class="pos">${i + 1}</span>
      <span class="who"><span class="nm"><i></i><span>${esc(p.name)}</span></span><span class="meta">${meta}</span></span>
      <svg class="spark" viewBox="0 0 64 26" preserveAspectRatio="none"><path vector-effect="non-scaling-stroke" d="${sparkPath(state.S.get(p.tag), 64, 26)}"/></svg>
      <span class="val ${bigColored ? c : ''}">${esc(v)}<small class="${bigColored ? 'muted' : c}">${esc(small)}</small></span>
      ${p.last_error ? `<span class="err">errore API: ${esc(p.last_error)}</span>` : ''}
      ${sel ? detail(p) : ''}
    </button>`;
  }).join('');
}

// ─────────── stagioni ───────────
function renderSeasons() {
  const keys = [...new Set(state.seasons.map((s) => s.season))].sort().reverse().slice(0, 6);
  if (!keys.length) { $('seasons').innerHTML = '<p class="muted">Ancora nessuna stagione salvata.</p>'; return; }
  const name = (k) => new Date(+k.slice(0, 4), +k.slice(4) - 1, 1).toLocaleDateString('it-IT', { month: 'short', year: '2-digit' });
  const ps = state.players.filter((p) => state.seasons.some((s) => s.tag === p.tag));
  $('seasons').innerHTML = `<table><tr><th>Giocatore</th>${keys.map((k) => `<th>${name(k)}</th>`).join('')}</tr>${ps.map((p) =>
    `<tr><td class="nm">${esc(p.name)}</td>${keys.map((k) => {
      const s = state.seasons.find((x) => x.tag === p.tag && x.season === k);
      return `<td>${s ? fmt(s.trophies) + (s.best_trophies > s.trophies ? `<small> max ${fmt(s.best_trophies)}</small>` : '') : '—'}</td>`;
    }).join('')}</tr>`).join('')}</table>`;
}

// ─────────── caricamento ───────────
function setLive(ok, text) {
  $('live').classList.toggle('err', !ok);
  $('live').querySelector('span').textContent = text;
}

function renderAll() {
  document.querySelectorAll('#metrics button').forEach((b) => b.classList.toggle('on', b.dataset.m === state.metric));
  document.querySelectorAll('#ranges button').forEach((b) => b.classList.toggle('on', Number(b.dataset.hours) === state.hours));
  document.querySelectorAll('#mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
  $('mode').hidden = state.metric !== 'ladder';
  // ogni parte si disegna da sola: se una sbaglia, le altre restano su e l'errore si vede
  for (const [name, fn] of [['dati', computeSeries], ['grafico', draw], ['lettura', () => readout()], ['lista', renderList], ['stagioni', renderSeasons]]) {
    try { fn(); } catch (e) { console.error(name, e); setLive(false, `errore ${name}: ${e.message}`); }
  }
}

async function load() {
  $('stage').classList.add('loading');
  try {
    // 30 giorni in più prima del periodo, per sapere il valore di partenza
    const from = state.hours ? new Date(fromMs() - 30 * 864e5).toISOString() : '1970-01-01T00:00:00Z';
    const [players, hist, battles, marks, seasons, resets] = await Promise.all([
      rest('cr_players', '&active=eq.true&order=added_at'),
      rest('cr_snapshots', `&ts=gte.${encodeURIComponent(from)}&order=ts`),
      rest('cr_battles', '&type=eq.pathOfLegend&order=battle_time', true),
      rest('cr_ranked_marks', '&order=at', true),
      rest('cr_seasons', '&order=season', true),
      rest('cr_season_resets', '&order=at', true),
    ]);
    state.players = players.map((p) => ({ ...p, name: p.name || p.tag }));
    state.byTag = new Map(state.players.map((p) => [p.tag, p]));
    state.histBy = new Map();
    for (const r of hist) { if (!state.histBy.has(r.tag)) state.histBy.set(r.tag, []); state.histBy.get(r.tag).push(r); }
    Object.assign(state, { battles, marks, seasons, resets });
    state.ranked = new Map(state.players.map((p) => [p.tag, rankedSeries(p.tag)]));
    if (!Array.isArray(state.sel)) state.sel = state.byTag.has(ME) ? [ME] : state.players.slice(0, 1).map((p) => p.tag);
    state.sel = state.sel.filter((t) => state.byTag.has(t)).slice(-MAX_SEL);
    fixSlots();
    renderAll();
    const last = players.map((p) => p.last_checked).filter(Boolean).sort().at(-1);
    setLive(true, `aggiornato ${ago(last)}`);
  } catch (e) {
    setLive(false, 'errore');
    $('rows').innerHTML = `<p class="err">Errore nel caricare i dati: ${esc(e.message)}</p>`;
  }
  $('stage').classList.remove('loading');
}

// ─────────── eventi ───────────
$('metrics').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.dataset.m === state.metric) return;
  state.metric = b.dataset.m; save(); renderAll();
});
$('ranges').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.hours = Number(b.dataset.hours); save(); renderAll(); load();
});
$('mode').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.dataset.mode === state.mode) return;
  state.mode = b.dataset.mode; save(); renderAll();
});
$('rows').addEventListener('click', (e) => { if (e.target.closest('.detail')) return; const el = e.target.closest('[data-tag]'); if (el) toggleSel(el.dataset.tag); });
$('readout').addEventListener('click', (e) => { const el = e.target.closest('[data-tag]'); if (el) toggleSel(el.dataset.tag); });
$('clear').addEventListener('click', () => { state.sel = []; save(); draw(); readout(); renderList(); });
let rz = null;
new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(draw, 60); }).observe(plot);

if (!Array.isArray(state.sel) && state.sel !== null) state.sel = null;
load();
setInterval(load, 5 * 60 * 1000);
