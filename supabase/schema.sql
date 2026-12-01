-- ─────────────────────────────────────────────────────────────
--  ace1af · database per login, admin, visibilità brani e voti
--  Incollalo tutto in Supabase → SQL Editor → Run (si può rilanciare).
-- ─────────────────────────────────────────────────────────────

-- ADMIN: chi è qui dentro vede i brani nascosti e decide cosa è visibile.
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.admins enable row level security;
drop policy if exists "admin vede se stesso" on public.admins;
create policy "admin vede se stesso" on public.admins
  for select using (user_id = auth.uid());
-- nessuna policy di insert/update/delete: gli admin si aggiungono solo dal SQL Editor.

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
grant execute on function public.is_admin() to anon, authenticated;

-- VISIBILITÀ: un brano senza riga qui è visibile. visible = false lo nasconde a tutti tranne all'admin.
create table if not exists public.track_visibility (
  track_id   text primary key,
  visible    boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.track_visibility enable row level security;
drop policy if exists "tutti leggono" on public.track_visibility;
drop policy if exists "solo admin scrive" on public.track_visibility;
create policy "tutti leggono" on public.track_visibility
  for select using (true);
create policy "solo admin scrive" on public.track_visibility
  for all using (public.is_admin()) with check (public.is_admin());

create or replace function public.is_hidden(t text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.track_visibility where track_id = t and not visible);
$$;

-- VOTI: un voto da 1 a 5 per account e per brano.
create table if not exists public.ratings (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  track_id   text not null,
  stars      smallint not null check (stars between 1 and 5),
  updated_at timestamptz not null default now(),
  primary key (user_id, track_id)
);
alter table public.ratings enable row level security;
drop policy if exists "vedo i miei voti" on public.ratings;
drop policy if exists "voto per me" on public.ratings;
drop policy if exists "cambio i miei voti" on public.ratings;
drop policy if exists "tolgo i miei voti" on public.ratings;
create policy "vedo i miei voti" on public.ratings
  for select using (user_id = auth.uid());
create policy "voto per me" on public.ratings
  for insert with check (user_id = auth.uid() and (not public.is_hidden(track_id) or public.is_admin()));
create policy "cambio i miei voti" on public.ratings
  for update using (user_id = auth.uid())
  with check (user_id = auth.uid() and (not public.is_hidden(track_id) or public.is_admin()));
create policy "tolgo i miei voti" on public.ratings
  for delete using (user_id = auth.uid());

-- MEDIE: visibili a tutti (anche senza login), senza rivelare chi ha votato cosa.
create or replace function public.track_ratings()
returns table (track_id text, avg numeric, votes bigint)
language sql stable security definer set search_path = public as $$
  select r.track_id, round(avg(r.stars)::numeric, 1), count(*)
  from public.ratings r
  where not public.is_hidden(r.track_id) or public.is_admin()
  group by r.track_id;
$$;
grant execute on function public.track_ratings() to anon, authenticated;

-- PERMESSI: i progetti Supabase nuovi non li danno in automatico alle tabelle create a mano.
-- (Chi può fare cosa riga per riga lo decidono comunque le policy qui sopra.)
grant usage on schema public to anon, authenticated;
grant select on public.track_visibility to anon, authenticated;
grant insert, update, delete on public.track_visibility to authenticated;
grant select on public.admins to authenticated;
grant select, insert, update, delete on public.ratings to authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.is_hidden(text) to anon, authenticated;
grant execute on function public.track_ratings() to anon, authenticated;

-- ─────────────────────────────────────────────────────────────
--  DOPO esserti registrato sul sito con la tua email, rendi admin il tuo account
--  (sostituisci l'email e lancia solo questa riga):
--
--  insert into public.admins (user_id) select id from auth.users where email = 'LA_TUA_EMAIL' on conflict do nothing;
-- ─────────────────────────────────────────────────────────────
