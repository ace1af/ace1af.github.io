// Strumenti dell'admin: caricare brani, modificarli, riordinare la tracklist, curare le card "in evidenza".
// Caricato da main.js solo quando l'utente collegato è admin.
import { slug, leet, fmt } from './tracks.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const TAGS = ['BEAT', 'SONG', 'MIX'];
const STYLES = [
  { id: 'paper', name: 'CARTA' },
  { id: 'chrome', name: 'CROMO' },
  { id: 'black', name: 'NERO' },
  { id: 'orange', name: 'ARANCIO' },
  { id: 'lines', name: 'LINEE' },
];
let ctx;

export function init(context) {
  ctx = context;
  document.addEventListener('click', onClick);
  document.addEventListener('pointerdown', onDragStart);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && editing) closeCardEditor(false); });
}

function onClick(e) {
  if (e.target.closest('[data-upload]')) openUpload();
  const tr = e.target.closest('[data-edit-track]');
  if (tr) openTrackEditor(tr.dataset.editTrack);
  const card = e.target.closest('[data-edit-card]');
  if (card) openCardEditor(Number(card.dataset.editCard));
}

/* ───────────── avvisi in basso ───────────── */
let toastTimer;
export function toast(text, bad = false) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = text;
  t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), bad ? 5000 : 2400);
}

/* ───────────── finestre (stesso stile del login) ───────────── */
function dialog(id, title, body) {
  $(`#${id}`)?.remove();
  const d = document.createElement('dialog');
  d.className = 'auth admin-dlg';
  d.id = id;
  d.innerHTML = `<div class="auth-head micro"><span>— ${title}</span><button data-close aria-label="Chiudi">✕</button></div><div class="dlg-body">${body}</div>`;
  document.body.append(d);
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  d.addEventListener('close', () => d.remove());
  d.showModal();
  return d;
}

/* ═════════════ 1. CARICARE BRANI ═════════════ */

