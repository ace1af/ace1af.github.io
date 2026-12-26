import { SITE, FEATURED, src, fmt, loadTracks, fromRow } from './tracks.js';
import { LiquidSphere } from './sphere.js';
import * as backend from './backend.js';
import { split, runIntro, initFx } from './fx.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const pad = (n, l = 2) => String(n).padStart(l, '0');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ───────────── tema chiaro / scuro ───────────── */
const root = document.documentElement;
const themeLabel = () => $$('[data-theme-label]').forEach((el) => (el.textContent = root.dataset.theme === 'dark' ? 'DARK' : 'LIGHT'));
themeLabel();
$$('[data-action="theme"]').forEach((b) => b.addEventListener('click', (e) => {
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  const apply = () => {
    root.dataset.theme = next;
    themeLabel();
    window.dispatchEvent(new CustomEvent('themechange', { detail: next }));
  };
  try { localStorage.setItem('theme', next); } catch (err) { /* modalità privata */ }
  root.style.setProperty('--vt-x', `${e.clientX}px`);
  root.style.setProperty('--vt-y', `${e.clientY}px`);
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(apply);
  else apply();
}));

/* ───────────── stato ───────────── */
let ALL = await loadTracks();               // tutti i brani: da data/tracks.json, poi dal database se c'è
const REPO = ALL.filter((t) => t.repo);     // brani aggiunti dal repository: compaiono anche se il database non li ha ancora
const state = {
  session: null,                            // utente collegato (Supabase)
  admin: false,
  vis: new Map(),                           // id → visible (false = nascosto)
  avg: new Map(),                           // id → { avg, votes }
  mine: new Map(),                          // id → stelle date da me
  cms: false,                               // true = tabelle dell'aggiornamento 002 presenti (upload, ordine, card)
  featured: [],                             // card in evidenza salvate dall'admin
};
const isVisible = (id) => state.vis.get(id) !== false;
let TRACKS = ALL.slice();                   // brani mostrati: tutti per l'admin, solo i visibili per gli altri
let byId = {};

/* ───────────── testi fissi dalla configurazione ───────────── */
split($('#email'), SITE.email.toUpperCase());
$('#email').href = `mailto:${SITE.email}`;
$('#social-links').innerHTML = SITE.links.map((l) => `<a href="${l.href}" target="_blank" rel="noopener">${l.label}</a>`).join('');
$('#contact-links').innerHTML = SITE.links.slice(0, 3).map((l, i) => `
  <div><span class="micro muted">${['ASCOLTA_SU', 'SEGUIMI', 'STREAMING'][i]}</span><a href="${l.href}" target="_blank" rel="noopener">${l.label} ↗</a></div>`).join('')
  + `<div><span class="micro muted">STATO</span><span class="ok">DISPONIBILE</span></div>`;

/* ───────────── stelline ───────────── */
function starsHTML(id) {
  if (!backend.enabled) return '';
  const r = state.avg.get(id);
  const mine = state.mine.get(id);
  const shown = mine ?? (r ? Math.round(r.avg) : 0);
  const label = r ? `${r.avg.toFixed(1)}<i>·${r.votes}</i>` : '—';
  const title = mine ? `Il tuo voto: ${mine}. Clicca di nuovo la stessa stella per toglierlo.` : state.session ? 'Vota questo brano' : 'Accedi per votare';
  return `<div class="stars${mine ? ' mine' : ''}" data-rate="${id}" title="${title}">`
    + [1, 2, 3, 4, 5].map((n) => `<button data-star="${n}" class="${n <= shown ? 'f' : ''}" aria-label="${n} stell${n === 1 ? 'a' : 'e'}">★</button>`).join('')
    + `<span class="avg">${label}</span></div>`;
}
const refreshStars = (id) => $$(`.stars[data-rate="${id}"]`).forEach((el) => { el.outerHTML = starsHTML(id); });

/* ───────────── audio ───────────── */
const audio = new Audio();
audio.preload = 'metadata';
audio.crossOrigin = 'anonymous';   // necessario per analizzare (sfera) gli mp3 caricati sullo storage di Supabase
let ctx, analyser, freq, bassAn, bassBuf, current = -1;
let hero, mini;
// la mini sfera vive nella card "chrome": si crea la prima volta che quella card esiste
function ensureMini() {
  if (mini || !hero || !miniCanvas.isConnected) return;
  try { mini = new LiquidSphere(miniCanvas, { seed: 7.3, detail: 110, scale: 1.35, dark: true }); } catch (err) { /* niente WebGL */ }
}

