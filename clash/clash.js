// Tracker Clash Royale: legge da Supabase (sola lettura, API REST) e disegna un grafico principale interattivo.
// Progetto Supabase "cela clash tracker" (separato dal sito di musica). La publishable key permette solo di leggere.
const SUPABASE = {
  url: 'https://upylfcisqsjypxlwowrt.supabase.co',
  anonKey: 'sb_publishable_8j3gd2Lt6fGClPSGufuIVg_4g2Y0a03',
};

const COLORS = ['#ff6a2b', '#4d7cff', '#22c58b', '#c06bff', '#ffc83d', '#ff3d7f', '#22c3e6', '#a3e635',
  '#ff9e6b', '#8fa2ff', '#f472b6', '#2dd4bf', '#fbbf24', '#e879f9', '#94a3b8', '#fb7185'];
const METRICS = {
  ladder: { label: 'Trofei ladder' },
  ranked: { label: 'Ranked' },
  level:  { label: 'Livello' },
  wins:   { label: 'Vittorie totali' },
};

const state = {
  metric: localStorage.getItem('clash-metric') || 'ladder',
  hours: Number(localStorage.getItem('clash-hours') ?? 168),
  hidden: new Set(JSON.parse(localStorage.getItem('clash-hidden') || '[]')),
  players: [], hist: [], battles: [], marks: [], seasons: [], resets: [],
};
let chart = null;

// ─────────── utilità ───────────
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n ?? n === 0) ? Number(n).toLocaleString('it-IT') : '—';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const league = (n) => n ? `Lega ${n}` : '—';
const ago = (t) => {
  if (!t) return 'mai';
  const m = Math.round((Date.now() - new Date(t)) / 60000);
  return m < 1 ? 'adesso' : m < 60 ? `${m} min fa` : m < 1440 ? `${Math.round(m / 60)} h fa` : `${Math.round(m / 1440)} g fa`;
};
const fromDate = () => state.hours ? new Date(Date.now() - state.hours * 36e5) : new Date(0);
const save = () => {
  localStorage.setItem('clash-metric', state.metric);
  localStorage.setItem('clash-hours', state.hours);
  localStorage.setItem('clash-hidden', JSON.stringify([...state.hidden]));
};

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
const seasonKey = () => state.resets.filter((r) => new Date(r.at) <= new Date()).at(-1)?.season_key || null;

