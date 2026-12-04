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

function renderCards(hist) {
  const el = document.getElementById('cards');
  if (!players.length) { el.innerHTML = '<p class="muted">Nessun giocatore ancora.</p>'; return; }
  el.innerHTML = players.map((p) => {
    const d = p.last_data || {};
    const pol = d.currentPathOfLegendSeasonResult || {};
    const mine = hist.filter((r) => r.tag === p.tag);
    const first = mine[0];
    const delta = first && d.trophies != null ? d.trophies - first.trophies : null;
    const dl = delta == null ? '' : `<span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : ''}${fmt(delta)}</span>`;
    const wr = d.wins != null && d.losses != null && d.wins + d.losses ? Math.round(d.wins * 100 / (d.wins + d.losses)) + '%' : '—';
    return `<article class="card" style="--c:${p.color}">
      <p class="name">${esc(p.name || p.tag)}</p>
      <div class="meta">${esc(p.tag)} · ${esc(d.clan?.name || 'nessun clan')} · aggiornato ${ago(p.last_checked)}</div>
      <div class="stats">
        <div class="stat"><b>${fmt(d.trophies)}</b><small>Trofei ${dl}</small></div>
        <div class="stat"><b>${fmt(d.bestTrophies)}</b><small>Record</small></div>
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
    draw('c-ranked', hist, 'pol_league', { leagues: true });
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