/* ───────────── disegno di tutte le parti che dipendono dai brani ───────────── */
const miniCanvas = document.createElement('canvas');
miniCanvas.id = 'mini-sphere';

// descrizioni delle card: testo semplice, *parole tra asterischi* = evidenziate, a capo = a capo
const md = (txt) => esc(txt).replace(/\*([^*\n]+)\*/g, '<em>$1</em>').replace(/\n/g, '<br>');

const STYLE_CLASS = { paper: '', chrome: 'media', black: 'black', orange: 'orange', lines: 'ver' };
function cardHTML(c) {
  const t = byId[c.id];
  const label = (c.title || t.title).toUpperCase();
  const words = label.split(/[ _]/).filter(Boolean);
  const title = words.length > 1 ? `${esc(words.slice(0, -1).join('_'))}_<br>${esc(words.at(-1))}` : esc(label);
  const r = state.avg.get(t.id);
  const desc = c.html ?? (r ? `<em>${r.avg.toFixed(1)} ★</em> su ${r.votes} vot${r.votes === 1 ? 'o' : 'i'}. ${t.tags[0]} del ${t.year}.` : `${t.tags[0]} · ${t.year}. Premi play per ascoltarlo.`);
  const extra = {
    paper: `<button class="mini-btn" data-play="${t.id}">PLAY_TRK_${pad(t.n)}</button>`,
    chrome: '<div class="media-box"></div>',
    black: '<div class="avail"><span class="star">✱</span> DISPONIBILE_ORA</div>',
    orange: `<div class="big-rate"><b>${r ? r.avg.toFixed(1) : '✱'}</b><span>${r ? `★ · ${r.votes} VOT${r.votes === 1 ? 'O' : 'I'}` : 'NUOVA_USCITA'}</span></div>`,
    lines: `<div class="ver-row"><span class="micro">VER: ${t.year}.DEMO</span><span class="verbar"><i></i></span></div>`,
  }[c.style] || '';
  return `
    <article class="card ${STYLE_CLASS[c.style] ?? ''}${isVisible(t.id) ? '' : ' is-hidden'}" data-slot="${c.slot}" data-style="${c.style}" data-track="${t.id}">
      <header>
        <h3>${title}</h3>
        <button class="round" data-play="${t.id}" aria-label="Riproduci ${esc(t.title)}">${c.style === 'black' ? '↗' : '▶'}</button>
      </header>
      <p class="desc">${desc}</p>
      <div class="tags">${[t.year, ...t.tags].map((x) => `<span>${x}</span>`).join('')}<span data-dur-of="${t.id}">${fmt(t.dur)}</span></div>
      ${extra}
      ${state.admin && state.cms ? `<button class="card-edit" data-edit-card="${c.slot}">✎ MODIFICA</button>` : ''}
    </article>`;
}

