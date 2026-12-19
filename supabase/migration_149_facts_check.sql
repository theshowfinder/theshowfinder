-- Facts check (Chris, 18 Dec 2026: "The site should always be factual ... We should also always be monitoring").
-- Read-only checks used by the health panel and alert email, and the lists the nightly facts-check job fixes.

-- Counts of things that would show visitors something wrong or out of date.
create or replace function public.health_accuracy()
returns json language sql stable security definer set search_path = public as $$
  with live as (
    select e.*, v.name as venue_name
    from public.events e left join public.venues v on v.id = e.venue_id
    where e.start_date > now() and e.merged_into is null and e.status in ('upcoming', 'on_sale', 'sold_out')
  )
  select json_build_object(
    'morning_gigs', (select count(*) from live where category::text in ('concert', 'comedy', 'theatre')
        and extract(hour from start_date at time zone 'Europe/London') between 6 and 8
        and (title || ' ' || coalesce(venue_name, '')) !~* '\m(festival|fest|rally|regional|championships?|air ?show|motocross|marathon|race|run|golf|flower|fair|expo|exhibition|convention|market|car show|breakfast|brunch|morning|coffee|toddler|baby|kids?|family|workshop|class|course|guided tour|walking tour|park|circuit|showground|racecourse|school|day ticket|entry tickets?|admission)\M'),
    'title_says_cancelled', (select count(*) from live where title ~* '(^|[^a-z])(cancel+ed|postponed)([^a-z]|$)' and title !~* 'not (cancel+ed|postponed)'),
    'no_ticket_link', (select count(*) from live where start_date < now() + interval '60 days' and category::text <> 'local'
        and coalesce(source, '') !~ '_council$' and source is distinct from 'organiser'
        and tickets_url is null and see_tickets_affiliate_url is null and gigsberg_affiliate_url is null and stubhub_url is null
        and ttd_url is null and own_ticket_url is null and gigsberg_url is null and viagogo_url is null),
    'stale_price', (select count(*) from live where price_from is not null and price_checked_at < now() - interval '14 days'),
    'stale_resale', (select count(*) from live where gigsberg_inventory_status = 'available' and resale_checked_at < now() - interval '3 days'),
    'duplicate_listings', (select count(*) from (select 1 from live group by venue_id, lower(title), start_date having count(*) > 1) d),
    'dead_headline_stories', (select count(*) from public.news_stories s where s.status = 'published' and s.is_headline
        and not exists (select 1 from live l where l.id = any(s.event_ids))),
    'broken_out_links', (select coalesce(sum(clicks), 0) from public.outbound_click_daily where day >= current_date - 1 and outcome = 'invalid')
  );
$$;

-- Same show, same venue, same start time, listed more than once: groups of event ids.
create or replace function public.facts_duplicate_groups()
returns table (ids uuid[]) language sql stable security definer set search_path = public as $$
  select array_agg(e.id order by e.created_at)
  from public.events e
  where e.start_date > now() and e.merged_into is null and e.status in ('upcoming', 'on_sale', 'sold_out') and e.venue_id is not null
  group by e.venue_id, lower(e.title), e.start_date
  having count(*) > 1;
$$;

revoke all on function public.health_accuracy() from public, anon, authenticated;
revoke all on function public.facts_duplicate_groups() from public, anon, authenticated;
grant execute on function public.health_accuracy() to service_role;
grant execute on function public.facts_duplicate_groups() to service_role;
