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