function render() {
  const currentId = TRACKS[current]?.id;
  TRACKS = state.admin ? ALL.slice() : ALL.filter((t) => isVisible(t.id));
  byId = Object.fromEntries(TRACKS.map((t, i) => [t.id, { ...t, n: i + 1 }]));
  current = currentId ? TRACKS.findIndex((t) => t.id === currentId) : -1;

  // statistiche e testi con {brani} {primo} {ultimo}
  const years = TRACKS.map((t) => t.year).filter(Boolean);
  const firstYear = years.length ? Math.min(...years) : '—', lastYear = years.length ? Math.max(...years) : '—';
  $$('[data-stat="years"]').forEach((el) => (el.textContent = firstYear === lastYear ? firstYear : `${firstYear}—${lastYear}`));
  $$('[data-stat="first"]').forEach((el) => (el.textContent = firstYear));
  $$('[data-stat="last"]').forEach((el) => (el.textContent = lastYear));
  $$('[data-stat="count"]').forEach((el) => (el.textContent = pad(TRACKS.length, 3)));
  const fill = (txt) => String(txt).replace(/\{brani\}/g, TRACKS.length).replace(/\{primo\}/g, firstYear).replace(/\{ultimo\}/g, lastYear);
  $$('[data-site]').forEach((el) => { const txt = fill(SITE[el.dataset.site]); if (el.hasAttribute('data-split')) split(el, txt); else el.textContent = txt; });
  $('#np-num').textContent = `TRK_${current < 0 ? '--' : pad(current + 1)}/${pad(TRACKS.length)}`;

  // griglia brani (schermata 2)
  $('#skills').innerHTML = TRACKS.slice(0, 10).map((t, i) => `
    <button class="cell${isVisible(t.id) ? '' : ' is-hidden'}" data-play="${t.id}" style="--i:${i}">
      <span class="num c${i % 4}">${pad(i + 1)}</span>
      <span class="cell-title">${esc(t.title.toUpperCase())}</span>
      <span class="cell-meta">${t.year} · <span data-dur-of="${t.id}">${fmt(t.dur)}</span></span>
    </button>`).join('');

  // in evidenza: 4 posti. Per ognuno: la card salvata dall'admin, altrimenti scelte in tracks.js,
  // poi i più votati, poi i più recenti.
  const visibleIds = new Set(TRACKS.filter((t) => isVisible(t.id)).map((t) => t.id));
  const saved = new Map(state.featured.filter((f) => f.track_id && byId[f.track_id] && (visibleIds.has(f.track_id) || state.admin)).map((f) => [f.slot, f]));
  const used = new Set([...saved.values()].map((f) => f.track_id));
  const pool = [
    ...FEATURED.filter((f) => visibleIds.has(f.id)).map((f) => ({ id: f.id, html: f.desc })),
    ...TRACKS.filter((t) => visibleIds.has(t.id) && state.avg.get(t.id))
      .sort((a, b) => state.avg.get(b.id).avg - state.avg.get(a.id).avg || state.avg.get(b.id).votes - state.avg.get(a.id).votes)
      .map((t) => ({ id: t.id })),
    ...TRACKS.filter((t) => visibleIds.has(t.id)).map((t) => ({ id: t.id })),
  ].filter((f) => !used.has(f.id) && (used.add(f.id), true));
  const DEFAULT_STYLE = ['paper', 'chrome', 'black', 'lines'];
  const cards = [1, 2, 3, 4].map((slot) => {
    const f = saved.get(slot);
    if (f) return { slot, id: f.track_id, title: f.title, html: f.description != null ? md(f.description) : null, style: f.style || DEFAULT_STYLE[slot - 1], saved: true };
    const auto = pool.shift();
    return auto && { slot, id: auto.id, html: auto.html, style: DEFAULT_STYLE[slot - 1] };
  }).filter(Boolean);
  $('#projects').innerHTML = cards.map(cardHTML).join('');
  $$('#projects .card').forEach((c, k) => c.style.setProperty('--i', k));
  $$('#projects .media-box').forEach((box, k) => { if (k === 0) box.append(miniCanvas); else box.classList.add('static'); });
  ensureMini();

  // tracklist (schermata 3)
  const hiddenCount = ALL.filter((t) => !isVisible(t.id)).length;
  $('#admin-bar').hidden = !state.admin;
  $('#admin-bar').innerHTML = `<b>✱ ADMIN</b><span class="ab-info">${ALL.length - hiddenCount}/${ALL.length} VISIBILI · ${hiddenCount} NASCOST${hiddenCount === 1 ? 'O' : 'I'}${state.cms ? ' · TRASCINA ⠿ PER RIORDINARE' : ''}</span>`
    + (!state.admin ? '' : state.cms ? '<button class="ab-btn" data-upload>+ CARICA BRANI</button>' : '<span class="ab-warn">LANCIA supabase/002_admin.sql PER ATTIVARE UPLOAD, ORDINE E CARD</span>');
  document.body.classList.toggle('cms', state.admin && state.cms);
  $('#tracklist').innerHTML = TRACKS.map((t, i) => `
    <li class="${i === current ? 'on' : ''}${isVisible(t.id) ? '' : ' is-hidden'}" data-id="${t.id}">
      ${state.admin && state.cms ? '<span class="drag" data-drag title="Trascina per riordinare" aria-hidden="true">⠿</span>' : ''}
      <button class="tl-main" data-play="${t.id}">
        <span class="tl-n">${pad(i + 1)}</span>
        <span class="tl-t">${esc(t.title)}</span>
        <span class="tl-tag">${t.tags[0]}</span>
        <span class="tl-y">${t.year}</span>
        <span class="tl-d" data-dur-of="${t.id}">${fmt(t.dur)}</span>
      </button>
      ${starsHTML(t.id)}
      ${state.admin && state.cms ? `<button class="tl-edit" data-edit-track="${t.id}" title="Modifica titolo, anno, tipo o elimina" aria-label="Modifica ${esc(t.title)}">✎</button>` : ''}
      ${state.admin ? `<button class="vis" data-vis="${t.id}" aria-pressed="${isVisible(t.id)}" title="${isVisible(t.id) ? 'Visibile a tutti: clicca per nasconderlo' : 'Nascosto: lo vedi solo tu. Clicca per pubblicarlo'}">${isVisible(t.id) ? '● ON' : '○ OFF'}</button>` : ''}
    </li>`).join('');

  updateNowStars();
  TRACKS.forEach(showDur);
}

