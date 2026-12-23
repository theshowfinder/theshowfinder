-- Migration 151 (23 Dec 2026): the same show listed by a seller (Ticketmaster etc.) and by a council / tourism feed
-- with two different times on the same day (We Saw That, Brighton: 18:30 and 19:30). One is the doors time and one is
-- the show time. The nightly facts check (src/lib/timePairs.ts) keeps the seller's listing, records the earlier time
-- as doors and the later as the start, and folds the council copy into it. Returns the pairs; read-only.
create or replace function facts_time_pairs()
returns table (council_id uuid, seller_id uuid, council_start timestamptz, seller_start timestamptz)
language sql stable security definer set search_path = public as $$
  with live as (
    select e.id, e.source, e.start_date, e.merged_into, lower(v.city) city,
           lower(regexp_replace(e.title, '[^a-zA-Z0-9]+', ' ', 'g')) nt,
           (e.start_date at time zone 'Europe/London')::date d
    from events e join venues v on v.id = e.venue_id
    where e.start_date > now() and e.status in ('upcoming', 'on_sale', 'sold_out')
  )
  select a.id, b.id, a.start_date, b.start_date
  from live a
  join live b on b.nt = a.nt and b.city = a.city and b.d = a.d and b.id <> a.id
  where a.source ~ '_council$'
    and coalesce(b.source, '') !~ '_council$'
    and b.merged_into is null
    and (a.merged_into is null or a.merged_into = b.id)
    and a.start_date <> b.start_date
    and abs(extract(epoch from a.start_date - b.start_date)) between 15 * 60 and 2 * 3600
$$;
grant execute on function facts_time_pairs() to service_role;
