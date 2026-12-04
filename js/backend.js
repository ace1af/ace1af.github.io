// Collegamento a Supabase: login, admin, visibilità dei brani, voti.
// Se in tracks.js SUPABASE.url / anonKey sono vuoti il sito funziona come prima (niente login).
import { SUPABASE } from './tracks.js';

export const enabled = Boolean(SUPABASE.url && SUPABASE.anonKey);
let sb = null;
const BUCKET = 'audio';
// tabella mancante = aggiornamento 002 non ancora lanciato in Supabase
const missing = (error) => error && (error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST202' || /does not exist|could not find/i.test(error.message || ''));

export async function init() {
  if (!enabled) return false;
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  sb = createClient(SUPABASE.url, SUPABASE.anonKey);
  return true;
}

const ok = ({ data, error }) => { if (error) throw error; return data; };

// messaggi d'errore di Supabase → italiano
export function explain(err) {
  const m = String(err?.message || err || '');
  if (/invalid login credentials/i.test(m)) return 'EMAIL O PASSWORD SBAGLIATE';
  if (/email not confirmed/i.test(m)) return 'CONFERMA PRIMA L’EMAIL (CONTROLLA LA POSTA)';
  if (/already registered|already exists/i.test(m)) return 'EMAIL GIÀ REGISTRATA: ACCEDI';
  if (/at least 6|password should be/i.test(m)) return 'PASSWORD TROPPO CORTA (MIN. 6 CARATTERI)';
  if (/invalid.*email|unable to validate email/i.test(m)) return 'EMAIL NON VALIDA';
  if (/rate limit|too many/i.test(m)) return 'TROPPI TENTATIVI, RIPROVA TRA POCO';
  if (/row-level security|solo admin/i.test(m)) return 'OPERAZIONE NON PERMESSA';
  if (/duplicate key|already exists|resource already/i.test(m)) return 'ESISTE GIÀ UN BRANO CON QUESTO NOME';
  if (/check constraint.*year/i.test(m)) return 'ANNO NON VALIDO';
  if (/check constraint.*title/i.test(m)) return 'TITOLO VUOTO O TROPPO LUNGO (MAX 60)';
  if (/mime type|invalid_mime/i.test(m)) return 'FORMATO AUDIO NON SUPPORTATO';
  if (/failed to fetch|network/i.test(m)) return 'CONNESSIONE NON RIUSCITA';
  return m.toUpperCase() || 'ERRORE';
}

export const api = {
  async session() { return ok(await sb.auth.getSession()).session; },
  onAuth(cb) { sb.auth.onAuthStateChange((_event, session) => cb(session)); },
  async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
  /** true se serve confermare l'email prima di poter entrare */
  async signUp(email, password) {
    const data = ok(await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } }));
    return !data.session;
  },
  async signOut() { await sb.auth.signOut(); },

  async isAdmin() { return Boolean(ok(await sb.rpc('is_admin'))); },

  /** Map trackId → visible (i brani senza riga sono visibili) */
  async visibility() {
    return new Map(ok(await sb.from('track_visibility').select('track_id, visible')).map((r) => [r.track_id, r.visible]));
  },
  async setVisible(trackId, visible) {
    ok(await sb.from('track_visibility').upsert({ track_id: trackId, visible, updated_at: new Date().toISOString() }));
  },

  /** Map trackId → { avg, votes } per tutti i brani votati */
  async ratings() {
    return new Map(ok(await sb.rpc('track_ratings')).map((r) => [r.track_id, { avg: Number(r.avg), votes: Number(r.votes) }]));
  },
  /** Map trackId → stelle date dall'utente collegato */
  async myRatings() {
    return new Map(ok(await sb.from('ratings').select('track_id, stars')).map((r) => [r.track_id, r.stars]));
  },
  async rate(userId, trackId, stars) {
    ok(await sb.from('ratings').upsert(
      { user_id: userId, track_id: trackId, stars, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,track_id' },
    ));
  },
  async unrate(userId, trackId) {
    ok(await sb.from('ratings').delete().eq('user_id', userId).eq('track_id', trackId));
  },

  /* ─── brani e card gestiti dal pannello admin (aggiornamento 002) ─── */

  /** elenco brani ordinato, oppure null se la tabella non esiste ancora */
  async tracks() {
    const { data, error } = await sb.from('tracks').select('id, title, year, tag, dur, src, position').order('position').order('created_at');
    if (missing(error)) return null;
    if (error) throw error;
    return data;
  },
  async addTrack(row) { ok(await sb.from('tracks').insert(row)); },
  async updateTrack(id, patch) { ok(await sb.from('tracks').update(patch).eq('id', id)); },
  async deleteTrack(id, srcUrl) {
    ok(await sb.from('tracks').delete().eq('id', id));
    const path = storagePath(srcUrl);
    if (path) await sb.storage.from(BUCKET).remove([path]);   // gli mp3 su GitHub restano dove sono
  },
  async reorder(ids) { ok(await sb.rpc('reorder_tracks', { ids })); },

  /** card "in evidenza": array di righe { slot, track_id, title, description, style }, o null */
  async featured() {
    const { data, error } = await sb.from('featured').select('slot, track_id, title, description, style').order('slot');
    if (missing(error)) return null;
    if (error) throw error;
    return data;
  },
  async saveFeatured(row) {
    ok(await sb.from('featured').upsert({ ...row, updated_at: new Date().toISOString() }));
  },

  /** carica un file nello storage con avanzamento; restituisce l'URL pubblico */
  async upload(file, path, onProgress) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('Sessione scaduta: rientra');
    const url = `${SUPABASE.url}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;
    await new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', url);
      x.setRequestHeader('Authorization', `Bearer ${session.access_token}`);
      x.setRequestHeader('apikey', SUPABASE.anonKey);
      x.setRequestHeader('x-upsert', 'false');
      x.setRequestHeader('Content-Type', file.type || 'audio/mpeg');
      x.setRequestHeader('Cache-Control', 'max-age=31536000');
      x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      x.onload = () => {
        if (x.status >= 200 && x.status < 300) return resolve();
        let m = x.responseText; try { m = JSON.parse(m).message || m; } catch { /* testo */ }
        reject(new Error(x.status === 413 ? 'File troppo grande (max 50 MB)' : m || `Errore ${x.status}`));
      };
      x.onerror = () => reject(new Error('Connessione non riuscita'));
      x.send(file);
    });
    return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  },
};

function storagePath(srcUrl) {
  const m = /\/storage\/v1\/object\/public\/audio\/(.+)$/.exec(srcUrl || '');
  return m ? decodeURIComponent(m[1]) : null;
}
