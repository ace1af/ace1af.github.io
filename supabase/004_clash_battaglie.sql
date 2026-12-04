-- ─────────────────────────────────────────────────────────────
--  ace1af · aggiornamento 004 del Clash Tracker: coppe sopra 14.000, stagioni e partite
--  Da lanciare UNA volta dopo 003_clash.sql, nel progetto "cela clash tracker":
--  SQL Editor → incolla tutto → Run. Si può rilanciare.
--
--  Cosa cambia:
--   • Ladder: oltre i 14.000 il gioco conta le coppe nel trophy road stagionale (progress →
--     "seasonal-trophy-road-AAAAMM"). Ora il tracker prende il valore più alto tra i due.
--   • cr_seasons: risultato di ogni stagione della ladder (coppe finali e record del mese).
--   • cr_battles: ogni 5 minuti salva anche le ultime partite (il gioco ne tiene solo 25).
--     Per la ranked l'API dà solo vittoria/sconfitta e lega: gli scalini li ricostruisce il sito.
-- ─────────────────────────────────────────────────────────────

create table if not exists public.cr_seasons (
  tag           text not null references public.cr_players (tag) on delete cascade,
  season        text not null,            -- es. '202611'
  trophies      integer,
  best_trophies integer,
  updated_at    timestamptz not null default now(),
  primary key (tag, season)
);

create table if not exists public.cr_battles (
  tag               text not null references public.cr_players (tag) on delete cascade,
  battle_time       timestamptz not null,
  type              text,                 -- 'pathOfLegend' = ranked, 'trail' + mode 'Ladder' = ladder
  mode              text,
  league            integer,
  result            text check (result in ('win', 'loss', 'draw')),
  crowns            integer,
  opp_crowns        integer,
  starting_trophies integer,
  trophy_change     integer,
  opponent          text,
  primary key (tag, battle_time)
);
create index if not exists cr_battles_type_time on public.cr_battles (type, battle_time);

alter table public.cr_pending add column if not exists kind text not null default 'player';

alter table public.cr_seasons enable row level security;
alter table public.cr_battles enable row level security;
drop policy if exists "tutti leggono le stagioni" on public.cr_seasons;
drop policy if exists "tutti leggono le partite"  on public.cr_battles;
create policy "tutti leggono le stagioni" on public.cr_seasons for select using (true);
create policy "tutti leggono le partite"  on public.cr_battles for select using (true);
grant select on public.cr_seasons, public.cr_battles to anon, authenticated;

-- coppe ladder "vere". Sopra 14.000 il valore vive in progress → "seasonal-trophy-road-AAAAMM".
-- Le stagioni NON cambiano il 1° del mese: la chiave del mese dopo compare prima, ferma a 14.000 con record 0.
-- Quindi prendo la stagione più recente in cui il giocatore ha davvero giocato (record > 0).
create or replace function public.cr_ladder(j jsonb) returns integer
language sql immutable set search_path = public as $$
  select coalesce(
    (select greatest((j->>'trophies')::int, (v->>'trophies')::int)
       from jsonb_each(coalesce(j->'progress', '{}')) e(k, v)
      where k like 'seasonal-trophy-road-%' and coalesce((v->>'bestTrophies')::int, 0) > 0
      order by k desc limit 1),
    (j->>'trophies')::int);
$$;