/* ───────────── durate mancanti: lette dai metadati degli mp3 ───────────── */
function loadDurations() {
  ALL.filter((t) => !t.dur && !t.durLoading).forEach((t) => {
    t.durLoading = true;
    const a = new Audio();
    a.preload = 'metadata';
    a.crossOrigin = 'anonymous';
    a.addEventListener('loadedmetadata', () => { t.dur = Math.round(a.duration); showDur(t); a.src = ''; }, { once: true });
    a.src = src(t);
  });
}
function showDur(t) {
  $$(`[data-dur-of="${t.id}"]`).forEach((el) => (el.textContent = fmt(t.dur)));
  const total = TRACKS.reduce((a, x) => a + (x.dur || 0), 0);
  $$('[data-stat="total"]').forEach((el) => (el.textContent = `${Math.round(total / 60)} MIN`));
}
loadDurations();

/* ───────────── player + analisi ───────────── */
function initAudio() {
  if (ctx) return;
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  const node = ctx.createMediaElementSource(audio);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.72;
  // più margine in alto: con il default (-30 dB) i brani masterizzati forte saturano e i bassi sembrano sempre al massimo
  analyser.minDecibels = -90;
  analyser.maxDecibels = -10;
  node.connect(analyser);
  analyser.connect(ctx.destination);
  freq = new Uint8Array(analyser.frequencyBinCount);
  // RAMO DEI BASSI: passa-basso a 140 Hz e lettura diretta del segnale (niente medie che impastano i colpi)
  const lp = [0, 1].map(() => Object.assign(ctx.createBiquadFilter(), { type: 'lowpass' }));
  lp.forEach((f) => { f.frequency.value = 140; f.Q.value = 0.707; });
  bassAn = ctx.createAnalyser();
  bassAn.fftSize = 4096;   // ~93 ms di storia: basta anche se un fotogramma tarda
  const mute = ctx.createGain(); mute.gain.value = 0;   // tiene il ramo "vivo" senza farlo sentire
  node.connect(lp[0]); lp[0].connect(lp[1]); lp[1].connect(bassAn); bassAn.connect(mute); mute.connect(ctx.destination);
  bassBuf = new Float32Array(bassAn.fftSize);
}

function updateNowStars() {
  const t = TRACKS[current];
  $('#np-stars').innerHTML = t ? starsHTML(t.id) : '';
}

function load(i, autoplay = true) {
  if (!TRACKS.length) return;
  current = (i + TRACKS.length) % TRACKS.length;
  document.body.classList.add('has-track');
  const t = TRACKS[current];
  audio.src = src(t);
  $$('[data-now]').forEach((el) => (el.textContent = `${t.title.toUpperCase()}.MP3`));
  $('#np-num').textContent = `TRK_${pad(current + 1)}/${pad(TRACKS.length)}`;
  $('#np-year').textContent = t.year;
  $('#np-tag').textContent = t.tags[0];
  $('#download').href = src(t);
  $('#download').setAttribute('download', `${t.title}${t.file.match(/\.[^.]+$/)?.[0] || '.mp3'}`);
  $$('#tracklist li').forEach((li, k) => li.classList.toggle('on', k === current));
  updateNowStars();
  if (autoplay) play();
}