function openUpload() {
  const d = dialog('upload', 'CARICA BRANI', `
    <label class="drop" tabindex="0">
      <input type="file" accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg" multiple hidden>
      <span class="drop-big">TRASCINA<br>QUI GLI MP3</span>
      <span class="micro muted">OPPURE CLICCA PER SCEGLIERLI · MAX 50 MB A FILE</span>
    </label>
    <ol class="up-list"></ol>
    <label class="up-pub micro"><input type="checkbox" checked> PUBBLICA SUBITO (SE TOLTO, RESTANO NASCOSTI E LI VEDI SOLO TU)</label>
    <div class="auth-actions"><button class="btn-black" data-go disabled>CARICA →</button></div>
    <p class="micro auth-msg" data-msg></p>`);
  const input = $('input[type=file]', d);
  const drop = $('.drop', d);
  const list = $('.up-list', d);
  const go = $('[data-go]', d);
  const items = [];

  const add = async (files) => {
    for (const file of files) {
      if (!/^audio\//.test(file.type) && !/\.(mp3|m4a|wav|flac|ogg)$/i.test(file.name)) { toast(`${file.name}: NON È UN FILE AUDIO`, true); continue; }
      const it = { file, title: leet(file.name), year: new Date().getFullYear(), tag: 'BEAT', dur: 0 };
      items.push(it);
      const li = document.createElement('li');
      li.innerHTML = `
        <input class="up-title" maxlength="60" value="${ctx.esc(it.title)}" aria-label="Titolo">
        <input class="up-year" type="number" min="1990" max="2100" value="${it.year}" aria-label="Anno">
        <span class="seg">${TAGS.map((t) => `<button type="button" data-tag="${t}" class="${t === it.tag ? 'on' : ''}">${t}</button>`).join('')}</span>
        <button class="up-x" type="button" aria-label="Togli">✕</button>
        <span class="up-meta micro muted">${(file.size / 1048576).toFixed(1)} MB · <span data-d>…</span></span>
        <span class="up-bar"><i></i></span>`;
      list.append(li);
      it.li = li;
      $('.up-title', li).addEventListener('input', (e) => { it.title = e.target.value; });
      $('.up-year', li).addEventListener('input', (e) => { it.year = Number(e.target.value); });
      $$('[data-tag]', li).forEach((b) => b.addEventListener('click', () => { it.tag = b.dataset.tag; $$('[data-tag]', li).forEach((x) => x.classList.toggle('on', x === b)); }));
      $('.up-x', li).addEventListener('click', () => { items.splice(items.indexOf(it), 1); li.remove(); refresh(); });
      readId3Year(file).then((y) => { if (y) { it.year = y; $('.up-year', li).value = y; } });
      readDuration(file).then((s) => { it.dur = s; $('[data-d]', li).textContent = fmt(s); });
    }
    refresh();
  };
  const refresh = () => {
    go.disabled = !items.length;
    go.textContent = items.length ? `CARICA ${items.length} BRAN${items.length === 1 ? 'O' : 'I'} →` : 'CARICA →';
  };

  input.addEventListener('change', () => add([...input.files]));
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => add([...e.dataTransfer.files]));

  go.addEventListener('click', async () => {
    const publish = $('.up-pub input', d).checked;
    const msg = $('[data-msg]', d);
    go.disabled = true;
    $$('input, .seg button, .up-x', d).forEach((x) => (x.disabled = true));
    const taken = new Set(ctx.all.map((t) => t.id));
    const done = [];
    for (const it of items) {
      const bar = $('.up-bar i', it.li);
      it.li.classList.add('busy');
      try {
        const title = it.title.trim().toUpperCase();
        if (!title) throw new Error('Titolo vuoto');
        if (!(it.year >= 1990 && it.year <= 2100)) throw new Error('Anno non valido');
        let id = slug(title) || 'brano', n = 2;
        while (taken.has(id)) id = `${slug(title)}-${n++}`;
        taken.add(id);
        const ext = (it.file.name.match(/\.[a-z0-9]+$/i)?.[0] || '.mp3').toLowerCase();
        const path = `${id}-${Date.now().toString(36)}${ext}`;
        if (!publish) await ctx.api.setVisible(id, false);   // nascosto PRIMA di esistere: nessuno lo vede nemmeno un istante
        const url = await ctx.api.upload(it.file, path, (p) => { bar.style.width = `${Math.round(p * 100)}%`; });
        try {
          await ctx.api.addTrack({ id, title, year: it.year, tag: it.tag, dur: it.dur || null, src: url, position: 0 });
        } catch (err) {
          await ctx.api.deleteTrack(id, url).catch(() => {});
          throw err;
        }
        it.li.classList.replace('busy', 'ok');
        done.push(id);
      } catch (err) {
        it.li.classList.replace('busy', 'err');
        $('.up-meta', it.li).textContent = ctx.explain(err);
      }
    }
    if (done.length) {
      // i nuovi in cima alla tracklist
      await ctx.api.reorder([...done, ...ctx.all.map((t) => t.id)]).catch(() => {});
      await ctx.reload();
    }
    const failed = items.length - done.length;
    msg.classList.toggle('bad', failed > 0);
    msg.textContent = failed ? `${done.length} CARICATI, ${failed} NON RIUSCITI (VEDI SOPRA)` : `FATTO: ${done.length} BRAN${done.length === 1 ? 'O' : 'I'} ONLINE${publish ? '' : ' (NASCOST' + (done.length === 1 ? 'O' : 'I') + ')'}`;
    if (!failed) { toast(msg.textContent); setTimeout(() => d.open && d.close(), 900); }
  });
}

// anno dal tag ID3v2 (TYER / TDRC), come aggiorna-brani.py
async function readId3Year(file) {
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (String.fromCharCode(...head.slice(0, 3)) !== 'ID3') return null;
    const ver = head[3];
    const size = ((head[6] & 127) << 21) | ((head[7] & 127) << 14) | ((head[8] & 127) << 7) | (head[9] & 127);
    const data = new Uint8Array(await file.slice(10, 10 + Math.min(size, 2_000_000)).arrayBuffer());
    for (let i = 0; i + 10 <= data.length;) {
      if (!data[i]) break;
      const fid = String.fromCharCode(...data.slice(i, i + 4));
      const b = data.slice(i + 4, i + 8);
      const n = ver >= 4 ? ((b[0] & 127) << 21) | ((b[1] & 127) << 14) | ((b[2] & 127) << 7) | (b[3] & 127) : (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3];
      if (['TYER', 'TDRC', 'TORY', 'TDOR'].includes(fid)) {
        const m = /(19|20)\d\d/.exec(new TextDecoder('latin1').decode(data.slice(i + 11, i + 10 + n)).replace(/\0/g, ''));
        if (m) return Number(m[0]);
      }
      i += 10 + n;
    }
  } catch { /* tag illeggibile */ }
  return null;
}

