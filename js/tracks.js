// ─────────────────────────────────────────────────────────────
//  CONFIGURAZIONE DEL SITO
//  Modifica qui nome, testi, link e brani: il resto si aggiorna da solo.
// ─────────────────────────────────────────────────────────────

export const SITE = {
  artist: 'ACE1AF',
  handle: '@ace1af',
  heroTop: 'BEATS',
  heroBottom: '&SONGS',
  bio: 'Produco beat e scrivo canzoni. Qui c’è tutto il mio archivio, dal primo pezzo del {primo} all’ultimo del {ultimo}.', // TODO: la tua bio ({brani}, {primo}, {ultimo} si aggiornano da soli)
  bioSmall: '{brani} brani, ascoltabili gratis da qui. Premi play: la sfera in cima alla pagina si muove a tempo con la musica.',
  email: 'ace1af@gmail.com',
  links: [
    { label: 'SOUNDCLOUD', href: 'https://soundcloud.com/acelaf1' },
    { label: 'INSTAGRAM', href: 'https://www.instagram.com/alessandroceladon_/' },
  ],
};

// L'elenco dei brani NON sta più qui: è in data/tracks.json e si aggiorna da solo
// con "python aggiorna-brani.py" (lo lancia anche serve.py all'avvio).
// Lì puoi cambiare titolo, anno e tipo (BEAT / SONG / MIX) di ogni brano.

// Brani in evidenza nella seconda schermata, indicati col nome del file senza .mp3 in minuscolo
// (l'id è il nome del file "ripulito": "Danger555.mp3" → 'danger555', "VIRUS_2 (1).mp3" → 'virus-2-1').
// Se un brano non esiste o è nascosto viene saltato; i posti liberi si riempiono con i più votati,
// poi con i più recenti.
export const FEATURED = [
  // { id: 'danger555', desc: 'Scrivi qui due righe sul brano. <em>Le parti in corsivo</em> diventano arancioni.' },
];

// ─────────────────────────────────────────────────────────────
//  LOGIN, ADMIN E VOTI (Supabase)
//  Lascia vuoto per avere il sito senza login. Istruzioni passo passo nel README.
//  La "anon public key" è fatta per stare nel sito: la sicurezza la fanno le regole in supabase/schema.sql.
// ─────────────────────────────────────────────────────────────
export const SUPABASE = {
  url: 'https://lnfmzrfwenyghqcnceyf.supabase.co',
  anonKey: 'sb_publishable_pYLlasMU4Na67DDtPuIz0Q_zFIGjgHF',  // chiave publishable (sicura da pubblicare)
};

// indirizzo dell'audio: file nel repository (assets/audio/…) oppure URL dello storage Supabase
export const src = (t) => {
  const s = t.src || `assets/audio/${t.file}`;
  if (/^https?:/i.test(s)) return s;
  const i = s.lastIndexOf('/');
  return s.slice(0, i + 1) + encodeURIComponent(s.slice(i + 1));
};

// riga della tabella "tracks" di Supabase → stesso formato di data/tracks.json
export const fromRow = (r) => ({
  id: r.id, title: r.title, year: r.year, tag: r.tag, tags: [r.tag || 'BEAT'], dur: r.dur || 0, src: r.src,
  file: decodeURIComponent(String(r.src).split('/').pop().split('?')[0]),
});

// titolo in stile C051 dal nome del file: "Nero Opaco (1).mp3" → "N3R0_0PAC0"
export const leet = (name) => name.replace(/\.[a-z0-9]+$/i, '').replace(/\s*\(\d+\)$/, '')
  .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/(\d{2,})([a-z])/g, '$1 $2').split(/[\s_\-]+/).filter(Boolean).join('_').toUpperCase()
  .replace(/O/g, '0').replace(/I/g, '1').replace(/E/g, '3').replace(/S/g, '5');

export const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export async function loadTracks() {
  const res = await fetch('data/tracks.json', { cache: 'no-cache' });
  const list = await res.json();
  return list.map((t) => ({
    ...t,
    id: slug(t.file),
    title: t.title || t.file.replace(/\.[^.]+$/, ''),
    tags: [t.tag || 'BEAT'],
    dur: t.dur || 0,
  }));
}
export const fmt = (s) => {
  if (!isFinite(s)) return '0:00';
  s = Math.max(0, Math.floor(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