function play() {
  initAudio();
  if (current < 0) load(0, false);
  ctx.resume();
  audio.play().catch(() => {});
}
const toggle = () => (audio.paused ? play() : audio.pause());

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-play]');
  if (!b) return;
  const i = TRACKS.findIndex((t) => t.id === b.dataset.play);
  if (i < 0 || (i === current && !audio.paused)) return;
  initAudio();
  load(i);
});
$$('[data-action="toggle"]').forEach((b) => b.addEventListener('click', toggle));
$$('[data-action="next"]').forEach((b) => b.addEventListener('click', () => { initAudio(); load(current + 1); }));
$$('[data-action="prev"]').forEach((b) => b.addEventListener('click', () => {
  initAudio();
  if (audio.currentTime > 3) audio.currentTime = 0; else load(current - 1);
}));
$('#listen').addEventListener('click', () => { initAudio(); current < 0 ? load(0) : play(); });
audio.addEventListener('ended', () => load(current + 1));
document.addEventListener('keydown', (e) => {
  const el = document.activeElement;
  if (e.code === 'Space' && !/INPUT|TEXTAREA|BUTTON|SELECT/.test(el.tagName) && !el.isContentEditable && !document.querySelector('dialog[open]')) { e.preventDefault(); toggle(); }
});

const setPlaying = (on) => {
  document.body.classList.toggle('playing', on);
  $$('[data-action="toggle"]').forEach((b) => b.setAttribute('aria-label', on ? 'Pausa' : 'Riproduci'));
  $$('[data-status]').forEach((el) => (el.textContent = on ? 'IN_RIPRODUZIONE' : current < 0 ? 'STANDBY' : 'IN_PAUSA'));
};
audio.addEventListener('play', () => setPlaying(true));
audio.addEventListener('pause', () => setPlaying(false));

const seeks = $$('.seek');
seeks.forEach((sk) => sk.addEventListener('input', () => {
  if (audio.duration) audio.currentTime = (sk.value / 1000) * audio.duration;
}));
audio.addEventListener('timeupdate', () => {
  const d = audio.duration || TRACKS[current]?.dur || 0;
  $$('[data-cur]').forEach((el) => (el.textContent = fmt(audio.currentTime)));
  $$('[data-dur]').forEach((el) => (el.textContent = fmt(d)));
  $('#big-time').textContent = `${fmt(audio.currentTime).padStart(5, '0')}/${fmt(d).padStart(5, '0')}`;
  const pct = d ? (audio.currentTime / d) * 1000 : 0;
  seeks.forEach((sk) => {
    if (document.activeElement !== sk) sk.value = pct;
    sk.style.setProperty('--p', `${pct / 10}%`);
  });
});

render();

/* ───────────── account: login, admin, voti ───────────── */
const dlg = $('#auth');
const msg = (t, bad = false) => { const m = $('#auth-msg'); m.textContent = t; m.classList.toggle('bad', bad); };

function paintAccount() {
  const s = state.session;
  $$('[data-acct-label]').forEach((el) => (el.textContent = s ? (state.admin ? 'ADMIN' : s.user.email.split('@')[0].toUpperCase().slice(0, 12)) : 'LOGIN'));
  document.body.classList.toggle('is-admin', state.admin);
  $('#auth-out').hidden = Boolean(s);
  $('#auth-in').hidden = !s;
  if (s) {
    $('#auth-who').textContent = s.user.email;
    $('#auth-role').textContent = state.admin ? 'ADMIN · VEDI E GESTISCI ANCHE I BRANI NASCOSTI' : 'ASCOLTATORE · PUOI VOTARE OGNI BRANO DA 1 A 5';
  }
}

async function refreshData() {
  const soft = (p) => p.catch((err) => { console.warn('Supabase', err); return null; });
  const [vis, avg, admin, mine, rows, featured] = await Promise.all([
    backend.api.visibility(),
    backend.api.ratings(),
    state.session ? backend.api.isAdmin() : false,
    state.session ? backend.api.myRatings() : new Map(),
    soft(backend.api.tracks()),
    soft(backend.api.featured()),
  ]);
  Object.assign(state, { vis, avg, admin, mine, cms: rows !== null, featured: featured || [] });
  if (rows?.length) setTracks(await withRepoTracks(rows, admin));
  render();
  paintAccount();
  if (admin && state.cms) loadAdmin();
}