function readDuration(file) {
  return new Promise((resolve) => {
    const a = new Audio();
    const url = URL.createObjectURL(file);
    a.preload = 'metadata';
    a.onloadedmetadata = () => { resolve(Math.round(a.duration) || 0); URL.revokeObjectURL(url); };
    a.onerror = () => { resolve(0); URL.revokeObjectURL(url); };
    a.src = url;
  });
}

/* ═════════════ 2. MODIFICARE / ELIMINARE UN BRANO ═════════════ */

function openTrackEditor(id) {
  const t = ctx.byId(id);
  if (!t) return;
  const fromStorage = /^https?:/.test(t.src || '');
  const d = dialog('track-edit', `BRANO · ${ctx.esc(t.title)}`, `
    <form class="auth-form" data-form>
      <label class="micro">TITOLO
        <span class="row-input"><input name="title" maxlength="60" required value="${ctx.esc(t.title)}"><button type="button" class="btn-line" data-leet title="Riscrivi in stile C051">C051</button></span>
      </label>
      <label class="micro">ANNO<input name="year" type="number" min="1990" max="2100" value="${t.year || ''}"></label>
      <span class="micro">TIPO</span>
      <span class="seg big">${TAGS.map((x) => `<button type="button" data-tag="${x}" class="${x === t.tags[0] ? 'on' : ''}">${x}</button>`).join('')}</span>
      <div class="auth-actions">
        <button class="btn-black" type="submit">SALVA ✓</button>
        <button class="btn-line danger" type="button" data-del>ELIMINA</button>
      </div>
      <p class="micro muted">${fromStorage ? 'ELIMINANDO, IL FILE VIENE CANCELLATO DALLO STORAGE.' : 'QUESTO FILE STA SU GITHUB: ELIMINANDO SPARISCE DAL SITO, IL FILE RESTA NEL REPOSITORY.'} PER TOGLIERLO SOLO AGLI ALTRI USA ON/OFF.</p>
    </form>
    <p class="micro auth-msg" data-msg></p>`);
  const form = $('[data-form]', d);
  const msg = $('[data-msg]', d);
  let tag = t.tags[0];
  $$('[data-tag]', d).forEach((b) => b.addEventListener('click', () => { tag = b.dataset.tag; $$('[data-tag]', d).forEach((x) => x.classList.toggle('on', x === b)); }));
  $('[data-leet]', d).addEventListener('click', () => { form.title.value = leet(form.title.value); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = { title: form.title.value.trim().toUpperCase(), year: form.year.value ? Number(form.year.value) : null, tag };
    try {
      await ctx.api.updateTrack(id, patch);
      d.close();
      toast('BRANO AGGIORNATO');
      await ctx.reload();
    } catch (err) { msg.classList.add('bad'); msg.textContent = ctx.explain(err); }
  });
  const del = $('[data-del]', d);
  del.addEventListener('click', async () => {
    if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = 'SICURO? CLICCA ANCORA'; return; }
    try {
      await ctx.api.deleteTrack(id, t.src);
      if (ctx.isRepo?.(id)) await ctx.api.setVisible(id, false);   // è anche in data/tracks.json: così non ricompare
      d.close();
      toast(`${t.title} ELIMINATO`);
      await ctx.reload();
    } catch (err) { msg.classList.add('bad'); msg.textContent = ctx.explain(err); }
  });
}

/* ═════════════ 3. RIORDINARE LA TRACKLIST (trascinando ⠿) ═════════════ */

