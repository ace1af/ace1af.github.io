import { SITE, FEATURED, src, fmt, loadTracks } from './tracks.js';
import { LiquidSphere } from './sphere.js';
import * as backend from './backend.js';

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
const ALL = await loadTracks();             // tutti i brani di data/tracks.json
const state = {
  session: null,                            // utente collegato (Supabase)
  admin: false,
  vis: new Map(),                           // id → visible (false = nascosto)
  avg: new Map(),                           // id → { avg, votes }
  mine: new Map(),                          // id → stelle date da me
};
const isVisible = (id) => state.vis.get(id) !== false;
let TRACKS = ALL.slice();                   // brani mostrati: tutti per l'admin, solo i visibili per gli altri
let byId = {};

/* ───────────── testi fissi dalla configurazione ───────────── */
$('#email').textContent = SITE.email.toUpperCase();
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
let ctx, analyser, freq, current = -1;

/* ───────────── disegno di tutte le parti che dipendono dai brani ───────────── */
const miniCanvas = document.createElement('canvas');
miniCanvas.id = 'mini-sphere';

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
  $$('[data-site]').forEach((el) => { el.textContent = fill(SITE[el.dataset.site]); });
  $('#np-num').textContent = `TRK_${current < 0 ? '--' : pad(current + 1)}/${pad(TRACKS.length)}`;

  // griglia brani (schermata 2)
  $('#skills').innerHTML = TRACKS.slice(0, 10).map((t, i) => `
    <button class="cell${isVisible(t.id) ? '' : ' is-hidden'}" data-play="${t.id}">
      <span class="num c${i % 4}">${pad(i + 1)}</span>
      <span class="cell-title">${esc(t.title.toUpperCase())}</span>
      <span class="cell-meta">${t.year} · <span data-dur-of="${t.id}">${fmt(t.dur)}</span></span>
    </button>`).join('');

  // in evidenza: scelti in tracks.js, poi i più votati, poi i più recenti
  const featured = FEATURED.filter((f) => byId[f.id] && isVisible(f.id));
  const byVotes = TRACKS.filter((t) => isVisible(t.id) && state.avg.get(t.id))
    .sort((a, b) => state.avg.get(b.id).avg - state.avg.get(a.id).avg || state.avg.get(b.id).votes - state.avg.get(a.id).votes);
  for (const t of [...byVotes, ...TRACKS.filter((x) => isVisible(x.id))]) {
    if (featured.length >= 4) break;
    if (!featured.some((f) => f.id === t.id)) {
      const r = state.avg.get(t.id);
      featured.push({ id: t.id, desc: r ? `<em>${r.avg.toFixed(1)} ★</em> su ${r.votes} vot${r.votes === 1 ? 'o' : 'i'}. ${t.tags[0]} del ${t.year}.` : `${t.tags[0]} · ${t.year}. Premi play per ascoltarlo.` });
    }
  }
  const cardStyles = ['', 'media', 'black', 'ver'];
  $('#projects').innerHTML = featured.map((f, i) => {
    const t = byId[f.id];
    const words = t.title.toUpperCase().split(/[ _]/);
    const title = words.length > 1 ? `${esc(words.slice(0, -1).join('_'))}_<br>${esc(words.at(-1))}` : esc(words[0]);
    return `
    <article class="card ${cardStyles[i]}">
      <header>
        <h3>${title}</h3>
        <button class="round" data-play="${t.id}" aria-label="Riproduci ${esc(t.title)}">${i === 2 ? '↗' : '▶'}</button>
      </header>
      <p class="desc">${f.desc}</p>
      <div class="tags">${[t.year, ...t.tags].map((x) => `<span>${x}</span>`).join('')}<span data-dur-of="${t.id}">${fmt(t.dur)}</span></div>
      ${i === 1 ? '<div class="media-box"></div>' : ''}
      ${i === 0 ? `<button class="mini-btn" data-play="${t.id}">PLAY_TRK_${pad(t.n)}</button>` : ''}
      ${i === 2 ? '<div class="avail"><span class="star">✱</span> DISPONIBILE_ORA</div>' : ''}
      ${i === 3 ? `<div class="ver-row"><span class="micro">VER: ${t.year}.DEMO</span><span class="verbar"><i></i></span></div>` : ''}
    </article>`;
  }).join('');
  $('.media-box')?.append(miniCanvas);   // la mini sfera si sposta, non si ricrea

  // tracklist (schermata 3)
  const hiddenCount = ALL.filter((t) => !isVisible(t.id)).length;
  $('#admin-bar').hidden = !state.admin;
  $('#admin-bar').innerHTML = `<b>✱ ADMIN</b><span>${ALL.length - hiddenCount}/${ALL.length} VISIBILI A TUTTI · ${hiddenCount} NASCOST${hiddenCount === 1 ? 'O' : 'I'}</span>`;
  $('#tracklist').innerHTML = TRACKS.map((t, i) => `
    <li class="${i === current ? 'on' : ''}${isVisible(t.id) ? '' : ' is-hidden'}">
      <button class="tl-main" data-play="${t.id}">
        <span class="tl-n">${pad(i + 1)}</span>
        <span class="tl-t">${esc(t.title)}</span>
        <span class="tl-tag">${t.tags[0]}</span>
        <span class="tl-y">${t.year}</span>
        <span class="tl-d" data-dur-of="${t.id}">${fmt(t.dur)}</span>
      </button>
      ${starsHTML(t.id)}
      ${state.admin ? `<button class="vis" data-vis="${t.id}" aria-pressed="${isVisible(t.id)}" title="${isVisible(t.id) ? 'Visibile a tutti: clicca per nasconderlo' : 'Nascosto: lo vedi solo tu. Clicca per pubblicarlo'}">${isVisible(t.id) ? '● ON' : '○ OFF'}</button>` : ''}
    </li>`).join('');

  updateNowStars();
  TRACKS.forEach(showDur);
}

