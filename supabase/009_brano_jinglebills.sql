-- Aggiunge J1NGL3B1LL5 in cima alla tracklist del sito musicale.
-- Da lanciare nel progetto Supabase del SITO MUSICALE (non in "cela clash tracker"), dopo aver unito la PR.
-- Si può rilanciare senza danni.
insert into public.tracks (id, title, year, tag, dur, src, position)
select 'jinglebills', 'J1NGL3B1LL5', 2026, 'BEAT', 128, 'assets/audio/jinglebills.mp3',
       coalesce(min(position), 1) - 1
from public.tracks
on conflict (id) do nothing;

select position, id, title, year, dur from public.tracks order by position, created_at limit 5;