create or replace function public.cr_ingest(p_tag text, j jsonb, p_ts timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  n public.cr_snapshots;
  o public.cr_snapshots;
begin
  n.tag := p_tag; n.ts := p_ts; n.res := '5m';
  n.trophies         := public.cr_ladder(j);
  n.best_trophies    := greatest((j->>'bestTrophies')::int,
                          (select max((v->>'bestTrophies')::int) from jsonb_each(coalesce(j->'progress', '{}')) e(k, v)
                            where k like 'seasonal-trophy-road-%'));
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

  -- una riga per stagione della ladder
  insert into public.cr_seasons (tag, season, trophies, best_trophies, updated_at)
  select p_tag, substr(k, length('seasonal-trophy-road-') + 1), (v->>'trophies')::int,
         nullif((v->>'bestTrophies')::int, 0), p_ts
    from jsonb_each(coalesce(j->'progress', '{}')) e(k, v)
   where k like 'seasonal-trophy-road-%' and coalesce((v->>'bestTrophies')::int, 0) > 0
  on conflict (tag, season) do update
     set trophies = excluded.trophies,
         best_trophies = greatest(public.cr_seasons.best_trophies, excluded.best_trophies),
         updated_at = excluded.updated_at;

  select * into o from public.cr_snapshots where tag = p_tag order by ts desc limit 1;
  if found and (o.trophies, o.best_trophies, o.exp_level, o.pol_league, o.pol_trophies, o.pol_rank,
                o.wins, o.losses, o.battle_count, o.three_crown_wins, o.clan_name, o.arena)
       is not distinct from
               (n.trophies, n.best_trophies, n.exp_level, n.pol_league, n.pol_trophies, n.pol_rank,
                n.wins, n.losses, n.battle_count, n.three_crown_wins, n.clan_name, n.arena) then
    return;
  end if;

  n.id := nextval('public.cr_snapshots_id_seq');
  insert into public.cr_snapshots select n.*;
end $$;

-- salva le ultime partite (quelle già salvate vengono ignorate)
create or replace function public.cr_ingest_battles(p_tag text, arr jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.cr_battles (tag, battle_time, type, mode, league, result, crowns, opp_crowns,
                                 starting_trophies, trophy_change, opponent)
  select p_tag,
         to_timestamp(b->>'battleTime', 'YYYYMMDD"T"HH24MISS.MS"Z"')::timestamp at time zone 'UTC',
         b->>'type', b->'gameMode'->>'name', (b->>'leagueNumber')::int,
         case when (b->'team'->0->>'crowns')::int > (b->'opponent'->0->>'crowns')::int then 'win'
              when (b->'team'->0->>'crowns')::int < (b->'opponent'->0->>'crowns')::int then 'loss'
              else 'draw' end,
         (b->'team'->0->>'crowns')::int, (b->'opponent'->0->>'crowns')::int,
         (b->'team'->0->>'startingTrophies')::int, (b->'team'->0->>'trophyChange')::int,
         b->'opponent'->0->>'name'
    from jsonb_array_elements(case when jsonb_typeof(arr) = 'array' then arr else '[]' end) b
  on conflict (tag, battle_time) do nothing;
end $$;

-- ogni 5 minuti: elabora le risposte e manda nuove richieste (profilo + ultime partite)
create or replace function public.cr_poll()
returns void language plpgsql security definer set search_path = public, extensions as $$
declare
  k   text;
  p   record;
  rid bigint;
  u   text;
begin
  for p in
    select q.request_id, q.tag, q.kind, r.status_code, r.content, r.error_msg, r.created
      from public.cr_pending q join net._http_response r on r.id = q.request_id
     order by r.created
  loop
    if p.status_code = 200 then
      if p.kind = 'battlelog' then
        perform public.cr_ingest_battles(p.tag, p.content::jsonb);
      else
        perform public.cr_ingest(p.tag, p.content::jsonb, p.created);
      end if;
    else
      update public.cr_players
         set last_error = p.kind || ' ' || coalesce(p.status_code::text, '') || ' ' || left(coalesce(p.error_msg, p.content, ''), 300),
             last_checked = p.created
       where tag = p.tag;
    end if;
    delete from public.cr_pending where request_id = p.request_id;
  end loop;
  delete from public.cr_pending where sent_at < now() - interval '1 hour';

  select decrypted_secret into k from vault.decrypted_secrets where name = 'cr_api_key' limit 1;
  if k is null then raise exception 'manca la chiave: select vault.create_secret(''...'', ''cr_api_key'');'; end if;

  for p in select tag from public.cr_players where active loop
    u := 'https://proxy.royaleapi.dev/v1/players/' || replace(p.tag, '#', '%23');
    rid := net.http_get(url := u,
      headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Accept', 'application/json'),
      timeout_milliseconds := 20000);
    insert into public.cr_pending (request_id, tag, kind) values (rid, p.tag, 'player');
    rid := net.http_get(url := u || '/battlelog',
      headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Accept', 'application/json'),
      timeout_milliseconds := 20000);
    insert into public.cr_pending (request_id, tag, kind) values (rid, p.tag, 'battlelog');
  end loop;
end $$;

revoke execute on function public.cr_ingest(text, jsonb, timestamptz) from public, anon, authenticated;
revoke execute on function public.cr_ingest_battles(text, jsonb)      from public, anon, authenticated;
revoke execute on function public.cr_poll()                           from public, anon, authenticated;

-- pulizia una tantum: righe "segnaposto" e coppe ferme a 14.000 salvate prima di questa correzione
delete from public.cr_seasons where best_trophies is null;
delete from public.cr_snapshots
 where ts < '2026-12-04 19:30+00' and trophies = 14000 and best_trophies > 14000;

-- ricalcola subito le coppe e le stagioni dai profili già salvati
select public.cr_ingest(tag, last_data, coalesce(last_checked, now()))
  from public.cr_players where last_data is not null;