/* ───────────── durate mancanti: lette dai metadati degli mp3 ───────────── */
function showDur(t) {
  $$(`[data-dur-of="${t.id}"]`).forEach((el) => (el.textContent = fmt(t.dur)));
  const total = TRACKS.reduce((a, x) => a + (x.dur || 0), 0);
  $$('[data-stat="total"]').forEach((el) => (el.textContent = `${Math.round(total / 60)} MIN`));
}
ALL.filter((t) => !t.dur).forEach((t) => {
  const a = new Audio();
  a.preload = 'metadata';
  a.addEventListener('loadedmetadata', () => { t.dur = Math.round(a.duration); showDur(t); a.src = ''; }, { once: true });
  a.src = src(t);
});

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
  if (e.code === 'Space' && !/INPUT|TEXTAREA|BUTTON/.test(document.activeElement.tagName) && !$('#auth').open) { e.preventDefault(); toggle(); }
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
  const [vis, avg, admin, mine] = await Promise.all([
    backend.api.visibility(),
    backend.api.ratings(),
    state.session ? backend.api.isAdmin() : false,
    state.session ? backend.api.myRatings() : new Map(),
  ]);
  Object.assign(state, { vis, avg, admin, mine });
  render();
  paintAccount();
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

setupBackend();

/* ───────────── sfere + visualizzatore ───────────── */
let hero, mini;
try {
  hero = new LiquidSphere($('#sphere'), { seed: 0, detail: 180 });
  if (miniCanvas.isConnected) mini = new LiquidSphere(miniCanvas, { seed: 7.3, detail: 110, scale: 1.35, dark: true });
} catch (err) {
  console.warn('WebGL non disponibile', err);
  document.body.classList.add('no-webgl');
}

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
let lv = { bass: 0, mid: 0, high: 0, kick: 0 }, subSlow = 0, lastKick = 0;
// riporta i valori alla vecchia scala (-100..-30 dB) per medi e alti, già tarati
const legacy = (v) => Math.max(0, (v * 80 - 10) / 70);

function frame() {
  if (analyser && !audio.paused) {
    analyser.getByteFrequencyData(freq);
    // ~43 Hz per bin con fftSize 1024 a 44.1 kHz. SUB = 43–130 Hz (cassa e 808), il resto dei bassi-medi va ai medi.
    const sub = band(1, 3), mid = legacy(band(3, 48)), high = legacy(band(48, 200));
    // La taglia NON segue il livello dei bassi (che in un brano è quasi sempre alto),
    // ma solo i TRANSIENTI: quanto il sub sale rispetto alla sua media recente.
    const rise = sub - subSlow;
    const trans = Math.min(1, Math.max(0, rise / 0.18));
    const now = performance.now();
    let hit = 0;
    if (rise > 0.06 && now - lastKick > 140) {
      // più il basso era assente prima, più forte è lo scoppio (es. quando entra il drop)
      hit = Math.min(1, rise / 0.15 + (subSlow < 0.45 ? 0.3 : 0));
      lastKick = now;
    }
    subSlow += rise * 0.06;
    lv = { bass: trans, mid: Math.min(1, mid * 1.4), high: Math.min(1, Math.pow(high * 2.6, 1.3)), kick: hit };
    const step = Math.floor(120 / bars.length);
    bars.forEach((b, i) => {
      const v = legacy(band(1 + i * step, 1 + (i + 1) * step));
      b.style.transform = `scaleY(${0.06 + v * 1.1})`;
    });
    level.style.transform = `scaleX(${Math.min(1, sub)})`;
  } else {
    subSlow *= 0.97;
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
