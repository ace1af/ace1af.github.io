-- ─────────────────────────────────────────────────────────────
--  ace1af · aggiornamento 006 del Clash Tracker: pulizia automatica per non riempire il database
--  Da lanciare UNA volta nel progetto "cela clash tracker": SQL Editor → incolla tutto → Run. Si può rilanciare.
--
--  • Le risposte HTTP dell'API (profili e partite, decine di KB l'una) restano in net._http_response
--    per 6 ore anche dopo che il tracker le ha già salvate: ora si cancellano appena elaborate.
--  • Lo storico delle esecuzioni di pg_cron (cron.job_run_details) cresce di ~600 righe al giorno
--    e non si svuota da solo: si tengono solo gli ultimi 3 giorni.
-- ─────────────────────────────────────────────────────────────

create or replace function public.cr_cleanup()
returns void language plpgsql security definer set search_path = public as $$
begin
  -- risposte già elaborate (non più in attesa)
  delete from net._http_response r
   where not exists (select 1 from public.cr_pending q where q.request_id = r.id);
  -- log di pg_cron più vecchi di 3 giorni
  delete from cron.job_run_details where end_time < now() - interval '3 days';
end $$;
revoke execute on function public.cr_cleanup() from public, anon, authenticated;

select cron.schedule('cr-cleanup', '42 * * * *', 'select public.cr_cleanup()');
select public.cr_cleanup();

-- quanto spazio occupa ogni tabella (per curiosità)
select n.nspname || '.' || c.relname as tabella,
       pg_size_pretty(pg_total_relation_size(c.oid)) as spazio
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind = 'r' and n.nspname in ('public', 'net', 'cron')
 order by pg_total_relation_size(c.oid) desc;
select pg_size_pretty(pg_database_size(current_database())) as totale_database;
