-- ─────────────────────────────────────────────────────────────
--  ace1af · aggiornamento 007 del Clash Tracker: reset di stagione istantaneo
--  Da lanciare UNA volta dopo 006, nel progetto "cela clash tracker":
--  SQL Editor → incolla tutto → Run. Si può rilanciare.
--
--  Prima: al cambio stagione il tracker continuava a mostrare le coppe della stagione vecchia
--  finché il giocatore non giocava la prima partita (solo allora il gioco riempie la chiave nuova),
--  e la ranked restava nella lega vecchia fino alla prima ranked. Il "crollo" arrivava in ritardo.
--
--  Ora:
--   • cr_season_resets = calendario dei reset. Il tracker lo riempie da solo:
--     primo lunedì del mese alle 09:00 UTC (10:00 in Italia d'inverno), stagione = AAAAMM di quel giorno.
--   • All'ora del reset: chi era sopra 14.000 scende subito a 14.000, e la ranked di tutti
--     riparte da lega 1, scalino 1. Le partite successive continuano da lì.
--   • Paracadute se Supercell cambia il calendario:
--       - se qualcuno gioca già nella stagione nuova prima del previsto, il reset scatta da solo in quel momento;
--       - a mano:  select public.cr_set_season_start('2027-01-04 09:00+00');
--         (crea / sposta il reset e, se l'ora è già passata, corregge subito i dati).
--   • Questo script corregge anche i dati del reset del 7 dicembre 2026.
-- ─────────────────────────────────────────────────────────────

create table if not exists public.cr_season_resets (
  at         timestamptz primary key,
  season_key text not null,                         -- es. '202612' = chiave "seasonal-trophy-road-202612"
  source     text not null default 'calendario' check (source in ('calendario', 'rilevato', 'manuale')),
  applied_at timestamptz                            -- quando il tracker ha azzerato coppe e ranked
);
alter table public.cr_season_resets enable row level security;
drop policy if exists "tutti leggono i reset" on public.cr_season_resets;
create policy "tutti leggono i reset" on public.cr_season_resets for select using (true);
grant select on public.cr_season_resets to anon, authenticated;

-- primo lunedì del mese, 09:00 UTC
create or replace function public.cr_first_monday(p_day date) returns timestamptz
language sql immutable set search_path = public as $$
  select ((date_trunc('month', p_day)::date
           + (8 - extract(isodow from date_trunc('month', p_day))::int) % 7)::timestamp
          + time '09:00') at time zone 'UTC';
$$;

-- stagione ladder in corso a una certa ora (null se non c'è ancora nessun reset registrato)
create or replace function public.cr_season_key_at(p_ts timestamptz) returns text
language sql stable set search_path = public as $$
  select season_key from public.cr_season_resets where at <= p_ts order by at desc limit 1;
$$;

-- coppe ladder "vere". Sopra 14.000 il valore vive in progress → "seasonal-trophy-road-AAAAMM".
-- Se si sa qual è la stagione in corso si usa quella (anche se il giocatore non ci ha ancora giocato:
-- vale 14.000) e mai una stagione precedente; altrimenti la più recente in cui ha giocato (record > 0).
drop function if exists public.cr_ladder(jsonb);
create or replace function public.cr_ladder(j jsonb, p_key text default null) returns integer
language sql immutable set search_path = public as $$
  select coalesce(
    (select greatest((j->>'trophies')::int, (v->>'trophies')::int)
       from jsonb_each(coalesce(j->'progress', '{}')) e(k, v)
      where k like 'seasonal-trophy-road-%'
        and (p_key is null or k >= 'seasonal-trophy-road-' || p_key)
        and (coalesce((v->>'bestTrophies')::int, 0) > 0
             or (k = 'seasonal-trophy-road-' || p_key and (j->>'trophies')::int >= 14000))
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
  n.trophies         := public.cr_ladder(j, public.cr_season_key_at(p_ts));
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

-- applica un reset: coppe sopra 14.000 → 14.000 all'ora del reset, ranked → lega 1 scalino 1.
-- Corregge anche i dati già salvati dopo quell'ora (si può rilanciare senza danni).
create or replace function public.cr_apply_reset(p_at timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  p   record;
  fb  timestamptz;   -- prima partita con coppe (non ranked) dopo il reset
  old integer;       -- coppe a fine stagione
begin
  for p in select tag from public.cr_players loop
    select trophies into old from public.cr_snapshots
     where tag = p.tag and ts < p_at order by ts desc limit 1;
    if old is null or old <= 14000 then continue; end if;   -- sotto 14.000 il reset non tocca le coppe

    select min(battle_time) into fb from public.cr_battles
     where tag = p.tag and battle_time >= p_at and trophy_change is not null
       and coalesce(type, '') <> 'pathOfLegend';

    -- dal reset alla prima partita: valeva 14.000, non le coppe vecchie
    update public.cr_snapshots
       set trophies = 14000, trophies_min = 14000, trophies_max = 14000
     where tag = p.tag and ts >= p_at and (fb is null or ts < fb) and trophies > 14000;
    -- righe compattate che mescolano prima/dopo la prima partita: il massimo vecchio non vale più
    if fb is not null then
      update public.cr_snapshots
         set trophies_max = trophies, trophies_min = least(trophies_min, 14000)
       where tag = p.tag and ts >= fb and ts < fb + interval '1 day'
         and trophies_max >= old and trophies < old;
    end if;

    -- punto esatto del crollo a 14.000
    if not exists (select 1 from public.cr_snapshots where tag = p.tag and ts = p_at) then
      insert into public.cr_snapshots (tag, ts, res, trophies, trophies_min, trophies_max, best_trophies, exp_level,
                                       pol_league, pol_trophies, pol_rank, wins, losses, battle_count,
                                       three_crown_wins, donations, clan_name, arena)
      select tag, p_at, '5m', 14000, 14000, 14000, best_trophies, exp_level,
             pol_league, pol_trophies, pol_rank, wins, losses, battle_count,
             three_crown_wins, donations, clan_name, arena
        from public.cr_snapshots where tag = p.tag and ts < p_at order by ts desc limit 1;
    end if;
  end loop;

  -- ranked: tutti ripartono da lega 1, scalino 1
  delete from public.cr_ranked_marks where tag is null and kind = 'stagione' and at = p_at;
  insert into public.cr_ranked_marks (tag, at, league, steps, kind) values (null, p_at, 1, 1, 'stagione');
  -- i reset "auto" per giocatore subito dopo sono doppioni (e cancellerebbero le partite già giocate)
  delete from public.cr_ranked_marks where kind = 'auto' and at >= p_at and at < p_at + interval '3 days';

  update public.cr_season_resets set applied_at = now() where at = p_at;
end $$;

-- ogni 5 minuti: tiene pronto il calendario, nota stagioni partite in anticipo, applica i reset arrivati
create or replace function public.cr_season_tick()
returns void language plpgsql security definer set search_path = public as $$
declare
  m    date;
  t    timestamptz;
  cur  text;
  newk text;
  r    record;
begin
  -- calendario: questo mese e il prossimo (salvo che ci sia già un reset vicino, es. messo a mano)
  foreach m in array array[date_trunc('month', now())::date, (date_trunc('month', now()) + interval '1 month')::date] loop
    t := public.cr_first_monday(m);
    if not exists (select 1 from public.cr_season_resets
                    where at between t - interval '10 days' and t + interval '10 days'
                       or season_key = to_char(t at time zone 'UTC', 'YYYYMM')) then
      insert into public.cr_season_resets (at, season_key, source)
      values (t, to_char(t at time zone 'UTC', 'YYYYMM'), 'calendario');
    end if;
  end loop;

  -- qualcuno gioca già in una stagione più nuova di quella attesa → il reset è arrivato prima
  cur := public.cr_season_key_at(now());
  select max(substr(k, length('seasonal-trophy-road-') + 1)) into newk
    from public.cr_players p, jsonb_each(coalesce(p.last_data->'progress', '{}')) e(k, v)
   where k like 'seasonal-trophy-road-%' and coalesce((v->>'bestTrophies')::int, 0) > 0;
  if cur is not null and newk > cur then
    -- ora del reset = prima partita con coppe dell'ultima ora di chi gioca già nella stagione nuova
    select coalesce(min(b.battle_time), now()) into t
      from public.cr_battles b join public.cr_players p using (tag)
     where b.battle_time > now() - interval '1 hour' and b.trophy_change is not null
       and coalesce(b.type, '') <> 'pathOfLegend'
       and coalesce((p.last_data->'progress'->('seasonal-trophy-road-' || newk)->>'bestTrophies')::int, 0) > 0;
    delete from public.cr_season_resets where applied_at is null and at > now() and season_key = newk;
    insert into public.cr_season_resets (at, season_key, source) values (t, newk, 'rilevato')
    on conflict (at) do nothing;
  end if;

  for r in select at from public.cr_season_resets where at <= now() and applied_at is null order by at loop
    perform public.cr_apply_reset(r.at);
  end loop;
end $$;

-- a mano: fissa (o sposta) un reset. Se l'ora è già passata corregge subito i dati.
create or replace function public.cr_set_season_start(p_at timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.cr_season_resets
   where at <> p_at and applied_at is null and at between p_at - interval '10 days' and p_at + interval '10 days';
  insert into public.cr_season_resets (at, season_key, source)
  values (p_at, to_char(p_at at time zone 'UTC', 'YYYYMM'), 'manuale')
  on conflict (at) do update set source = 'manuale';
  if p_at <= now() then perform public.cr_apply_reset(p_at); end if;
end $$;

-- il reset automatico per giocatore (005) resta come riserva, ma non se c'è appena stato quello globale
create or replace function public.cr_detect_season() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.last_data is not null and new.last_data is not null
     and old.last_data->'lastPathOfLegendSeasonResult' is distinct from new.last_data->'lastPathOfLegendSeasonResult'
     and not exists (select 1 from public.cr_ranked_marks
                      where tag is null and kind = 'stagione'
                        and at between coalesce(new.last_checked, now()) - interval '3 days' and coalesce(new.last_checked, now())) then
    insert into public.cr_ranked_marks (tag, at, league, steps, kind)
    values (new.tag, coalesce(new.last_checked, now()),
            (new.last_data->'currentPathOfLegendSeasonResult'->>'leagueNumber')::int, 0, 'auto');
  end if;
  return new;
end $$;

revoke execute on function public.cr_ingest(text, jsonb, timestamptz)  from public, anon, authenticated;
revoke execute on function public.cr_apply_reset(timestamptz)          from public, anon, authenticated;
revoke execute on function public.cr_season_tick()                     from public, anon, authenticated;
revoke execute on function public.cr_set_season_start(timestamptz)     from public, anon, authenticated;
revoke execute on function public.cr_detect_season()                   from public, anon, authenticated;

-- ═════════════ correzione del reset del 7 dicembre 2026 ═════════════
-- il vecchio punto fermo (lega presa dalla partita dopo, scalino 0) viene sostituito da lega 1 scalino 1
insert into public.cr_season_resets (at, season_key, source)
values ('2026-12-07 09:00+00', '202612', 'calendario')
on conflict (at) do update set applied_at = null;
select public.cr_season_tick();

-- ricalcola subito le coppe attuali con la regola nuova
select public.cr_ingest(tag, last_data, now()) from public.cr_players where last_data is not null;

select cron.schedule('cr-season', '*/5 * * * *', 'select public.cr_season_tick()');

-- controllo: reset in calendario e coppe di ognuno prima / dopo il 7 dicembre
select at, season_key, source, applied_at from public.cr_season_resets order by at;
select p.name,
       (select trophies from public.cr_snapshots s where s.tag = p.tag and s.ts <  '2026-12-07 09:00+00' order by ts desc limit 1) as fine_stagione,
       (select trophies from public.cr_snapshots s where s.tag = p.tag and s.ts >= '2026-12-07 09:00+00' order by ts       limit 1) as al_reset,
       (select trophies from public.cr_snapshots s where s.tag = p.tag                                    order by ts desc limit 1) as adesso
  from public.cr_players p order by adesso desc nulls last;
