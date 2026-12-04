-- ─────────────────────────────────────────────────────────────
--  ace1af · aggiornamento 005 del Clash Tracker: punti di partenza degli scalini ranked
--  Da lanciare UNA volta dopo 004, nel progetto "cela clash tracker". Si può rilanciare.
--
--  L'API non dà gli scalini: il sito li ricostruisce dalle partite (+1 vittoria, −1 sconfitta).
--  Qui si salvano i "punti fermi" da cui ripartire il conteggio:
--   • calibrazione a mano:  select public.cr_set_step('#TAG', 4, 3);    -- lega 4, scalino 3, adesso
--   • inizio stagione:      select public.cr_set_season_start('2026-12-07 09:00+00');
--     (azzera gli scalini di tutti a quell'ora; la lega la prende dalle partite successive)
--  In più, se il gioco cambia il risultato della "stagione scorsa" di un giocatore,
--  il tracker lo nota da solo e azzera i suoi scalini.
-- ─────────────────────────────────────────────────────────────

create table if not exists public.cr_ranked_marks (
  id     bigserial primary key,
  tag    text references public.cr_players (tag) on delete cascade,  -- vuoto = tutti i giocatori
  at     timestamptz not null default now(),
  league integer,                 -- vuoto = la prende dalla partita successiva
  steps  integer not null default 0,
  kind   text not null default 'manuale' check (kind in ('manuale', 'stagione', 'auto'))
);
alter table public.cr_ranked_marks enable row level security;
drop policy if exists "tutti leggono i punti fermi" on public.cr_ranked_marks;
create policy "tutti leggono i punti fermi" on public.cr_ranked_marks for select using (true);
grant select on public.cr_ranked_marks to anon, authenticated;

create or replace function public.cr_set_step(p_tag text, p_league integer, p_steps integer, p_at timestamptz default now())
returns void language sql security definer set search_path = public as $$
  insert into public.cr_ranked_marks (tag, at, league, steps, kind)
  values ('#' || upper(ltrim(trim(p_tag), '#')), p_at, p_league, p_steps, 'manuale');
$$;

create or replace function public.cr_set_season_start(p_at timestamptz)
returns void language sql security definer set search_path = public as $$
  delete from public.cr_ranked_marks where tag is null and kind = 'stagione' and at = p_at;
  insert into public.cr_ranked_marks (tag, at, league, steps, kind) values (null, p_at, null, 0, 'stagione');
$$;

-- riconoscimento automatico del cambio stagione per ogni giocatore
create or replace function public.cr_detect_season() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.last_data is not null and new.last_data is not null
     and old.last_data->'lastPathOfLegendSeasonResult' is distinct from new.last_data->'lastPathOfLegendSeasonResult' then
    insert into public.cr_ranked_marks (tag, at, league, steps, kind)
    values (new.tag, coalesce(new.last_checked, now()),
            (new.last_data->'currentPathOfLegendSeasonResult'->>'leagueNumber')::int, 0, 'auto');
  end if;
  return new;
end $$;
drop trigger if exists cr_detect_season on public.cr_players;
create trigger cr_detect_season after update of last_data on public.cr_players
  for each row execute function public.cr_detect_season();

revoke execute on function public.cr_set_step(text, integer, integer, timestamptz) from public, anon, authenticated;
revoke execute on function public.cr_set_season_start(timestamptz)               from public, anon, authenticated;
revoke execute on function public.cr_detect_season()                             from public, anon, authenticated;
