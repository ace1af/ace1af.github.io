// Collegamento a Supabase: login, admin, visibilità dei brani, voti.
// Se in tracks.js SUPABASE.url / anonKey sono vuoti il sito funziona come prima (niente login).
import { SUPABASE } from './tracks.js';

export const enabled = Boolean(SUPABASE.url && SUPABASE.anonKey);
let sb = null;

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
  if (/row-level security/i.test(m)) return 'OPERAZIONE NON PERMESSA';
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
};
