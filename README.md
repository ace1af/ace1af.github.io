# ace1af · Beats & Songs

Sito statico (nessuna build) con tre schermate:

1. **Home**: sfera cromata "liquida" in 3D (Three.js) che reagisce alla musica via Web Audio.
2. **Tracce / In evidenza**: griglia dei brani e quattro card in evidenza (le tue scelte, poi i più votati).
3. **Player / Contatti**: player con visualizzatore, tracklist con stelline, bio e contatti.

In più (se colleghi Supabase): **login**, **voti da 1 a 5** per ogni brano condivisi tra tutti gli
account, e un **account admin** (il tuo) che decide quali brani sono visibili agli altri.

## Struttura

```
index.html            pagina unica
css/style.css         stile (colori chiari e scuri in cima, sezione :root)
js/tracks.js          ← CONFIGURAZIONE: nome, bio, email, link, brani in evidenza, chiavi Supabase
data/tracks.json      ← elenco brani (titolo, anno, tipo, durata), generato da aggiorna-brani.py
js/main.js            player, tracklist, voti, pannello admin, tema chiaro/scuro
js/backend.js         collegamento a Supabase (login, voti, visibilità, upload)
js/admin.js           pannello admin: carica brani, modifica, riordina, card in evidenza
js/sphere.js          sfera liquida (shader)
arpav/                visualizzatore clima ARPAV (vedi arpav/LEGGIMI.md)
supabase/functions/arpav-proxy/  proxy CORS per l'API ARPAV, usato da arpav/
supabase/schema.sql   tabelle e regole di sicurezza da incollare in Supabase
supabase/002_admin.sql  aggiornamento: brani, ordine e card gestiti dal sito + storage per gli mp3
assets/audio/         i file audio
aggiorna-brani.py     sincronizza data/tracks.json con la cartella assets/audio
serve.py              server locale (aggiorna anche i brani all'avvio)
```

## Provarlo in locale

Doppio clic su `serve.py` (o `python serve.py`): si apre da solo http://localhost:8000.
Per spegnerlo chiudi la finestra nera.

## Aggiungere o togliere brani

1. Metti (o togli) i file in `assets/audio/`.
2. Lancia `python aggiorna-brani.py` (o avvia `serve.py`, che lo fa da solo).
3. I brani nuovi prendono un titolo in stile C051 dal nome del file (`Nero Opaco.mp3` → `N3R0_0PAC0`,
   cioè O→0, I→1, E→3, S→5, parole separate da `_`) e l'anno dal tag dell'mp3.
   Titolo, anno e tipo (BEAT / SONG / MIX) li puoi cambiare a mano in `data/tracks.json`:
   le tue modifiche non vengono sovrascritte.

L'id di un brano (usato per voti e visibilità) è il nome del file "ripulito": se rinomini un file,
i suoi voti restano legati al vecchio nome.

## Attivare login, voti e admin (Supabase, gratis) — una volta sola

1. Vai su https://supabase.com, crea un account e un **nuovo progetto** (scegli una regione europea).
2. Nel progetto apri **SQL Editor** → **New query**, incolla tutto `supabase/schema.sql` e premi **Run**.
3. Apri **Project Settings → API** e copia **Project URL** e la chiave **anon public**.
   Incollale in `js/tracks.js`, nella sezione `SUPABASE`:
   ```js
   export const SUPABASE = {
     url: 'https://xxxxxxxx.supabase.co',
     anonKey: 'eyJhbGciOi...',
   };
   ```
   La chiave *anon* è fatta apposta per stare nel sito pubblico. **Non** mettere mai la chiave
   *service_role*.
4. In **Authentication → URL Configuration** metti come *Site URL* l'indirizzo del sito
   (per le prove `http://localhost:8000`; quando lo pubblichi aggiungi anche quello vero
   in *Redirect URLs*). Serve per il link dell'email di conferma.
