-- Migration 156: times an organiser confirms are never overwritten by an import (27 Dec 2026).
-- John Melrose (Monday Club Events) reported Blue Room Sessions: Ken Haddock & John McCullough, Harrison Chambers
-- Belfast, Wed 30 Dec, shown at 8am because Visit Belfast lists 8am; real times doors 8pm, music 8.30-10.30pm. Our
-- importers re-read sources every day and would put 8am back. A row whose details say time_source = 'organiser' keeps
-- its start and doors on every update, unless the update itself carries a new organiser confirmation (a new
-- details.time_confirmed_at). One rule in the database covers every importer.
create or replace function public.keep_organiser_times() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.details->>'time_source' = 'organiser'
     and (new.details->>'time_confirmed_at') is not distinct from (old.details->>'time_confirmed_at') then
    new.start_date := old.start_date;
    new.doors_time := old.doors_time;
  end if;
  return new;
end $$;

drop trigger if exists keep_organiser_times on public.events;
create trigger keep_organiser_times before update of start_date, doors_time on public.events
  for each row execute function public.keep_organiser_times();

-- The reported gig: doors 8pm, music 8.30-10.30pm (Belfast is on GMT in December).
update public.events
set start_date = '2026-12-30 20:30:00+00',
    doors_time = '2026-12-30 20:00:00+00',
    details = coalesce(details, '{}'::jsonb) || jsonb_build_object('time_source', 'organiser', 'time_confirmed_at', now(), 'duration_hours', 2),
    updated_at = now()
where id = '00a615e5-607c-4475-a609-922384c76962';

select title, start_date, doors_time, details->>'time_source' as time_source from public.events where id = '00a615e5-607c-4475-a609-922384c76962';