// coppe ladder vere: sopra 14.000 stanno nel trophy road stagionale (stessa regola di cr_ladder in Supabase).
// Dopo un reset vale la stagione nuova anche se il giocatore non ci ha ancora giocato (= 14.000).
function ladder(d = {}) {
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
  const ev = [
    ...state.battles.filter((b) => b.tag === tag && b.league).map((b) => ({ t: b.battle_time, b })),
    ...state.marks.filter((m) => !m.tag || m.tag === tag).map((m) => ({ t: m.at, m })),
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

// valore attuale di un giocatore per la metrica scelta (per chip e classifica)
function current(p, metric = state.metric) {
  const d = p.last_data || {};
  if (metric === 'ladder') return ladder(d).now;
  if (metric === 'level') return d.expLevel;
  if (metric === 'wins') return d.wins;
  const r = rankedSeries(p.tag).at(-1);
  return r ? r.lg + r.steps / 100 : d.currentPathOfLegendSeasonResult?.leagueNumber || null;
}
function currentLabel(p) {
  if (state.metric !== 'ranked') return fmt(current(p));
  const r = rankedSeries(p.tag).at(-1);
  if (r) return `L${r.lg} · ${r.steps}${r.exact ? '' : '*'}`;
  const lg = p.last_data?.currentPathOfLegendSeasonResult?.leagueNumber;
  return lg ? `L${lg}` : '—';
}

// ─────────── grafico ───────────
function series(p) {
  const from = fromDate();
  const nowIso = new Date().toISOString();
  const mine = state.hist.filter((r) => r.tag === p.tag);
  const extend = (pts) => (pts.length ? [...pts, { ...pts.at(-1), x: nowIso, now: true }] : pts);
  const field = { ladder: 'trophies', level: 'exp_level', wins: 'wins' }[state.metric];
  if (state.metric === 'ranked') {
    let pts = rankedSeries(p.tag);
    if (!pts.length) pts = mine.filter((r) => r.pol_league).map((r) => ({ x: r.ts, y: r.pol_league, lg: r.pol_league, steps: null }));
    // tieni l'ultimo punto prima del periodo, così la linea parte dal bordo sinistro
    const before = pts.filter((q) => new Date(q.x) < from).at(-1);
    pts = pts.filter((q) => new Date(q.x) >= from);
    if (before) pts.unshift({ ...before, x: from.toISOString(), edge: true });
    return { main: extend(pts) };
  }
  const all = mine.filter((r) => r[field] != null);
  // l'ultimo dato prima del periodo fa da punto di partenza (i dati si salvano solo quando cambiano)
  const before = all.filter((r) => new Date(r.ts) < from).at(-1);
  const rows = all.filter((r) => new Date(r.ts) >= from);
  const pts = rows.map((r) => ({ x: r.ts, y: r[field] }));
  if (before) pts.unshift({ x: from.toISOString(), y: before[field], edge: true });
  const main = extend(pts);
  if (state.metric !== 'ladder' || !rows.some((r) => r.trophies_min !== r.trophies_max)) return { main };
  return {
    main,
    max: rows.map((r) => ({ x: r.ts, y: r.trophies_max ?? r.trophies })),
    min: rows.map((r) => ({ x: r.ts, y: r.trophies_min ?? r.trophies })),
  };
}

// etichetta con il nome alla fine di ogni linea (quando i giocatori visibili sono pochi)
const endLabels = {
  id: 'endLabels',
  afterDatasetsDraw(c) {
    const vis = c.data.datasets.filter((d, i) => !d._band && c.isDatasetVisible(i));
    if (!vis.length || vis.length > 8) return;
    const { ctx, chartArea } = c;
    const placed = [];
    ctx.save();
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    c.data.datasets.forEach((d, i) => {
      if (d._band || !c.isDatasetVisible(i)) return;
      const pt = c.getDatasetMeta(i).data.at(-1);
      if (!pt) return;
      let y = Math.min(Math.max(pt.y, chartArea.top + 6), chartArea.bottom - 6);
      while (placed.some((py) => Math.abs(py - y) < 13)) y += 13;
      placed.push(y);
      ctx.fillStyle = d.borderColor;
      ctx.fillText(d.label, chartArea.right + 8, y);
    });
    ctx.restore();
  },
};

// linea verticale che segue il dito / il mouse
const crosshair = {
  id: 'crosshair',
  afterDraw(c) {
    const a = c.tooltip?.getActiveElements?.()[0];
    if (!a) return;
    const { ctx, chartArea } = c;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.18)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(a.element.x, chartArea.top);
    ctx.lineTo(a.element.x, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

function tooltipLabel(it) {
  const r = it.raw;
  if (state.metric !== 'ranked') return ` ${it.dataset.label}: ${fmt(r.y)}`;
  const step = r.steps == null ? '' : ` · scalino ${r.steps}${r.exact ? '' : ' (stima)'}${r.gold ? ' · oro ' + r.gold : ''} · ${r.w}V ${r.l}S`;
  const what = r.mark ? ` · ${r.mark === 'manuale' ? 'calibrato' : 'inizio stagione'}`
    : r.res && !r.now && !r.edge ? ` · ${r.res === 'win' ? 'vinta' : r.res === 'loss' ? 'persa' : 'pari'}${r.opp ? ' vs ' + r.opp : ''}` : '';
  return ` ${it.dataset.label}: ${league(r.lg)}${step}${what}`;
}

function drawChart() {
  const datasets = [];
  for (const p of state.players) {
    const s = series(p);
    const hidden = state.hidden.has(p.tag);
    if (s.max) {
      datasets.push({ label: p.name, _tag: p.tag, _band: true, data: s.max, hidden, borderWidth: 0, pointRadius: 0, stepped: true, fill: false });
      datasets.push({ label: p.name, _tag: p.tag, _band: true, data: s.min, hidden, borderWidth: 0, pointRadius: 0, stepped: true, fill: '-1', backgroundColor: p.color + '26' });
    }
    datasets.push({
      label: p.name || p.tag, _tag: p.tag, data: s.main, hidden,
      borderColor: p.color, backgroundColor: p.color, borderWidth: 2.4, stepped: true,
      pointRadius: (c) => (c.raw?.now || c.raw?.edge ? 0 : state.metric === 'ranked' ? 2.5 : 0),
      pointHoverRadius: 5, pointBackgroundColor: p.color, pointBorderWidth: 0,
    });
  }
  applyFill(datasets);

  const visible = datasets.filter((d) => !d._band && !d.hidden).length;
  const labels = visible && visible <= 8;
  const yTicks = state.metric === 'ranked'
    ? { stepSize: 1, callback: (v) => (Number.isInteger(v) ? league(v) : '') }
    : { callback: (v) => fmt(v) };

  if (chart) chart.destroy();
  chart = new Chart($('chart'), {
    type: 'line',
    data: { datasets },
    plugins: [glow, endLabels, crosshair],
    options: {
      maintainAspectRatio: false, animation: { duration: 350 },
      layout: { padding: { right: labels ? 86 : 4, top: 6 } },
      interaction: { mode: 'nearest', intersect: false },
      scales: {
        x: {
          type: 'time',
          time: { tooltipFormat: 'dd/MM HH:mm', displayFormats: { minute: 'HH:mm', hour: 'HH:mm', day: 'dd/MM', week: 'dd/MM', month: 'MM/yy', quarter: 'MM/yy', year: 'yyyy' } },
          grid: { color: 'rgba(255,255,255,.04)' }, border: { display: false },
          ticks: { color: '#5a5f6d', maxRotation: 0, autoSkipPadding: 18, font: { family: 'Space Mono', size: 10 } },
          min: state.hours ? fromDate() : undefined, max: new Date(),
        },
        y: {
          grace: '6%', position: 'left', grid: { color: 'rgba(255,255,255,.05)' }, border: { display: false },
          ticks: { color: '#8b8f9c', font: { family: 'Space Mono', size: 10 }, ...yTicks },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (it) => !it.dataset._band,
          backgroundColor: 'rgba(18,21,29,.96)', borderColor: '#2c3242', borderWidth: 1, padding: 10, cornerRadius: 10,
          titleFont: { family: 'Space Mono', size: 11 }, bodyFont: { family: 'Inter', size: 12, weight: '600' },
          usePointStyle: true, boxPadding: 4,
          callbacks: { label: tooltipLabel },
        },
      },
    },
  });
  $('empty').hidden = visible > 0;
}

// con pochi giocatori visibili le linee diventano più spesse e "luminose": il grafico si riscala da solo sui visibili
function applyFill(datasets) {
  const vis = datasets.filter((d) => !d._band && !d.hidden).length;
  for (const d of datasets) if (!d._band) d.borderWidth = vis === 1 ? 3.2 : vis <= 3 ? 2.8 : 2.2;
}
const glow = {
  id: 'glow',
  beforeDatasetDraw(c, { index }) {
    const d = c.data.datasets[index];
    c.ctx.save();
    if (d._band) return;
    const vis = c.data.datasets.filter((x, i) => !x._band && c.isDatasetVisible(i)).length;
    c.ctx.shadowColor = d.borderColor;
    c.ctx.shadowBlur = vis <= 3 ? 14 : 6;
  },
  afterDatasetDraw(c) { c.ctx.restore(); },
};

// mostra / nasconde senza ridisegnare tutto: Chart.js ricalcola la scala sui soli visibili
function toggle(tag, solo = false) {
  if (solo) {
    const onlyThis = state.players.every((p) => (p.tag === tag) !== state.hidden.has(p.tag));
    state.hidden = onlyThis ? new Set() : new Set(state.players.map((p) => p.tag).filter((t) => t !== tag));
  } else if (state.hidden.has(tag)) state.hidden.delete(tag);
  else state.hidden.add(tag);
  save();
  if (chart) {
    chart.data.datasets.forEach((d, i) => chart.setDatasetVisibility(i, !state.hidden.has(d._tag)));
    chart.data.datasets.forEach((d) => { d.hidden = state.hidden.has(d._tag); });
    applyFill(chart.data.datasets);
    const visible = chart.data.datasets.filter((d) => !d._band && !d.hidden).length;
    chart.options.layout.padding.right = visible && visible <= 8 ? 86 : 4;
    $('empty').hidden = visible > 0;
    chart.update();
  }
  renderChips();
  renderBoard();
}

// ─────────── chip (legenda) ───────────
function renderChips() {
  const sorted = [...state.players].sort((a, b) => (current(b) ?? -1) - (current(a) ?? -1));
  $('chips').innerHTML = sorted.map((p) => `
    <button class="chip ${state.hidden.has(p.tag) ? 'off' : ''}" style="--c:${p.color}" data-tag="${esc(p.tag)}" title="${esc(p.tag)}">
      <i></i>${esc(p.name || p.tag)} <b>${esc(currentLabel(p))}</b>
    </button>`).join('');
}

// tocco = mostra/nascondi, doppio tocco = solo lui
function bindToggles(container) {
  let timer = null, lastTag = null;
  container.addEventListener('click', (e) => {
    const el = e.target.closest('[data-tag]');
    if (!el) return;
    const tag = el.dataset.tag;
    if (timer && lastTag === tag) { clearTimeout(timer); timer = null; toggle(tag, true); return; }
    lastTag = tag;
    timer = setTimeout(() => { timer = null; toggle(tag); }, 230);
  });
}

// ─────────── classifica ───────────
function renderBoard() {
  const from = fromDate();
  const rows = state.players.map((p) => {
    const d = p.last_data || {};
    const lad = ladder(d);
    const mine = state.hist.filter((r) => r.tag === p.tag);
    const first = mine.filter((r) => new Date(r.ts) < from).at(-1) || mine.find((r) => new Date(r.ts) >= from);
    const delta = first && lad.now != null ? lad.now - first.trophies : null;
    const r = rankedSeries(p.tag).at(-1);
    const lg = r?.lg || d.currentPathOfLegendSeasonResult?.leagueNumber;
    const wr = d.wins + d.losses ? Math.round(d.wins * 100 / (d.wins + d.losses)) : null;
    return { p, d, lad, delta, r, lg, wr };
  }).sort((a, b) => (b.lad.now ?? -1) - (a.lad.now ?? -1));

  $('board').innerHTML = rows.map((x, i) => {
    const dl = x.delta == null ? '' : x.delta > 0 ? `<span class="up">▲ ${fmt(x.delta)}</span>` : x.delta < 0 ? `<span class="down">▼ ${fmt(-x.delta)}</span>` : '<span class="flat">=</span>';
    const ranked = x.lg ? `L${x.lg}${x.r ? ' · ' + x.r.steps + (x.r.exact ? '' : '*') : ''}` : 'no ranked';
    return `<button class="row ${state.hidden.has(x.p.tag) ? 'off' : ''}" style="--c:${x.p.color}" data-tag="${esc(x.p.tag)}">
      <span class="pos">${i + 1}</span>
      <span class="nm">${esc(x.p.name || x.p.tag)}</span>
      <span class="tr">${fmt(x.lad.now)}</span>
      <span class="meta">liv ${fmt(x.d.expLevel)} · ${ranked} · ${x.wr ?? '—'}% · ${esc(x.d.clan?.name || 'senza clan')}</span>
      <span class="dl">${dl}</span>
      ${x.p.last_error ? `<span class="err-row">errore API: ${esc(x.p.last_error)}</span>` : ''}
    </button>`;
  }).join('');
}

// ─────────── tabelle ───────────
function renderRankedTable() {
  const from = fromDate();
  const rows = state.players.map((p) => {
    const mine = state.battles.filter((b) => b.tag === p.tag && new Date(b.battle_time) >= from);
    const w = mine.filter((b) => b.result === 'win').length, l = mine.filter((b) => b.result === 'loss').length;
    const last = mine.slice(-10).map((b) => `<span class="${b.result}">${b.result === 'win' ? 'V' : b.result === 'loss' ? 'S' : '='}</span>`).join('');
    return { p, w, l, last, s: rankedSeries(p.tag).at(-1) };
  }).filter((r) => r.w + r.l || r.s).sort((a, b) => (b.s?.y ?? 0) - (a.s?.y ?? 0));
  $('ranked-table').innerHTML = rows.length ? `<table><tr><th>Giocatore</th><th>Lega</th><th>Scalino</th><th>V</th><th>S</th><th>%</th><th>Ultime</th></tr>${rows.map((r) =>
    `<tr><td class="nm" style="color:${r.p.color}">${esc(r.p.name)}</td><td>${league(r.s?.lg)}</td><td>${r.s?.steps ?? '—'}${r.s && !r.s.exact ? '*' : ''}</td><td>${r.w}</td><td>${r.l}</td><td>${r.w + r.l ? Math.round(r.w * 100 / (r.w + r.l)) + '%' : '—'}</td><td class="form">${r.last}</td></tr>`).join('')}</table>
    <p class="note">Scalini ricostruiti dalle partite (+1 vittoria, −1 sconfitta) a partire da calibrazione, inizio stagione o cambio di lega. * = stima. V/S nel periodo scelto.</p>`
    : '<p class="muted">Ancora nessuna partita ranked salvata.</p>';
}

function renderSeasons() {
  const keys = [...new Set(state.seasons.map((s) => s.season))].sort().reverse().slice(0, 6);
  if (!keys.length) { $('seasons').innerHTML = '<p class="muted">Ancora nessuna stagione salvata.</p>'; return; }
  const name = (k) => new Date(+k.slice(0, 4), +k.slice(4) - 1, 1).toLocaleDateString('it-IT', { month: 'short', year: '2-digit' });
  const ps = state.players.filter((p) => state.seasons.some((s) => s.tag === p.tag));
  $('seasons').innerHTML = `<table><tr><th>Giocatore</th>${keys.map((k) => `<th>${name(k)}</th>`).join('')}</tr>${ps.map((p) =>
    `<tr><td class="nm" style="color:${p.color}">${esc(p.name)}</td>${keys.map((k) => {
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
  drawChart();
  renderChips();
  renderBoard();
  renderRankedTable();
  renderSeasons();
}

async function load() {
  try {
    // 30 giorni in più prima del periodo, per sapere il valore di partenza
    const from = state.hours ? new Date(fromDate() - 30 * 864e5).toISOString() : '1970-01-01T00:00:00Z';
    const [players, hist, battles, marks, seasons, resets] = await Promise.all([
      rest('cr_players', '&active=eq.true&order=added_at'),
      rest('cr_snapshots', `&ts=gte.${encodeURIComponent(from)}&order=ts`),
      rest('cr_battles', '&type=eq.pathOfLegend&order=battle_time', true),
      rest('cr_ranked_marks', '&order=at', true),
      rest('cr_seasons', '&order=season', true),
      rest('cr_season_resets', '&order=at', true),
    ]);
    state.players = players.map((p, i) => ({ ...p, name: p.name || p.tag, color: COLORS[i % COLORS.length] }));
    Object.assign(state, { hist, battles, marks, seasons, resets });
    renderAll();
    const last = players.map((p) => p.last_checked).filter(Boolean).sort().at(-1);
    setLive(true, `aggiornato ${ago(last)}`);
  } catch (e) {
    setLive(false, 'errore');
    $('board').innerHTML = `<p class="err-row">Errore nel caricare i dati: ${esc(e.message)}</p>`;
  }
}

// ─────────── eventi ───────────
$('metrics').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.dataset.m === state.metric) return;
  state.metric = b.dataset.m; save(); renderAll();
});
$('ranges').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.hours = Number(b.dataset.hours); save(); load();
});
$('all').addEventListener('click', () => { state.hidden = new Set(); save(); renderAll(); });
$('none').addEventListener('click', () => { state.hidden = new Set(state.players.map((p) => p.tag)); save(); renderAll(); });
bindToggles($('chips'));
bindToggles($('board'));

if (!METRICS[state.metric]) state.metric = 'ladder';
load();
setInterval(load, 5 * 60 * 1000);
