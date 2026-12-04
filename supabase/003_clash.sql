-- ─────────────────────────────────────────────────────────────
--  ace1af · aggiornamento 003: tracker trofei Clash Royale (pagina /clash)
--  Da lanciare UNA volta: Supabase → SQL Editor → incolla tutto → Run. Si può rilanciare.
--
--  Prima di lanciarlo:
--   1) Database → Extensions: attiva "pg_cron" e "pg_net".
--   2) Nel SQL Editor salva la chiave API (NON metterla in questo file, è pubblico):
--        select vault.create_secret('LA_TUA_CHIAVE', 'cr_api_key');
--
--  Come salva i dati:
--   • ogni 5 minuti legge il profilo di ogni giocatore e salva una riga SOLO se qualcosa è cambiato;
--   • dopo 1 giorno quelle righe diventano 1 all'ora, dopo 10 giorni 1 ogni 6 ore, dopo 90 giorni 1 al giorno.
--   Ogni riga compattata tiene l'ultimo valore del periodo più il minimo e il massimo dei trofei,
--   così i picchi non si perdono.
-- ─────────────────────────────────────────────────────────────

-- GIOCATORI seguiti
create table if not exists public.cr_players (
  tag          text primary key check (tag ~ '^#[0289PYLQGRJCUV]{3,14}$'),
  name         text,
  active       boolean not null default true,
  added_at     timestamptz not null default now(),
  last_checked timestamptz,
  last_error   text,
  last_data    jsonb              -- ultimo profilo completo (per la scheda giocatore)
);

-- STORICO. res: '5m' = dato grezzo, '1h' / '6h' / '1d' = dato compattato
create table if not exists public.cr_snapshots (
  id               bigserial primary key,
  tag              text not null references public.cr_players (tag) on delete cascade,
  ts               timestamptz not null,
  res              text not null default '5m' check (res in ('5m', '1h', '6h', '1d')),
  trophies         integer,
  trophies_min     integer,
  trophies_max     integer,
  best_trophies    integer,
  exp_level        integer,
  pol_league       integer,        -- Ranked (Path of Legends): lega attuale
  pol_trophies     integer,        -- Ranked: punti/trofei della stagione
  pol_rank         integer,        -- Ranked: posizione globale, se c'è
  wins             integer,
  losses           integer,
  battle_count     integer,
  three_crown_wins integer,
  donations        integer,
  clan_name        text,
  arena            text
);
create index if not exists cr_snapshots_tag_ts on public.cr_snapshots (tag, ts);
create index if not exists cr_snapshots_res_ts on public.cr_snapshots (res, ts);

-- richieste HTTP in attesa di risposta (interno)
create table if not exists public.cr_pending (
  request_id bigint primary key,
  tag        text not null,
  sent_at    timestamptz not null default now()
);

alter table public.cr_players   enable row level security;
alter table public.cr_snapshots enable row level security;
alter table public.cr_pending   enable row level security;
drop policy if exists "tutti leggono i giocatori" on public.cr_players;
drop policy if exists "tutti leggono lo storico"  on public.cr_snapshots;
create policy "tutti leggono i giocatori" on public.cr_players   for select using (true);
create policy "tutti leggono lo storico"  on public.cr_snapshots for select using (true);
-- nei progetti nuovi le tabelle create da SQL non sono leggibili dal sito senza questo grant
grant select on public.cr_players, public.cr_snapshots to anon, authenticated;
-- nessuna policy di scrittura: scrivono solo le funzioni qui sotto (e tu dal SQL Editor).

-- salva un profilo letto dall'API, solo se è cambiato rispetto all'ultimo dato
create or replace function public.cr_ingest(p_tag text, j jsonb, p_ts timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  n public.cr_snapshots;
  o public.cr_snapshots;
begin
  n.tag := p_tag; n.ts := p_ts; n.res := '5m';
  n.trophies         := (j->>'trophies')::int;
  n.best_trophies    := (j->>'bestTrophies')::int;
  n.exp_level        := (j->>'expLevel')::int;
  n.pol_league       := (j->'currentPathOfLegendSeasonResult'->>'leagueNumber')::int;
  n.pol_trophies     := (j->'currentPathOfLegendSeasonResult'->>'trophies')::int;
  n.pol_rank         := (j->'currentPathOfLegendSeasonResult'->>'rank')::int;
  n.wins             := (j->>'wins')::int;
  n.losses           := (j->>'losses')::int;
  n.battle_count     := (j->>'battleCount')::int;
  n.three_crown_wins := (j->>'threeCrownWins')::int;
  n.donations        := (j->>'totalDonations')::int;
  n.clan_name        := j->'clan'->>'name';
  n.arena            := j->'arena'->>'name';
  n.trophies_min := n.trophies; n.trophies_max := n.trophies;

  update public.cr_players
     set name = coalesce(j->>'name', name), last_data = j, last_checked = p_ts, last_error = null
   where tag = p_tag;

  select * into o from public.cr_snapshots where tag = p_tag order by ts desc limit 1;
  if found and (o.trophies, o.best_trophies, o.exp_level, o.pol_league, o.pol_trophies, o.pol_rank,
                o.wins, o.losses, o.battle_count, o.three_crown_wins, o.clan_name, o.arena)
       is not distinct from
               (n.trophies, n.best_trophies, n.exp_level, n.pol_league, n.pol_trophies, n.pol_rank,
                n.wins, n.losses, n.battle_count, n.three_crown_wins, n.clan_name, n.arena) then
    return;   -- niente di nuovo
  end if;

  n.id := nextval('public.cr_snapshots_id_seq');
  insert into public.cr_snapshots select n.*;
end $$;

-- ogni 5 minuti: 1) elabora le risposte arrivate  2) manda le nuove richieste
create or replace function public.cr_poll()
returns void language plpgsql security definer set search_path = public, extensions as $$
declare
  k   text;
  p   record;
  rid bigint;
