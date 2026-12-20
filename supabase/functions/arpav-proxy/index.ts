// Edge Function "arpav-proxy" — proxy di sola lettura verso l'API di clima.arpa.veneto.it.
//
// Perché: l'API ARPAV non manda gli header CORS, quindi il visualizzatore pubblicato su
// GitHub Pages (/arpav/) non può chiamarla direttamente dal browser. Questa funzione
// inoltra le GET su /api/v2/... e aggiunge gli header CORS (solo per i siti ammessi).
//
// Indirizzo: https://<progetto>.supabase.co/functions/v1/arpav-proxy/api/v2/...
// Va pubblicata con "Verify JWT" SPENTO (il browser non manda chiavi), vedi README.

const UPSTREAM = Deno.env.get('ARPAV_UPSTREAM') ?? 'https://clima.arpa.veneto.it';
const ALLOWED_ORIGINS = [
  'https://ace1af.github.io',
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];
const CACHE_SECONDS = 12 * 3600; // come la cache su disco di server.py
const MAX_ENTRIES = 400;          // cache in memoria (vive finché l'istanza resta calda)
const MAX_BODY = 2_000_000;       // non tiene in memoria risposte più grandi di ~2 MB

type Entry = { t: number; status: number; ctype: string; body: ArrayBuffer };
const cache = new Map<string, Entry>();

function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  return ALLOWED_ORIGINS.some((o) => (typeof o === 'string' ? o === origin : o.test(origin))) ? origin : null;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = { 'Vary': 'Origin' };
  const ok = allowedOrigin(origin);
  if (ok) {
    h['Access-Control-Allow-Origin'] = ok;
    h['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function reply(status: number, ctype: string, body: BodyInit | null, origin: string | null, extra: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': ctype, ...corsHeaders(origin), ...extra },
  });
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return reply(204, 'text/plain', null, origin);
  if (req.method !== 'GET') return reply(405, 'application/json', '{"detail":"Solo GET"}', origin);
  // Le chiamate da un sito non ammesso non ricevono gli header CORS e quindi falliscono
  // nel browser; le blocchiamo anche qui per non consumare invocazioni inutili.
  if (origin && !allowedOrigin(origin)) return reply(403, 'application/json', '{"detail":"Origine non ammessa"}', origin);

  const url = new URL(req.url);
  const i = url.pathname.indexOf('/api/v2/');
  if (i < 0) return reply(404, 'application/json', '{"detail":"Usa /arpav-proxy/api/v2/..."}', origin);
  const pathname = url.pathname.slice(i);
  // Solo il percorso, non la query: i grafici storici usano mann_kendall_datetime=../..
  if (pathname.split('/').some((seg) => seg === '..' || seg.toLowerCase() === '%2e%2e')) {
    return reply(400, 'application/json', '{"detail":"Percorso non valido"}', origin);
  }
  const path = pathname + url.search;

  const now = Date.now();
  const hit = cache.get(path);
  if (hit && now - hit.t < CACHE_SECONDS * 1000) {
    return reply(hit.status, hit.ctype, hit.body, origin, {
      'Cache-Control': `public, max-age=${CACHE_SECONDS}`, 'X-Cache': 'HIT',
    });
  }

  let resp: Response;
  try {
    resp = await fetch(UPSTREAM + path, {
      headers: { 'Accept': 'application/json, text/xml, */*', 'User-Agent': 'ArpavViewer/1.0 (ace1af.github.io/arpav)' },
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    const msg = JSON.stringify({ detail: `Impossibile raggiungere clima.arpa.veneto.it: ${err}` });
    return reply(502, 'application/json', msg, origin);
  }

  const ctype = resp.headers.get('Content-Type') || 'application/octet-stream';
  const body = await resp.arrayBuffer();
  if (resp.ok && body.byteLength <= MAX_BODY) {
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(path, { t: now, status: resp.status, ctype, body });
  }
  return reply(resp.status, ctype, body, origin, {
    'Cache-Control': resp.ok ? `public, max-age=${CACHE_SECONDS}` : 'no-store', 'X-Cache': 'MISS',
  });
});