5. Apri il sito, premi **LOGIN → REGISTRATI** con la tua email, conferma dall'email e accedi.
6. Torna in **SQL Editor** e rendi admin il tuo account (metti la tua email):
   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'LA_TUA_EMAIL' on conflict do nothing;
   ```
   Ricarica il sito: il pulsante in alto diventa arancione **ADMIN**.

### Cosa può fare chi

| | senza login | account normale | admin (tu) |
|---|---|---|---|
| ascoltare i brani visibili | ✓ | ✓ | ✓ |
| vedere media e numero di voti | ✓ | ✓ | ✓ |
| votare da 1 a 5 (e cambiare/togliere il proprio voto) | | ✓ | ✓ |
| vedere i brani nascosti | | | ✓ |
| rendere un brano visibile / nascosto (pulsante ON/OFF in tracklist) | | | ✓ |

Le regole sono nel database, non solo nella pagina: anche smanettando con il browser nessuno può
votare a nome di altri, votare brani nascosti, nascondere brani o diventare admin.

**Limite da sapere:** "nascosto" toglie il brano dal sito, dagli elenchi e dalle medie, ma l'mp3
resta un file pubblico in `assets/audio/`: chi conosce l'indirizzo esatto del file può ancora
scaricarlo. Per i brani davvero privati, non caricarli online finché non sono pronti.

## Pannello admin (dopo aver lanciato `supabase/002_admin.sql`)

Entra con il tuo account admin: nella sezione Player compare la barra arancione.

- **+ CARICA BRANI**: trascina uno o più mp3 (max 50 MB l'uno). Titolo in stile C051, anno (dal tag
  dell'mp3) e durata si compilano da soli e puoi correggerli prima di caricare. Se togli
  "pubblica subito" restano nascosti finché non li accendi con ON/OFF. I file finiscono nello
  storage di Supabase (piano gratuito: 1 GB di spazio).
- **⠿ trascina** una riga della tracklist per cambiare l'ordine: si salva da solo.
- **✎** su una riga: cambia titolo (pulsante C051 per riscriverlo nello stile), anno, tipo, oppure elimina.
- **✎ MODIFICA** su una card "In evidenza" (passaci sopra col mouse): scegli il brano, scrivi titolo e
  testo direttamente sulla card, seleziona delle parole e premi ✱ EVIDENZIA per colorarle, scegli
  lo stile (CARTA, CROMO, NERO, ARANCIO, LINEE). ↺ AUTO rimette il testo automatico con i voti.

Da quando lanci l'aggiornamento 002, l'elenco dei brani lo legge il sito dal database (e lo modifichi
dal pannello). `data/tracks.json` fa da riserva se Supabase non risponde, e in più i brani con
`"repo": true` (quelli nuovi aggiunti da `aggiorna-brani.py`) compaiono in cima alla tracklist anche se
il database non li ha: niente SQL da lanciare. La prima volta che entri come admin vengono salvati nel
database, e da lì li modifichi, riordini o elimini dal pannello come tutti gli altri.

## Clash Tracker (`/clash`)

Pagina con l'andamento dei trofei Clash Royale (ladder e ranked), su `ace1af.github.io/clash`.
Usa un progetto Supabase a parte, "cela clash tracker" (indirizzo e chiave in `clash/clash.js`). Per attivarla una volta, in quel progetto:

1. Supabase → Database → Extensions: attiva `pg_cron` e `pg_net`.
2. SQL Editor: `select vault.create_secret('CHIAVE_API_CLASH', 'cr_api_key');` (la chiave non va mai nel repository).
3. SQL Editor: incolla `supabase/003_clash.sql` → Run.

4. Poi incolla anche `supabase/004_clash_battaglie.sql` → Run (coppe sopra 14.000, stagioni, partite ranked).
5. E `supabase/005_clash_scalini.sql` → Run. Calibrare gli scalini: `select public.cr_set_step('#TAG', lega, scalino);` — inizio stagione: `select public.cr_set_season_start('AAAA-MM-GG HH:MM+00');`
6. E `supabase/006_clash_pulizia.sql` → Run (pulizia automatica, così il database non si riempie).
7. E `supabase/007_clash_reset_stagione.sql` → Run (reset di stagione istantaneo: sopra 14.000 → 14.000, ranked → lega 1 scalino 1, il primo lunedì del mese alle 09:00 UTC; corregge anche il 7 dicembre 2026).

Aggiungere un amico: `select public.cr_add_player('#TAG');` nel SQL Editor.
