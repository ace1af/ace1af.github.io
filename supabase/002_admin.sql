-- ─────────────────────────────────────────────────────────────
--  ace1af · aggiornamento 002: upload brani, ordine, card "In evidenza"
--  Da lanciare UNA volta dopo schema.sql: Supabase → SQL Editor → incolla tutto → Run.
--  Si può rilanciare senza danni (non sovrascrive titoli, ordine o card già modificati).
-- ─────────────────────────────────────────────────────────────

-- BRANI: titolo, anno, tipo, durata, file e posizione nella tracklist.
create table if not exists public.tracks (
  id         text primary key check (id ~ '^[a-z0-9-]{1,80}$'),
  title      text not null check (length(title) between 1 and 60),
  year       smallint check (year between 1990 and 2100),
  tag        text not null default 'BEAT' check (tag in ('BEAT', 'SONG', 'MIX')),
  dur        integer check (dur >= 0),
  src        text not null,                 -- 'assets/audio/…' (file su GitHub) oppure URL dello storage Supabase
  position   integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.tracks enable row level security;
drop policy if exists "tutti leggono i brani visibili" on public.tracks;
drop policy if exists "solo admin modifica i brani" on public.tracks;
create policy "tutti leggono i brani visibili" on public.tracks
  for select using (not public.is_hidden(id) or public.is_admin());
create policy "solo admin modifica i brani" on public.tracks
  for all using (public.is_admin()) with check (public.is_admin());

-- quando un brano viene eliminato spariscono anche voti, visibilità e card collegate
create or replace function public.cleanup_track() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.ratings where track_id = old.id;
  delete from public.track_visibility where track_id = old.id;
  update public.featured set track_id = null where track_id = old.id;
  return old;
end $$;

-- riordino della tracklist in un colpo solo (solo admin)
create or replace function public.reorder_tracks(ids text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'solo admin' using errcode = '42501'; end if;
  update public.tracks t set position = x.ord
  from unnest(ids) with ordinality as x(id, ord) where t.id = x.id;
end $$;

-- CARD "IN EVIDENZA": 4 posti, ognuno con brano, titolo, descrizione e stile.
create table if not exists public.featured (
  slot        smallint primary key check (slot between 1 and 4),
  track_id    text,
  title       text check (length(title) <= 40),
  description text check (length(description) <= 400),
  style       text not null default 'paper' check (style in ('paper', 'chrome', 'black', 'orange', 'lines')),
  updated_at  timestamptz not null default now()
);
alter table public.featured enable row level security;
drop policy if exists "tutti leggono le card" on public.featured;
drop policy if exists "solo admin modifica le card" on public.featured;
create policy "tutti leggono le card" on public.featured for select using (true);
create policy "solo admin modifica le card" on public.featured
  for all using (public.is_admin()) with check (public.is_admin());

drop trigger if exists cleanup_track on public.tracks;
create trigger cleanup_track after delete on public.tracks
  for each row execute function public.cleanup_track();

-- STORAGE: cartella pubblica "audio" per gli mp3 caricati dal sito (max 50 MB a file).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('audio', 'audio', true, 52428800, array['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/flac'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "admin carica audio" on storage.objects;
drop policy if exists "admin modifica audio" on storage.objects;
drop policy if exists "admin elimina audio" on storage.objects;
create policy "admin carica audio" on storage.objects for insert to authenticated
  with check (bucket_id = 'audio' and public.is_admin());
create policy "admin modifica audio" on storage.objects for update to authenticated
  using (bucket_id = 'audio' and public.is_admin()) with check (bucket_id = 'audio' and public.is_admin());
create policy "admin elimina audio" on storage.objects for delete to authenticated
  using (bucket_id = 'audio' and public.is_admin());

-- PERMESSI (i progetti nuovi non li danno in automatico)
grant select on public.tracks, public.featured to anon, authenticated;
grant insert, update, delete on public.tracks, public.featured to authenticated;
grant execute on function public.reorder_tracks(text[]) to authenticated;
revoke execute on function public.cleanup_track() from public, anon, authenticated;

-- I 42 BRANI GIÀ PUBBLICATI (se ci sono già non vengono toccati)
insert into public.tracks (id, title, year, tag, dur, src, position) values
  ('5un5cr33n', '5UN5CR33N', 2026, 'BEAT', 84, 'assets/audio/5UN5CR33N.mp3', 1),
  ('swagnem8', '5WAGN3M8', 2026, 'BEAT', 103, 'assets/audio/Swagnem8.mp3', 2),
  ('666one', '666_0N3', 2026, 'BEAT', 92, 'assets/audio/666one.mp3', 3),
  ('aleale2', 'AL3AL32', 2026, 'BEAT', 55, 'assets/audio/Aleale2.mp3', 4),
  ('cr0wnnn', 'CR0WNNN', 2026, 'BEAT', 117, 'assets/audio/CR0WNNN.mp3', 5),
  ('divine', 'D1V1N3', 2026, 'BEAT', 151, 'assets/audio/divine.mp3', 6),
  ('d2425', 'D2425', 2026, 'BEAT', 112, 'assets/audio/D2425.mp3', 7),
  ('danger555', 'DANG3R555', 2026, 'BEAT', 86, 'assets/audio/Danger555.mp3', 8),
  ('drugz', 'DRUGZ', 2026, 'BEAT', 82, 'assets/audio/Drugz.mp3', 9),
  ('garden6', 'GARD3N6', 2026, 'BEAT', 71, 'assets/audio/garden6.mp3', 10),
  ('graveyard3', 'GRAV3YARD3', 2026, 'BEAT', 163, 'assets/audio/Graveyard3.mp3', 11),
  ('lollipop2', 'L0LL1P0P2', 2026, 'BEAT', 96, 'assets/audio/Lollipop2.mp3', 12),
  ('m3rcry', 'M3RCRY', 2026, 'BEAT', 86, 'assets/audio/M3RCRY.mp3', 13),
  ('n0m3conosc3', 'N0M3C0N05C3', 2026, 'BEAT', 86, 'assets/audio/n0m3conosc3.mp3', 14),
  ('oke-1', '0K3', 2025, 'BEAT', 55, 'assets/audio/OKE (1).mp3', 15),
  ('exploit', '3XPL01T', 2025, 'BEAT', 91, 'assets/audio/EXPLOIT.mp3', 16),
  ('sch1um42', '5CH1UM42', 2025, 'BEAT', 109, 'assets/audio/SCH1UM42.mp3', 17),
  ('superior1', '5UP3R10R1', 2025, 'BEAT', 176, 'assets/audio/SUPERIOR1.mp3', 18),
  ('birch4', 'B1RCH4', 2025, 'BEAT', 78, 'assets/audio/BIRCH4.mp3', 19),
  ('carlomagnum2', 'CARL0_MAGNUM2', 2025, 'BEAT', 167, 'assets/audio/CarloMagnum2.mp3', 20),
  ('chief', 'CH13F', 2025, 'BEAT', 111, 'assets/audio/CHIEF.mp3', 21),
  ('d00msday-intro', 'D00M5DAY_1NTR0', 2025, 'BEAT', 65, 'assets/audio/D00MSDAY_INTRO.mp3', 22),
  ('dropbox-5', 'DR0PB0X_5', 2025, 'BEAT', 150, 'assets/audio/DROPBOX_5.mp3', 23),
  ('duro', 'DUR0', 2025, 'BEAT', 68, 'assets/audio/DURO.mp3', 24),
  ('ghiacciolo', 'GH1ACC10L0', 2025, 'BEAT', 75, 'assets/audio/Ghiacciolo.mp3', 25),
  ('hammer', 'HAMM3R', 2025, 'BEAT', 54, 'assets/audio/Hammer.mp3', 26),
  ('koff1n', 'K0FF1N', 2025, 'BEAT', 104, 'assets/audio/KOFF1N.mp3', 27),
  ('midn1ght', 'M1DN1GHT', 2025, 'BEAT', 78, 'assets/audio/MIDN1GHT.mp3', 28),
  ('milk-5', 'M1LK_5', 2025, 'BEAT', 109, 'assets/audio/Milk_5.mp3', 29),
  ('melodyne-recc', 'M3L0DYN3_R3CC', 2025, 'SONG', 86, 'assets/audio/Melodyne_RECC.mp3', 30),
  ('magikarp-beat', 'MAG1KARP', 2025, 'BEAT', 86, 'assets/audio/MAGIKARP_BEAT.mp3', 31),
  ('neroopaco', 'N3R0_0PAC0', 2025, 'BEAT', 196, 'assets/audio/NeroOpaco.mp3', 32),
  ('ridg3', 'R1DG3', 2025, 'BEAT', 100, 'assets/audio/RIDG3.mp3', 33),
  ('tristemorte', 'TR15T3_M0RT3', 2025, 'BEAT', 81, 'assets/audio/TristeMorte.mp3', 34),
  ('virus-2-1', 'V1RU5_2', 2025, 'BEAT', 106, 'assets/audio/VIRUS_2 (1).mp3', 35),
  ('w0w-2', 'W0W', 2025, 'BEAT', 53, 'assets/audio/W0W (2).mp3', 36),
  ('setelefonando4', '53T3L3F0NAND04', 2024, 'BEAT', 109, 'assets/audio/SETELEFONANDO4.mp3', 37),
  ('aalfa', 'AALFA', 2024, 'BEAT', 64, 'assets/audio/AALFA.mp3', 38),
  ('cybertruck-1', 'CYB3RTRUCK', 2024, 'BEAT', 107, 'assets/audio/CYBERTRUCK (1).mp3', 39),
  ('homicide', 'H0M1C1D3', 2024, 'BEAT', 104, 'assets/audio/HOMICIDE.mp3', 40),
  ('xanax7', 'XANAX7', 2024, 'BEAT', 119, 'assets/audio/XANAX7.mp3', 41),
  ('site-1', '51T3_1', 2021, 'BEAT', 122, 'assets/audio/site_1.mp3', 42)
on conflict (id) do nothing;