function onDragStart(e) {
  const handle = e.target.closest('[data-drag]');
  if (!handle || e.button > 0) return;
  e.preventDefault();
  const li = handle.closest('li');
  const list = li.parentElement;
  const before = [...list.children].map((x) => x.dataset.id).join();
  li.classList.add('dragging');
  list.classList.add('sorting');
  document.body.classList.add('is-sorting');
  // ascolto su tutta la pagina: spostando la riga nel DOM il browser perderebbe il "puntatore catturato"
  const pid = e.pointerId;
  let raf, lastY = e.clientY;
  const scroll = () => {   // scorrimento automatico vicino ai bordi della lista
    const r = list.getBoundingClientRect();
    const v = lastY < r.top + 48 ? -1 : lastY > r.bottom - 48 ? 1 : 0;
    if (v) { list.scrollTop += v * 10; place(); }
    raf = requestAnimationFrame(scroll);
  };
  const place = () => {
    const others = [...list.children].filter((x) => x !== li);
    const next = others.find((x) => { const b = x.getBoundingClientRect(); return lastY < b.top + b.height / 2; });
    if (next) { if (li.nextElementSibling !== next) list.insertBefore(li, next); }
    else if (list.lastElementChild !== li) list.append(li);
  };
  const move = (ev) => { if (ev.pointerId !== pid) return; ev.preventDefault(); lastY = ev.clientY; place(); };
  const end = async (ev) => {
    if (ev.pointerId !== pid) return;
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    li.classList.remove('dragging');
    list.classList.remove('sorting');
    document.body.classList.remove('is-sorting');
    const ids = [...list.children].map((x) => x.dataset.id);
    if (ids.join() === before) return;
    const map = new Map(ctx.all.map((t) => [t.id, t]));
    ctx.setTracks([...ids.map((id) => map.get(id)), ...ctx.all.filter((t) => !ids.includes(t.id))]);
    ctx.render();
    try {
      await ctx.api.reorder(ctx.all.map((t) => t.id));
      toast('ORDINE SALVATO');
    } catch (err) {
      toast(`ORDINE NON SALVATO: ${ctx.explain(err)}`, true);
      ctx.reload();
    }
  };
  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  raf = requestAnimationFrame(scroll);
}

/* ═════════════ 4. CARD "IN EVIDENZA" ═════════════ */

let editing = null;   // { slot, card, draft, original }

function openCardEditor(slot) {
  if (editing) closeCardEditor(false);
  const card = $(`.card[data-slot="${slot}"]`);
  if (!card) return;
  const saved = ctx.state.featured.find((f) => f.slot === slot);
  const draft = {
    slot,
    track_id: card.dataset.track,
    title: saved?.title ?? null,
    description: saved?.description ?? null,   // null = testo automatico (voti / anno)
    style: card.dataset.style,
  };
  editing = { slot, card, draft };
  decorate(card);
}

function readCard() {
  const { card, draft } = editing;
  const t = ctx.byId(draft.track_id);
  const typed = $('h3', card).innerText.replace(/\s+/g, '').trim().toUpperCase();
  draft.title = typed && typed !== t.title.toUpperCase() ? typed : null;
  if (!card.querySelector('.desc').classList.contains('auto')) draft.description = serialize($('.desc', card)).trim() || null;
}

