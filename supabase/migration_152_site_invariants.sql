-- Every seller's time for each live show on the same day (Chris, 23 Dec 2026: one import says 6, another 6.30).
-- The facts check turns these into one doors + start (src/lib/timeResolve.ts). multi_show marks a day with more than
-- one performance of the same title at the venue (matinee + evening, early + late show): those are left alone.
create or replace function facts_time_claims()
returns table (event_id uuid, title text, source text, category text, start_date timestamptz, doors_time timestamptz, multi_show boolean, claims json)
language sql stable security definer set search_path = public as $$
  with live as (
    select e.id, e.title, e.source, e.category, e.start_date, e.doors_time,
           (e.start_date at time zone 'Europe/London')::date d,
           count(*) over (partition by e.venue_id, (e.start_date at time zone 'Europe/London')::date, lower(regexp_replace(e.title, '[^a-zA-Z0-9]+', '', 'g'))) n
    from events e
    where e.start_date > now() and e.status in ('upcoming', 'on_sale', 'sold_out') and e.merged_into is null
  ),
  c as (
    select matched_event_id eid, 'see_tickets' src, event_date, substring(event_time from '(\d{1,2}:\d{2})') t, name from see_tickets_catalogue_events
      where gone_at is null and matched_event_id is not null and event_date >= current_date
    union all select matched_event_id, 'gigsberg', event_date, to_char(event_time, 'HH24:MI'), name from gigsberg_catalogue_events
      where gone_at is null and matched_event_id is not null and event_date >= current_date
    union all select matched_event_id, 'stubhub', event_date, coalesce(to_char(event_start at time zone 'Europe/London', 'HH24:MI'), substring(event_time from '(\d{1,2}:\d{2})')), name from stubhub_catalogue_events
      where gone_at is null and matched_event_id is not null and event_date >= current_date
  )
  select l.id, l.title, l.source, l.category, l.start_date, l.doors_time, l.n > 1,
         json_agg(json_build_object('source', c.src, 'hhmm', c.t, 'title', c.name))
  from live l join c on c.eid = l.id and c.event_date = l.d
  where c.t is not null and c.t <> '00:00'
  group by l.id, l.title, l.source, l.category, l.start_date, l.doors_time, l.n
  order by l.id
$$;
grant execute on function facts_time_claims() to service_role;

-- Migration 152 (23 Dec 2026): things that must stay true on the site, counted (Chris: "When we do something we need
-- to make sure it's actually done"). Each count should be 0 after the nightly facts check; anything left is shown in
-- Admin -> Health, the alert email and the Monday report (src/lib/invariants.ts). Read-only.
create or replace function site_invariants()
returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    -- A seller listing linked to a show on a different date (show not moved, or link on the wrong show).
    'seller_date_mismatch', (select count(*) from (
        select c.matched_event_id, c.event_date from see_tickets_catalogue_events c where c.gone_at is null and c.matched_event_id is not null and c.event_date >= current_date
        union all select c.matched_event_id, c.event_date from gigsberg_catalogue_events c where c.gone_at is null and c.matched_event_id is not null and c.event_date >= current_date
        union all select c.matched_event_id, c.event_date from stubhub_catalogue_events c where c.gone_at is null and c.matched_event_id is not null and c.event_date >= current_date) r
      join events e on e.id = r.matched_event_id where r.event_date <> (e.start_date at time zone 'Europe/London')::date),
    -- Seller + council listings of one show with two times not yet turned into doors + start.
    'time_pairs_pending', (select count(*) from facts_time_pairs()),
    -- A listing folded into another still showing in lists.
    'merged_in_lists', (select count(*) from listed_events_with_venue l join events e on e.id = l.id where e.merged_into is not null and l.start_date > now()),
    -- The same show twice in lists: same venue, same time, same title.
    'listed_duplicates', (select count(*) from (select l.venue_id, l.start_date, lower(regexp_replace(l.title, '[^a-zA-Z0-9]+', '', 'g')) k
        from listed_events_with_venue l where l.start_date > now() and l.status in ('upcoming', 'on_sale', 'sold_out') group by 1, 2, 3 having count(*) > 1) d),
    -- A venue called just its town carrying an address (it would be one listing's address shown on all of them).
    'town_venue_with_address', (select count(*) from venues v where lower(trim(v.name)) = lower(trim(v.city)) and (v.address <> 'See venue website' or coalesce(v.postcode, '') <> '')),
    -- Days of one event (Day 1, Day 2...) at one venue still on separate pages.
    'multiday_unfolded', (select count(*) from (select e.venue_id, lower(regexp_replace(e.title, '\s*[-–:|(]?\s*\m(day|night)\s*\d{1,2}\M.*$', '', 'i')) k, date_trunc('month', e.start_date) m
        from events e where e.start_date > now() and e.status in ('upcoming', 'on_sale', 'sold_out') and e.merged_into is null and e.title ~* '\m(day|night)\s*\d{1,2}\M'
        group by 1, 2, 3 having count(*) > 1) g),
    -- A show whose own title says cancelled or postponed but is still live.
    'live_but_title_cancelled', (select count(*) from events e where e.start_date > now() and e.merged_into is null and e.status in ('upcoming', 'on_sale', 'sold_out')
        and e.title ~* '(^|[^a-z])(cancel+ed|postponed)([^a-z]|$)' and e.title !~* 'not (cancel+ed|postponed)')
  )
$$;
grant execute on function site_invariants() to service_role;