// Unisce ai brani del database quelli nuovi del repository ("repo": true in data/tracks.json), in cima.
// Quando entra l'admin vengono anche salvati nel database: da lì in poi si modificano e riordinano come gli altri.
// Un brano nascosto e assente dal database è stato eliminato (o è nascosto a chi guarda): non va rimesso.
async function withRepoTracks(rows, admin) {
  const known = new Set(rows.map((r) => r.id));
  const extra = REPO.filter((t) => !known.has(t.id) && isVisible(t.id));
  if (admin && extra.length) {
    const first = Math.min(...rows.map((r) => r.position)) - extra.length;
    await Promise.all(extra.map((t, i) => backend.api.addTrack({
      id: t.id, title: t.title, year: t.year, tag: t.tag, dur: t.dur || null, src: `assets/audio/${t.file}`, position: first + i,
    }).catch((err) => console.warn('Brano del repository non salvato nel database', t.id, err))));
  }
  return [...extra, ...rows.map(fromRow)];
}

// sostituisce l'elenco dei brani mantenendo le durate già lette
function setTracks(list) {
  const old = new Map(ALL.map((t) => [t.id, t]));
  ALL = list.map((t) => ({ ...t, dur: t.dur || old.get(t.id)?.dur || 0 }));
  loadDurations();
}

// strumenti admin (upload, riordino, modifica card): caricati solo per l'admin
let adminLoaded = null;
function loadAdmin() {
  adminLoaded ??= import('./admin.js').then((m) => m.init({
    state, api: backend.api, explain: backend.explain, render, esc, md,
    get all() { return ALL; },
    setTracks, byId: (id) => ALL.find((t) => t.id === id),
    reload: () => refreshData(),
    isRepo: (id) => REPO.some((t) => t.id === id),
  })).catch((err) => { adminLoaded = null; console.warn('Pannello admin non caricato', err); });
}

async function setupBackend() {
  if (!backend.enabled) { document.body.classList.add('no-backend'); return; }
  try {
    await backend.init();
    state.session = await backend.api.session();
    paintAccount();
    await refreshData();
    let lastUser = state.session?.user.id;
    backend.api.onAuth(async (session) => {
      state.session = session;
      if (session?.user.id === lastUser) return;   // solo rinnovo del token
      lastUser = session?.user.id;
      await refreshData().catch((err) => console.warn('Supabase', err));
    });
  } catch (err) {
    console.warn('Login non disponibile:', err);
    document.body.classList.add('no-backend');
  }
}

$$('[data-action="account"]').forEach((b) => b.addEventListener('click', () => { msg(''); paintAccount(); dlg.showModal(); }));
$('#auth-close').addEventListener('click', () => dlg.close());
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

$('#auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const mode = e.submitter?.value || 'in';
  const email = $('#auth-email').value.trim();
  const password = $('#auth-pass').value;
  $$('#auth-form button').forEach((b) => (b.disabled = true));
  msg(mode === 'up' ? 'REGISTRAZIONE…' : 'ACCESSO…');
  try {
    if (mode === 'up') {
      const mustConfirm = await backend.api.signUp(email, password);
      msg(mustConfirm ? 'FATTO. TI HO MANDATO UN’EMAIL: CONFERMA E POI ACCEDI.' : 'ACCOUNT CREATO, SEI DENTRO.');
    } else {
      await backend.api.signIn(email, password);
      $('#auth-pass').value = '';
      msg('');
      dlg.close();
    }
  } catch (err) {
    msg(backend.explain(err), true);
  } finally {
    $$('#auth-form button').forEach((b) => (b.disabled = false));
  }
});
$('#auth-logout').addEventListener('click', async () => { await backend.api.signOut(); dlg.close(); });

// voto: clic su una stella; di nuovo la stessa stella = togli il voto
document.addEventListener('click', async (e) => {
  const star = e.target.closest('.stars [data-star]');
  if (!star) return;
  const id = star.closest('.stars').dataset.rate;
  if (!state.session) { msg('ACCEDI O REGISTRATI PER VOTARE'); paintAccount(); dlg.showModal(); return; }
  const n = Number(star.dataset.star);
  const before = state.mine.get(id);
  const remove = before === n;
  // aggiorno subito la grafica, poi salvo
  if (remove) state.mine.delete(id); else state.mine.set(id, n);
  refreshStars(id);
  try {
    if (remove) await backend.api.unrate(state.session.user.id, id);
    else await backend.api.rate(state.session.user.id, id, n);
    state.avg = await backend.api.ratings();
  } catch (err) {
    if (before) state.mine.set(id, before); else state.mine.delete(id);
    console.warn('Voto non salvato', err);
  }
  refreshStars(id);
});

