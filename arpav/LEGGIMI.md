# Visualizzatore clima ARPAV (versione online)

Pagina: https://ace1af.github.io/arpav/

È la stessa interfaccia del visualizzatore locale (cartella `web` del progetto locale).
L'unica differenza è da dove arrivano i dati:

- **in locale con `server.py`**: le chiamate `/api/v2/...` vanno a `server.py`, che fa da proxy;
- **online** (o con un server statico qualsiasi, per esempio `serve.py` del sito): le chiamate
  vanno alla Edge Function Supabase `arpav-proxy`, perché l'API ARPAV non manda gli header CORS
  e il browser non può chiamarla direttamente.

`app.js` lo decide da solo all'avvio (in `resolveApi()`: se è su localhost e `/__health` risponde,
usa `server.py`, altrimenti il proxy Supabase). Le tile della mappa arrivano comunque direttamente
dal WMS di ARPAV, perché le immagini non hanno bisogno di CORS.

Se modifichi l'interfaccia in locale, ricopia `web/index.html`, `web/style.css` e `web/app.js` qui,
tenendo il blocco `REMOTE_PROXY` / `resolveApi()` in cima ad `app.js`.

## Scheda «Oggi»

`ambiente.js` e `ambiente.css` aggiungono la scheda **Oggi** con dati aperti ARPAV (CC BY 4.0):

- **sulla mappa**: previsioni per le 18 zone del bollettino (posizione delle zone indicativa),
  qualità dell'aria (PM10 giornaliero o ozono orario), livelli dei fiumi con le soglie di guardia,
  pollini; clic su un simbolo per grafico e dettagli;
- **nella barra laterale**: avviso e bollettino meteo, bollettino neve e valanghe delle Dolomiti,
  serie storiche PM10 / PM2.5 dal 2002 per stazione.

Questi feed passano sempre dal proxy Supabase (percorso `/ext/<host>/...`), anche in locale con
`server.py`, che inoltra solo l'API clima. Gli indirizzi ammessi sono nella lista `EXT_FEEDS`
della funzione: per aggiungerne uno va aggiunto lì e la funzione va ripubblicata.

## Attivare il proxy (una volta sola)

Il codice è in `supabase/functions/arpav-proxy/index.ts` e va pubblicato nel progetto Supabase
"cela clash tracker" (lo stesso del tracker, `upylfcisqsjypxlwowrt`).

**Dal sito di Supabase**

1. Apri il progetto → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Nome: `arpav-proxy` (esattamente così, è nell'indirizzo che usa `app.js`).
3. Cancella il codice di esempio, incolla tutto `supabase/functions/arpav-proxy/index.ts` e premi **Deploy**.
4. Nelle impostazioni della funzione **spegni la verifica del JWT** ("Verify JWT" / "Enforce JWT
   verification"). Il browser non manda nessuna chiave: se la verifica resta accesa ogni chiamata
   risponde 401 e la pagina resta su "Non riesco a contattare il server dei dati".

**Oppure da terminale** (con la [CLI di Supabase](https://supabase.com/docs/guides/cli)):

```
supabase functions deploy arpav-proxy --no-verify-jwt --project-ref upylfcisqsjypxlwowrt
```

Prova: apri
https://upylfcisqsjypxlwowrt.supabase.co/functions/v1/arpav-proxy/api/v2/climatic-indicators?limit=1
nel browser: deve comparire del JSON.

## Cosa fa il proxy

- inoltra solo richieste **GET** che iniziano con `/api/v2/` verso `https://clima.arpa.veneto.it`;
- aggiunge gli header CORS solo per `https://ace1af.github.io` e per `localhost` / `127.0.0.1`
  (gli altri siti ricevono 403, così nessuno lo usa al posto tuo);
- tiene una piccola cache in memoria (12 ore, finché l'istanza resta attiva) e dice al browser
  di tenere le risposte per 12 ore, come la cache su disco di `server.py`.

Il piano gratuito di Supabase comprende un numero di chiamate alle Edge Functions al mese molto
più alto di quello che serve qui. Il workflow `clash-keepalive.yml` tiene già sveglio il progetto.
