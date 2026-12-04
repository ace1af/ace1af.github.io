// Tracker Clash Royale: legge giocatori e storico da Supabase (sola lettura) e disegna i grafici.
// progetto Supabase "cela clash tracker" (separato dal sito di musica). La publishable key permette solo di leggere.
const SUPABASE = {
  url: 'https://upylfcisqsjypxlwowrt.supabase.co',
  anonKey: 'sb_publishable_8j3gd2Lt6fGClPSGufuIVg_4g2Y0a03',
};

const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
const db = createClient(SUPABASE.url, SUPABASE.anonKey);

const COLORS = ['#ff5b1f', '#2f5bff', '#12a46b', '#c03cff', '#e0a100', '#ff2d6f', '#00a3c4', '#6b6b66', '#8b4a1c', '#7fbf00', '#1b2a8f', '#ff9ec7'];
// Ranked: l'API dà la lega (1, 2, 3…); i punti compaiono solo nell'ultima lega, altrimenti sono 0
const league = (n) => n ? `Lega ${n}` : '—';
const charts = {};
let players = [];

const fmt = (n) => (n ?? n === 0) ? Number(n).toLocaleString('it-IT') : '—';
const ago = (t) => {
  if (!t) return 'mai';
  const m = Math.round((Date.now() - new Date(t)) / 60000);
  return m < 1 ? 'adesso' : m < 60 ? `${m} min fa` : m < 1440 ? `${Math.round(m / 60)} h fa` : `${Math.round(m / 1440)} g fa`;
};
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

async function loadPlayers() {
  const { data, error } = await db.from('cr_players').select('*').eq('active', true).order('added_at');
  if (error) throw error;
  players = data.map((p, i) => ({ ...p, color: COLORS[i % COLORS.length] }));
}

