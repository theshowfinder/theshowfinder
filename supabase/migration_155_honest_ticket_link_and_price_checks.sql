-- Migration 155: ticket-link and price checks that match what visitors see (25 Dec 2026).
-- 1. "No ticket link at all" (84) counted pages made from a See Tickets or StubHub listing that the seller has since
--    dropped (sold out or off sale). Since 16 Dec 2026 those pages stay up and lead with StubHub / viagogo / Vivid Seats
--    resale searches on purpose, so they do have buttons. They are no longer counted; the check now finds real gaps.
-- 2. Theatre Tickets Direct prices were re-confirmed every day but only stamped "checked" when the price changed, so
--    unchanged prices (The Nutcracker, Berlin, Nine Night) looked 14+ days old. Now stamped whenever the feed confirms.
-- 3. See Tickets sends a £1 placeholder minimum for about 650 shows (we ignore anything under £3), so those shows' prices
--    were never re-checked (THE REZILLOS showed £30.25, last checked 24 Nov). When the minimum is a placeholder, the
--    feed's ticket price (its maximum, the only real price it gives) is used and re-checked daily.
do $$
declare d text; n text;
begin
  d := regexp_replace(pg_get_functiondef('health_accuracy'::regproc), ';\s*$', '');
  n := replace(d, $r$and coalesce(source, '') !~ '_council$' and source is distinct from 'organiser'$r$,
    $r$and coalesce(source, '') !~ '_council$' and source is distinct from 'organiser'
        and not (source in ('see_tickets', 'stubhub')
          and not exists (select 1 from public.see_tickets_catalogue_events c where c.matched_event_id = live.id and c.gone_at is null)
          and not exists (select 1 from public.stubhub_catalogue_events c where c.matched_event_id = live.id and c.gone_at is null))$r$);
  if n = d then raise exception 'health_accuracy: no_ticket_link line not found'; end if;
  execute n;

  d := regexp_replace(pg_get_functiondef('refresh_ttd_links'::regproc), ';\s*$', '');
  n := replace(d, $r$and (ev.price_from is distinct from ev.ttd_price or ev.price_source is distinct from 'Theatre Tickets Direct')$r$,
    $r$and (ev.price_from is distinct from ev.ttd_price or ev.price_source is distinct from 'Theatre Tickets Direct' or ev.price_checked_at is null or ev.price_checked_at < now() - interval '20 hours')$r$);
  if n = d then raise exception 'refresh_ttd_links: price line not found'; end if;
  execute n;

  d := regexp_replace(pg_get_functiondef('refresh_event_prices'::regproc), ';\s*$', '');
  n := replace(d, $r$min(coalesce(case when mn >= 3 then mn end, case when sp >= 3 then sp end)) as lo$r$,
    $r$min(coalesce(case when mn >= 3 then mn end, case when sp >= 3 then sp end, case when mx >= 3 then mx end)) as lo$r$);
  if n = d then raise exception 'refresh_event_prices: lo line not found'; end if;
  execute n;
end $$;

grant execute on function health_accuracy() to service_role;
grant execute on function refresh_ttd_links() to service_role;
grant execute on function refresh_event_prices() to service_role;

select refresh_event_prices() as see_tickets_prices, refresh_ttd_links() as ttd_prices;
