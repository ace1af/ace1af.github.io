-- ─────────────────────────────────────────────────────────────
--  ace1af · aggiornamento 008 del Clash Tracker: amici nuovi senza buchi nel grafico
--  Da lanciare nel progetto "cela clash tracker": SQL Editor → incolla tutto → Run. Si può rilanciare.
--
--  Il problema: l'API dà solo il profilo di adesso, quindi un giocatore aggiunto oggi
--  avrebbe la linea che parte a metà grafico. Però il gioco ricorda le sue ultime 25 partite,
--  e da quelle si ricostruiscono le coppe ladder all'indietro (coppe di adesso − variazione di ogni partita).
--
--  Da ora cr_add_player('#TAG') fa tutto da solo:
--   1. aggiunge il giocatore (il tracker lo legge al giro successivo, entro 5 minuti);
--   2. appena ci sono profilo e partite, cr_backfill ricostruisce la ladder all'indietro,
--      fino alla partita più vecchia che il gioco ricorda, ma mai prima dell'ultimo reset di stagione;
--   3. se fa ranked e le sue partite non arrivano fino all'inizio stagione, gli mette un punto fermo
--      (lega della sua prima partita ranked, scalino 0) così la linea non salta da lega 1 a metà grafico.
--      Lo scalino giusto si sistema dopo con cr_set_step('#TAG', lega, scalino).
-- ─────────────────────────────────────────────────────────────

create or replace function public.cr_backfill(p_tag text)
returns text language plpgsql security definer set search_path = public as $$
declare
  t0     timestamptz;   -- primo profilo vero salvato
  v      integer;       -- coppe ladder (si va all'indietro)
  r_at   timestamptz;   -- ultimo reset di stagione
  oldest timestamptz;   -- partita più vecchia che il gioco ricorda
  anchor timestamptz;   -- da qui in poi la ladder è sicura
  first_ts timestamptz;
  lg     integer;
  n      integer := 0;
  b      record;
begin
  p_tag := '#' || upper(ltrim(trim(p_tag), '#'));
  select ts, trophies into t0, v from public.cr_snapshots
   where tag = p_tag and exp_level is not null order by ts limit 1;
  if t0 is null then return 'aspetto il primo profilo'; end if;
  if exists (select 1 from public.cr_snapshots where tag = p_tag and ts < t0) then return 'già fatto'; end if;

  select min(battle_time) into oldest from public.cr_battles where tag = p_tag;
  if oldest is null then return 'nessuna partita da cui ricostruire'; end if;
  select max(at) into r_at from public.cr_season_resets where at <= t0;
  anchor := greatest(oldest, coalesce(r_at, oldest));

  -- ladder: dalla più recente alla più vecchia, prima del primo profilo salvato
  first_ts := t0;
  for b in
    select battle_time, trophy_change from public.cr_battles
     where tag = p_tag and battle_time >= anchor and battle_time < t0
       and trophy_change is not null and coalesce(type, '') <> 'pathOfLegend'
     order by battle_time desc
  loop
    insert into public.cr_snapshots (tag, ts, res, trophies, trophies_min, trophies_max)
    values (p_tag, b.battle_time, '5m', v, v, v);
    v := v - b.trophy_change;
    first_ts := b.battle_time;
    n := n + 1;
  end loop;
  -- valore prima della prima partita ladder ricordata (o al reset, se le partite arrivano fin lì)
  if least(anchor, first_ts - interval '1 second') < t0 then
    insert into public.cr_snapshots (tag, ts, res, trophies, trophies_min, trophies_max)
    values (p_tag, least(anchor, first_ts - interval '1 second'), '5m', v, v, v);
  end if;

  -- ranked: se mancano partite tra inizio stagione e la più vecchia ricordata, punto fermo
  if r_at is not null and oldest > r_at
     and not exists (select 1 from public.cr_ranked_marks where tag = p_tag) then
    select league into lg from public.cr_battles
     where tag = p_tag and type = 'pathOfLegend' and league is not null order by battle_time limit 1;
    if lg is not null then
      insert into public.cr_ranked_marks (tag, at, league, steps, kind)
      values (p_tag, r_at + interval '1 second', lg, 0, 'manuale');
    end if;
  end if;

  return format('ladder ricostruita: %s partite, da %s', n, least(anchor, first_ts - interval '1 second'));
end $$;

-- lanciato ogni minuto dal job 'cr-storico-TAG' finché non ha finito (al massimo per 2 ore)
create or replace function public.cr_backfill_job(p_tag text)
returns void language plpgsql security definer set search_path = public as $$
declare
  res  text;
  t0   timestamptz;
  job  text := 'cr-storico-' || ltrim(p_tag, '#');
begin
  select min(ts) into t0 from public.cr_snapshots where tag = p_tag and exp_level is not null;
  -- aspetto un giro di polling in più dopo il primo profilo, così ci sono anche le partite
  if t0 is null or t0 > now() - interval '6 minutes' then
    if (select added_at from public.cr_players where tag = p_tag) < now() - interval '2 hours' then
      perform cron.unschedule(job);
    end if;
    return;
  end if;
  res := public.cr_backfill(p_tag);
  raise log 'cr_backfill %: %', p_tag, res;
  perform cron.unschedule(job);
end $$;

create or replace function public.cr_add_player(p_tag text)
returns void language plpgsql security definer set search_path = public as $$
declare
  t text := '#' || upper(ltrim(trim(p_tag), '#'));
begin
  if exists (select 1 from public.cr_players where tag = t) then
    update public.cr_players set active = true where tag = t;
    return;
  end if;
  insert into public.cr_players (tag) values (t);
  perform cron.schedule('cr-storico-' || ltrim(t, '#'), '* * * * *',
                        format('select public.cr_backfill_job(%L)', t));
end $$;

revoke execute on function public.cr_backfill(text)     from public, anon, authenticated;
revoke execute on function public.cr_backfill_job(text) from public, anon, authenticated;
revoke execute on function public.cr_add_player(text)   from public, anon, authenticated;