// admin: rendi un brano visibile / nascosto
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-vis]');
  if (!b || !state.admin) return;
  const id = b.dataset.vis;
  const next = !isVisible(id);
  b.disabled = true;
  try {
    await backend.api.setVisible(id, next);
    state.vis.set(id, next);
    render();
  } catch (err) {
    b.disabled = false;
    b.textContent = '! ERRORE';
    console.warn('Visibilità non salvata', err);
  }
});

const backendReady = setupBackend();

/* ───────────── sfere + visualizzatore ───────────── */
try {
  hero = new LiquidSphere($('#sphere'), { seed: 0, detail: 180, wait: true });
} catch (err) {
  console.warn('WebGL non disponibile', err);
  document.body.classList.add('no-webgl');
}
ensureMini();

window.addEventListener('themechange', (e) => hero?.setTheme(e.detail === 'dark'));
hero?.setTheme(root.dataset.theme === 'dark');

window.addEventListener('pointermove', (e) => {
  const p = { x: (e.clientX / innerWidth) * 2 - 1, y: (e.clientY / innerHeight) * 2 - 1 };
  if (hero) hero.pointer = p;
  if (mini) mini.pointer = p;
});

const bars = $$('#bars i');
const level = $('#level');
const band = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += freq[i]; return s / ((b - a) * 255); };
let lv = { bass: 0, mid: 0, high: 0, kick: 0 };
// riporta i valori alla vecchia scala (-100..-30 dB) per medi e alti, già tarati
const legacy = (v) => Math.max(0, (v * 80 - 10) / 70);

/* ── RILEVATORE DEI COLPI DI BASSO ──
   A ogni fotogramma analizza TUTTO l'audio arrivato dall'ultimo, a passi di 5 ms (va uguale a 60 o a 30 fps):
   1. si accorge del colpo quando il livello medio dei bassi (15 ms) sale di 3 dB sopra il minimo degli ultimi 160 ms;
   2. ne misura la forza col PICCO del segnale (25 ms) durante i 45 ms del colpo: per un 808 a 30-40 Hz
      il picco non "trema" col ciclo dell'onda come la media, quindi due colpi uguali danno lo stesso valore;
   3. la forza è relativa ai colpi più forti del brano (regolazione automatica, scende 0.4 dB/s);
   4. l'effetto arriva sulla sfera in ritardo quanto le casse/cuffie (Bluetooth anche 200 ms).
   Provato su 5 brani: colpi forti persi 12-29% (prima 55-89%), colpi uguali → movimento uguale entro l'1-7%. */