begin
  for p in
    select q.request_id, q.tag, r.status_code, r.content, r.error_msg, r.created
      from public.cr_pending q join net._http_response r on r.id = q.request_id
     order by r.created
  loop
    if p.status_code = 200 then
      perform public.cr_ingest(p.tag, p.content::jsonb, p.created);
    else
      update public.cr_players
         set last_error = coalesce(p.status_code::text, '') || ' ' || left(coalesce(p.error_msg, p.content, ''), 300),
             last_checked = p.created
       where tag = p.tag;
    end if;
    delete from public.cr_pending where request_id = p.request_id;
  end loop;
  delete from public.cr_pending where sent_at < now() - interval '1 hour';

  select decrypted_secret into k from vault.decrypted_secrets where name = 'cr_api_key' limit 1;
  if k is null then raise exception 'manca la chiave: select vault.create_secret(''...'', ''cr_api_key'');'; end if;

  for p in select tag from public.cr_players where active loop
    rid := net.http_get(
      url     := 'https://proxy.royaleapi.dev/v1/players/' || replace(p.tag, '#', '%23'),
      headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Accept', 'application/json'),
      timeout_milliseconds := 20000);
    insert into public.cr_pending (request_id, tag) values (rid, p.tag);
  end loop;
end $$;

-- compatta un livello nel successivo (ultimo valore del periodo + min/max trofei)
create or replace function public.cr_rollup(from_res text, to_res text, age interval, bucket_s integer)
returns void language plpgsql security definer set search_path = public as $$
declare
  cutoff timestamptz := to_timestamp(floor(extract(epoch from now() - age) / bucket_s) * bucket_s);
begin
  with src as (
    delete from public.cr_snapshots where res = from_res and ts < cutoff returning *
  ), b as (
    select *, floor(extract(epoch from ts) / bucket_s) as bk from src
  ), mm as (
    select tag, bk, min(coalesce(trophies_min, trophies)) mn, max(coalesce(trophies_max, trophies)) mx
      from b group by tag, bk
  ), last as (
    select distinct on (tag, bk) * from b order by tag, bk, ts desc
  )
  insert into public.cr_snapshots (tag, ts, res, trophies, trophies_min, trophies_max, best_trophies, exp_level,
                                   pol_league, pol_trophies, pol_rank, wins, losses, battle_count,
                                   three_crown_wins, donations, clan_name, arena)
  select l.tag, l.ts, to_res, l.trophies, mm.mn, mm.mx, l.best_trophies, l.exp_level,
         l.pol_league, l.pol_trophies, l.pol_rank, l.wins, l.losses, l.battle_count,
         l.three_crown_wins, l.donations, l.clan_name, l.arena
    from last l join mm using (tag, bk);
end $$;

create or replace function public.cr_compact()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.cr_rollup('5m', '1h', interval '1 day',   3600);
  perform public.cr_rollup('1h', '6h', interval '10 days', 21600);
  perform public.cr_rollup('6h', '1d', interval '90 days', 86400);
end $$;

-- aggiungere un amico: select public.cr_add_player('#TAG');
create or replace function public.cr_add_player(p_tag text)
returns void language sql security definer set search_path = public as $$
  insert into public.cr_players (tag) values ('#' || upper(ltrim(trim(p_tag), '#')))
  on conflict (tag) do update set active = true;
$$;

revoke execute on function public.cr_ingest(text, jsonb, timestamptz)          from public, anon, authenticated;
revoke execute on function public.cr_poll()                                    from public, anon, authenticated;
revoke execute on function public.cr_rollup(text, text, interval, integer)     from public, anon, authenticated;
revoke execute on function public.cr_compact()                                 from public, anon, authenticated;
revoke execute on function public.cr_add_player(text)                          from public, anon, authenticated;

-- primo giocatore
select public.cr_add_player('#9YPPJ8Y');

-- orari automatici
select cron.schedule('cr-poll',    '*/5 * * * *', 'select public.cr_poll()');
select cron.schedule('cr-compact', '17 * * * *',  'select public.cr_compact()');