async function loadHistory(days) {
  const rows = [];
  const from = days ? new Date(Date.now() - days * 864e5).toISOString() : '1970-01-01';
  for (let off = 0; ; off += 1000) {
    const { data, error } = await db.from('cr_snapshots').select('*')
      .gte('ts', from).order('ts').range(off, off + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}

async function loadAll(table, query) {
  const rows = [];
  for (let off = 0; ; off += 1000) {
    const { data, error } = await query(db.from(table).select('*')).range(off, off + 999);
    if (error) { if (error.code === '42P01' || /schema cache/.test(error.message)) return []; throw error; }
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}

// Ranked: l'API dà solo vittoria/sconfitta e lega di ogni partita. Gli scalini sono ricostruiti:
// +1 a vittoria, -1 a sconfitta (mai sotto 0), da 0 quando cambia la lega.
// I "punti fermi" (cr_ranked_marks: calibrazione a mano o inizio stagione) fissano lega e scalino in un momento preciso.
let marks = [];
function rankedSeries(battles, tag) {
  const ev = [
    ...battles.filter((b) => b.tag === tag && b.league).map((b) => ({ t: b.battle_time, b })),
    ...marks.filter((m) => !m.tag || m.tag === tag).map((m) => ({ t: m.at, m })),
  ].sort((a, b) => new Date(a.t) - new Date(b.t));
  const out = [];
  let lg = null, steps = 0, w = 0, l = 0, exact = false;
  for (const e of ev) {
    if (e.m) {
      if (e.m.league) lg = e.m.league;
      steps = e.m.steps; w = 0; l = 0; exact = true;
      if (lg) out.push({ x: e.t, y: lg + Math.min(steps, 9) / 10, lg, steps, w, l, exact, mark: e.m.kind });
      continue;
    }
    const b = e.b;
    if (b.league !== lg) { if (lg !== null) exact = true; lg = b.league; steps = 0; w = 0; l = 0; }
    if (b.result === 'win') { steps++; w++; } else if (b.result === 'loss') { steps = Math.max(0, steps - 1); l++; }
    out.push({ x: b.battle_time, y: lg + Math.min(steps, 9) / 10, lg, steps, w, l, exact, res: b.result, opp: b.opponent });
  }
  return out;
}

function drawRanked(battles, hist, from) {
  const datasets = [];
  for (const p of players) {
    let pts = rankedSeries(battles, p.tag);
    if (!pts.length) {   // nessuna partita ranked salvata: uso la lega dei profili
      pts = hist.filter((r) => r.tag === p.tag && r.pol_league).map((r) => ({ x: r.ts, y: r.pol_league, lg: r.pol_league, steps: null }));
    }
    pts = pts.filter((q) => new Date(q.x) >= from);
    if (pts.length) pts.push({ ...pts.at(-1), x: new Date().toISOString(), now: true });
    datasets.push({ label: p.name || p.tag, data: pts, borderColor: p.color, backgroundColor: p.color, borderWidth: 2, pointRadius: (c) => c.raw?.now ? 0 : 3, stepped: true });
  }
  charts['c-ranked']?.destroy();
  charts['c-ranked'] = new Chart(document.getElementById('c-ranked'), {
    type: 'line', data: { datasets },
    options: {
      maintainAspectRatio: false, animation: false, interaction: { mode: 'nearest', intersect: false },
      scales: {
        x: { type: 'time', grid: { color: css('--line') }, ticks: { color: css('--muted') } },
        y: { grid: { color: css('--line') }, ticks: { color: css('--muted'), stepSize: 1, callback: (v) => Number.isInteger(v) ? league(v) : '' } },
      },
      plugins: {
        legend: { labels: { color: css('--ink') } },
        tooltip: { callbacks: { label: (it) => {
          const r = it.raw;
          const step = r.steps == null ? '' : ` · scalino ${r.steps}${r.exact ? '' : ' (stima)'} · ${r.w}V ${r.l}S`;
          const res = r.mark ? ` · ${r.mark === 'stagione' || r.mark === 'auto' ? 'inizio stagione' : 'calibrato'}` : r.res && !r.now ? ` · ${r.res === 'win' ? 'vinta' : r.res === 'loss' ? 'persa' : 'pari'}${r.opp ? ' vs ' + r.opp : ''}` : '';
          return `${it.dataset.label}: ${league(r.lg)}${step}${res}`;
        } } },
      },
    },
  });
}

function renderRankedTable(battles, from) {
  const el = document.getElementById('ranked-table');
  const rows = players.map((p) => {
    const mine = battles.filter((b) => b.tag === p.tag && new Date(b.battle_time) >= from);
    const w = mine.filter((b) => b.result === 'win').length, l = mine.filter((b) => b.result === 'loss').length;
    const last = mine.slice(-10).map((b) => `<span class="${b.result}">${b.result === 'win' ? 'V' : b.result === 'loss' ? 'S' : '='}</span>`).join('');
    const s = rankedSeries(battles, p.tag).at(-1);
    return { p, w, l, last, s };
  }).filter((r) => r.w + r.l);
  el.innerHTML = rows.length ? `<table><tr><th>Giocatore</th><th>Lega</th><th>Scalino</th><th>V</th><th>S</th><th>%</th><th>Ultime</th></tr>${rows.map((r) =>
    `<tr><td style="color:${r.p.color}">${esc(r.p.name)}</td><td>${league(r.s?.lg)}</td><td>${r.s?.steps ?? '—'}${r.s && !r.s.exact ? '*' : ''}</td><td>${r.w}</td><td>${r.l}</td><td>${Math.round(r.w * 100 / (r.w + r.l))}%</td><td class="form">${r.last}</td></tr>`).join('')}</table>
    <p class="muted note">Gli scalini sono ricostruiti dalle partite (+1 vittoria, −1 sconfitta) partendo da un punto fermo: calibrazione, inizio stagione o cambio di lega. * = stima, manca ancora un punto fermo.</p>`
    : '<p class="muted">Ancora nessuna partita ranked salvata nel periodo scelto.</p>';
}

function renderSeasons(seasons) {
  const el = document.getElementById('seasons');
  const keys = [...new Set(seasons.map((s) => s.season))].sort().reverse().slice(0, 6);
  if (!keys.length) { el.innerHTML = '<p class="muted">Ancora nessuna stagione salvata.</p>'; return; }
  const name = (k) => new Date(+k.slice(0, 4), +k.slice(4) - 1, 1).toLocaleDateString('it-IT', { month: 'short', year: '2-digit' });
  el.innerHTML = `<table><tr><th>Giocatore</th>${keys.map((k) => `<th>${name(k)}</th>`).join('')}</tr>${players.map((p) =>
    `<tr><td style="color:${p.color}">${esc(p.name)}</td>${keys.map((k) => {
      const s = seasons.find((x) => x.tag === p.tag && x.season === k);
      return `<td>${s ? fmt(s.trophies) + (s.best_trophies > s.trophies ? `<small> (max ${fmt(s.best_trophies)})</small>` : '') : '—'}</td>`;
    }).join('')}</tr>`).join('')}</table>`;
}

// coppe ladder vere: sopra 14.000 stanno nel trophy road stagionale (stessa regola di cr_ladder in Supabase)
function ladder(d) {
  const seas = Object.entries(d.progress || {})
    .filter(([k, v]) => k.startsWith('seasonal-trophy-road-') && (v?.bestTrophies || 0) > 0)
    .sort(([a], [b]) => b.localeCompare(a))[0];
  const best = Math.max(d.bestTrophies || 0, ...Object.entries(d.progress || {})
    .filter(([k]) => k.startsWith('seasonal-trophy-road-')).map(([, v]) => v?.bestTrophies || 0));
  return { now: seas ? Math.max(d.trophies || 0, seas[1].trophies) : d.trophies, best: best || null };
}

function renderCards(hist) {
  const el = document.getElementById('cards');
  if (!players.length) { el.innerHTML = '<p class="muted">Nessun giocatore ancora.</p>'; return; }
  el.innerHTML = players.map((p) => {
    const d = p.last_data || {};
    const lad = ladder(d);
    const pol = d.currentPathOfLegendSeasonResult || {};
    const mine = hist.filter((r) => r.tag === p.tag);
    const first = mine[0];
    const delta = first && lad.now != null ? lad.now - first.trophies : null;
    const dl = delta == null ? '' : `<span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : ''}${fmt(delta)}</span>`;
    const wr = d.wins != null && d.losses != null && d.wins + d.losses ? Math.round(d.wins * 100 / (d.wins + d.losses)) + '%' : '—';
    return `<article class="card" style="--c:${p.color}">
      <p class="name">${esc(p.name || p.tag)}</p>
      <div class="meta">${esc(p.tag)} · ${esc(d.clan?.name || 'nessun clan')} · aggiornato ${ago(p.last_checked)}</div>
      <div class="stats">
        <div class="stat"><b>${fmt(lad.now)}</b><small>Trofei ${dl}</small></div>
        <div class="stat"><b>${fmt(lad.best)}</b><small>Record</small></div>
        <div class="stat"><b>${fmt(d.expLevel)}</b><small>Livello</small></div>
        <div class="stat"><b>${esc(league(pol.leagueNumber))}</b><small>Ranked</small></div>
        <div class="stat"><b>${pol.trophies ? fmt(pol.trophies) : esc(league(d.bestPathOfLegendSeasonResult?.leagueNumber))}</b><small>${pol.trophies ? 'Punti ranked' : 'Miglior lega'}</small></div>
        <div class="stat"><b>${wr}</b><small>% vittorie</small></div>
        <div class="stat"><b>${fmt(d.wins)}</b><small>Vittorie</small></div>
        <div class="stat"><b>${fmt(d.threeCrownWins)}</b><small>3 corone</small></div>
        <div class="stat"><b>${esc(d.currentFavouriteCard?.name || '—')}</b><small>Carta preferita</small></div>
      </div>
      ${p.last_error ? `<div class="err">Ultimo errore API: ${esc(p.last_error)}</div>` : ''}
    </article>`;
  }).join('');
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function draw(id, hist, field, { band = false, leagues = false } = {}) {
  const datasets = [];
  for (const p of players) {
    const mine = hist.filter((r) => r.tag === p.tag && r[field] != null);
    // con i dati "solo se cambia" la linea resta piatta fino a ora
    const pts = mine.map((r) => ({ x: r.ts, y: r[field], t: r.pol_trophies }));
    if (pts.length) pts.push({ x: new Date().toISOString(), y: pts.at(-1).y });
    if (band) {
      datasets.push({ label: p.name + ' max', data: mine.map((r) => ({ x: r.ts, y: r.trophies_max ?? r.trophies })), borderWidth: 0, pointRadius: 0, stepped: true, fill: false, hidden: false, _band: true });
      datasets.push({ label: p.name + ' min', data: mine.map((r) => ({ x: r.ts, y: r.trophies_min ?? r.trophies })), borderWidth: 0, pointRadius: 0, stepped: true, fill: '-1', backgroundColor: p.color + '22', _band: true });
    }
    datasets.push({ label: p.name || p.tag, data: pts, borderColor: p.color, backgroundColor: p.color, borderWidth: 2, pointRadius: pts.length < 60 ? 2 : 0, stepped: true });
  }
  charts[id]?.destroy();
  charts[id] = new Chart(document.getElementById(id), {
    type: 'line',
    data: { datasets },
    options: {
      maintainAspectRatio: false, animation: false, interaction: { mode: 'nearest', intersect: false },
      scales: {
        x: { type: 'time', grid: { color: css('--line') }, ticks: { color: css('--muted') } },
        y: { grid: { color: css('--line') }, ticks: leagues
          ? { color: css('--muted'), stepSize: 1, precision: 0, callback: (v) => league(v) }
          : { color: css('--muted') } },
      },
      plugins: {
        legend: { labels: { color: css('--ink'), filter: (it, d) => !d.datasets[it.datasetIndex]._band } },
        tooltip: { filter: (it) => !it.dataset._band, callbacks: leagues ? { label: (it) => `${it.dataset.label}: ${league(it.raw.y)}${it.raw.t ? ' · ' + fmt(it.raw.t) + ' punti' : ''}` } : {} },
      },
    },
  });
}

async function refresh(days) {
  try {
    await loadPlayers();
    const hist = await loadHistory(days);
    renderCards(hist);
    draw('c-ladder', hist, 'trophies', { band: true });
    const from = days ? new Date(Date.now() - days * 864e5) : new Date(0);
    const battles = await loadAll('cr_battles', (q) => q.eq('type', 'pathOfLegend').order('battle_time'));
    marks = await loadAll('cr_ranked_marks', (q) => q.order('at'));
    drawRanked(battles, hist, from);
    renderRankedTable(battles, from);
    renderSeasons(await loadAll('cr_seasons', (q) => q.order('season')));
    draw('c-level', hist, 'exp_level');
    draw('c-wins', hist, 'wins');
  } catch (e) {
    document.getElementById('cards').innerHTML = `<p class="err">Errore nel caricare i dati: ${esc(e.message)}</p>`;
  }
}

let days = 7;
document.getElementById('ranges').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  document.querySelectorAll('#ranges button').forEach((x) => x.classList.toggle('on', x === b));
  days = Number(b.dataset.days); refresh(days);
});
refresh(days);
setInterval(() => refresh(days), 5 * 60 * 1000);