function decorate(card) {
  const { draft } = editing;
  const t = ctx.byId(draft.track_id);
  card.classList.add('editing');
  const h3 = $('h3', card);
  h3.textContent = draft.title || t.title.toUpperCase();
  h3.contentEditable = 'plaintext-only';
  h3.spellcheck = false;
  h3.dataset.ph = 'TITOLO';
  h3.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  const desc = $('.desc', card);
  if (draft.description != null) desc.innerHTML = ctx.md(draft.description);
  else desc.classList.add('auto');
  desc.contentEditable = 'true';
  desc.dataset.ph = 'Scrivi due righe sul brano…';
  desc.addEventListener('input', () => desc.classList.remove('auto'), { once: true });
  // la card non deve far partire il brano mentre la modifichi
  $$('[data-play]', card).forEach((b) => { b.dataset.playOff = b.dataset.play; b.removeAttribute('data-play'); });
  $('.card-edit', card)?.remove();

  const tools = document.createElement('div');
  tools.className = 'card-tools';
  tools.innerHTML = `
    <div class="ct-row">
      <label class="ct-track"><span class="micro">BRANO</span>
        <select>${ctx.all.map((x) => `<option value="${x.id}"${x.id === draft.track_id ? ' selected' : ''}>${ctx.esc(x.title)} · ${x.year || '—'}</option>`).join('')}</select>
      </label>
      <button type="button" class="ct-btn" data-em title="Evidenzia le parole selezionate">✱ EVIDENZIA</button>
      <button type="button" class="ct-btn" data-auto title="Torna al testo automatico (voti e anno)">↺ AUTO</button>
    </div>
    <div class="ct-row ct-styles" role="radiogroup" aria-label="Stile della card">
      ${STYLES.map((s) => `<button type="button" role="radio" aria-checked="${s.id === draft.style}" class="sw sw-${s.id}" data-style="${s.id}" title="${s.name}"><i></i><span>${s.name}</span></button>`).join('')}
    </div>
    <div class="ct-row ct-actions">
      <span class="micro ct-hint">CLICCA TITOLO E TESTO PER SCRIVERE · ESC ANNULLA</span>
      <button type="button" class="btn-line" data-cancel>ANNULLA</button>
      <button type="button" class="btn-black" data-save>SALVA ✓</button>
    </div>`;
  card.append(tools);

  $('select', tools).addEventListener('change', (e) => { readCard(); draft.track_id = e.target.value; draft.title = null; repaint(); });
  const em = $('[data-em]', tools);
  em.addEventListener('mousedown', (e) => e.preventDefault());   // non perdere la selezione
  em.addEventListener('click', () => { desc.focus(); document.execCommand('italic'); desc.classList.remove('auto'); });
  $('[data-auto]', tools).addEventListener('click', () => { draft.description = null; readCard(); draft.description = null; repaint(); });
  $$('[data-style]', tools).forEach((b) => b.addEventListener('click', () => { readCard(); draft.style = b.dataset.style; repaint(); }));
  $('[data-cancel]', tools).addEventListener('click', () => closeCardEditor(false));
  $('[data-save]', tools).addEventListener('click', () => closeCardEditor(true));
}

// ridisegna la card con la bozza (stile/brano cambiati) e rimette gli strumenti
function repaint() {
  const { slot, draft } = editing;
  const old = editing.card;
  ctx.state.featured = [...ctx.state.featured.filter((f) => f.slot !== slot), { ...draft, preview: true }];
  ctx.render();
  const card = $(`.card[data-slot="${slot}"]`);
  editing.card = card || old;
  if (card) {
    if (draft.description == null) $('.desc', card).classList.add('auto');
    decorate(card);
  }
}

async function closeCardEditor(save) {
  if (!editing) return;
  const { slot, draft } = editing;
  if (save) {
    readCard();
    const row = { slot, track_id: draft.track_id, title: draft.title, description: draft.description, style: draft.style };
    const btn = $('[data-save]', editing.card);
    if (btn) { btn.disabled = true; btn.textContent = 'SALVO…'; }
    try {
      await ctx.api.saveFeatured(row);
      ctx.state.featured = [...ctx.state.featured.filter((f) => f.slot !== slot), row];
      toast('CARD SALVATA');
    } catch (err) {
      toast(`CARD NON SALVATA: ${ctx.explain(err)}`, true);
      if (btn) { btn.disabled = false; btn.textContent = 'SALVA ✓'; }
      return;
    }
  } else {
    ctx.state.featured = ctx.state.featured.filter((f) => !f.preview);
  }
  editing = null;
  await ctx.reload();
}

// testo modificabile → testo semplice con *evidenziato*
function serialize(el) {
  let out = '';
  el.childNodes.forEach((n) => {
    if (n.nodeType === 3) out += n.textContent.replace(/\*/g, '');
    else if (n.nodeName === 'BR') out += '\n';
    else if (/^(EM|I|B|STRONG)$/.test(n.nodeName)) { const inner = n.textContent.replace(/\*/g, '').trim(); if (inner) out += `*${inner}*`; }
    else if (/^(DIV|P)$/.test(n.nodeName)) out += (out && !out.endsWith('\n') ? '\n' : '') + serialize(n);
    else out += serialize(n);
  });
  return out.replace(/ /g, ' ').replace(/\n{3,}/g, '\n\n');
}