const bass = { hist: [], armed: null, last: -1e9, ref: -30, level: 0, queue: [], t: 0, prevTime: null, carry: 0 };
// diagnosi: aprendo il sito con #debug-bass i colpi rilevati finiscono in window.__viz.kicks
const vizDebug = /debug-bass/.test(location.href) ? (window.__viz = { kicks: [] }) : null;
function detectBass(now) {
  const b = bass, sr = ctx.sampleRate, buf = bassBuf;
  bassAn.getFloatTimeDomainData(buf);
  const nR = Math.round(sr * 0.015), nP = Math.round(sr * 0.025), step = Math.round(sr * 0.005);
  // campioni NUOVI dall'ultimo fotogramma, contati con l'orologio dell'audio: ogni pezzetto si analizza una volta sola
  const tNow = ctx.currentTime;
  b.carry += b.prevTime == null ? step : Math.max(0, Math.round((tNow - b.prevTime) * sr));
  b.prevTime = tNow;
  b.carry = Math.min(b.carry, buf.length - nP);
  const k = Math.floor(b.carry / step);
  const dtSub = step / sr;
  let lastDb = b.lastDb ?? -120;
  const audioMs = tNow * 1000, toScreen = now - audioMs;     // per riportare i tempi dell'audio sull'orologio dello schermo
  for (let j = 0, end = buf.length - b.carry + step; j < k; j++, end += step) {
    let ss = 0, pk = 0;
    for (let i = end - nR; i < end; i++) ss += buf[i] * buf[i];
    for (let i = end - nP; i < end; i++) { const a = Math.abs(buf[i]); if (a > pk) pk = a; }
    const dr = 10 * Math.log10(ss / nR + 1e-12);            // livello medio: per accorgersi del colpo
    const dp = 20 * Math.log10(pk + 1e-9);                   // picco: per misurarne la forza
    const t = audioMs - ((buf.length - end) / sr) * 1000;    // momento di questo pezzetto (tempo dell'audio)
    b.hist.push({ t, db: dr });
    while (b.hist.length && t - b.hist[0].t > 160) b.hist.shift();
    let floor = Infinity; for (const h of b.hist) if (h.db < floor) floor = h.db;
    b.ref = Math.max(dp, b.ref - 0.4 * dtSub);
    const lat = ((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000;
    // forza: picco rispetto ai colpi più forti del brano, su una scala di 24 dB (l'orecchio sui bassi è poco sensibile)
    const force = (pk) => Math.min(1, Math.max(0, (pk - (b.ref - 24)) / 24));
    if (!b.armed && dr - floor > 3 && t - b.last > 110) {
      b.armed = { at: t, peak: dp };
      b.queue.push({ at: t + toScreen + lat, s: force(dp) });                    // la sfera parte subito…
    } else if (b.armed) {
      if (dp > b.armed.peak) {
        b.armed.peak = dp;
        b.queue.push({ at: b.armed.at + toScreen + lat, s: force(dp), grow: true }); // …e cresce mentre il picco sale
      }
      if (t - b.armed.at > 70) {
        const s = force(b.armed.peak);
        vizDebug?.kicks.push({ t: +(audio.currentTime - (audioMs - b.armed.at) / 1000).toFixed(3), s: +s.toFixed(3), peak: +b.armed.peak.toFixed(1), lat: +lat.toFixed(1) });
        b.last = b.armed.at; b.armed = null;   // pausa minima contata dall'inizio del colpo
      }
    }
    lastDb = dp;
  }
  b.carry -= k * step;
  b.lastDb = lastDb;
  // livello continuo dei bassi (il "corpo" dell'808): sale in fretta, scende morbido
  const dt = Math.min(0.1, (now - (b.t || now)) / 1000); b.t = now;
  const target = Math.min(1, Math.max(0, (lastDb - (b.ref - 24)) / 24));
  b.level += (target - b.level) * (1 - Math.exp(-dt / (target > b.level ? 0.03 : 0.15)));
  // colpi pronti da mostrare (rispettando il ritardo delle casse)
  let kick = 0, grow = 0;
  while (b.queue.length && b.queue[0].at <= now) {
    const e = b.queue.shift();
    if (e.grow) grow = Math.max(grow, e.s); else kick = Math.max(kick, e.s);
  }
  return { kick, grow };
}

function frame() {
  if (analyser && !audio.paused) {
    analyser.getByteFrequencyData(freq);
    const now = performance.now();
    const { kick, grow } = detectBass(now);
    const mid = legacy(band(3, 48)), high = legacy(band(48, 200));
    lv = { bass: bass.level, mid: Math.min(1, mid * 1.4), high: Math.min(1, Math.pow(high * 2.6, 1.3)), kick, grow };
    const step = Math.floor(120 / bars.length);
    bars.forEach((b, i) => {
      const v = legacy(band(1 + i * step, 1 + (i + 1) * step));
      b.style.transform = `scaleY(${0.06 + v * 1.1})`;
    });
    level.style.transform = `scaleX(${bass.level})`;
  } else {
    bass.queue.length = 0; bass.armed = null; bass.t = 0; bass.prevTime = null; bass.carry = 0; bass.hist.length = 0;
    lv = { bass: lv.bass * 0.92, mid: lv.mid * 0.92, high: lv.high * 0.9, kick: 0 };
    bars.forEach((b) => (b.style.transform = `scaleY(${parseFloat(b.style.transform.slice(7)) * 0.9 || 0.06})`));
  }
  hero?.setLevels(lv); hero?.render();
  mini?.setLevels(lv); mini?.render();
  document.documentElement.style.setProperty('--pulse', lv.bass.toFixed(3));
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/* ───────────── orologio ───────────── */
const tick = () => {
  const d = new Date();
  const t = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  $$('[data-clock]').forEach((el) => (el.textContent = t));
};
tick(); setInterval(tick, 1000);
$$('[data-year]').forEach((el) => (el.textContent = new Date().getFullYear()));

/* ───────────── entrata e animazioni ───────────── */
// si parte quando font e dati (ordine brani, card) sono pronti, ma mai oltre 2,5 secondi
runIntro({
  hero,
  ready: Promise.race([
    Promise.all([document.fonts?.ready, backendReady].map((p) => Promise.resolve(p).catch(() => {}))),
    new Promise((r) => setTimeout(r, 2500)),
  ]),
});
initFx();
