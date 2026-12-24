-- 153: two performances of one show at one venue on one day, 90 minutes to 2 hours apart, from the SAME seller
-- (different Ticketmaster ids / different source pages) are separate shows, not one show listed twice.
--
-- event_canonical_base grouped every same-title listing at a venue within 2 hours of the previous one as a single
-- show (meant for the same show from two sellers, e.g. doors 7pm on one and start 7.30pm on another). That also hid
-- genuine double shows from one seller: Oran Mor panto 12:00 and 14:00, Piano Bar Soho 18:30 and 20:30, a 7pm and
-- 9pm comedy double. Dry run on live data, 24 Dec 2026: 46 performances shown again (1,381 -> 1,335 hidden).
-- Timed-entry slots and near-identical duplicates from one seller (Twist Museum 10:00 / 10:15, ABBA Voyage 19:45 /
-- 19:46) stay grouped: the split needs at least 90 minutes between the two. Rows from different sellers: unchanged.
--
-- Applied as text edits to the live view definition, so nothing else in the view changes; refuses to run if the
-- definition is not the one expected, and does nothing if already applied.
do $$
declare d text;
begin
  d := regexp_replace(pg_get_viewdef('public.event_canonical_base'::regclass, true), ';\s*$', '');
  if position('prev_id' in d) > 0 then raise notice 'migration 153 already applied'; return; end if;
  d := replace(d, 'lag(b.start_date) OVER (PARTITION BY b.base_norm, b.venue_id, b.day ORDER BY b.start_date, b.id) AS prev_start',
     'lag(b.start_date) OVER (PARTITION BY b.base_norm, b.venue_id, b.day ORDER BY b.start_date, b.id) AS prev_start, lag(b.id) OVER (PARTITION BY b.base_norm, b.venue_id, b.day ORDER BY b.start_date, b.id) AS prev_id');
  d := replace(d, 'WHEN g.prev_start IS NULL OR (g.start_date - g.prev_start) > ''02:00:00''::interval THEN 1',
     'WHEN g.prev_start IS NULL OR (g.start_date - g.prev_start) > ''02:00:00''::interval OR ((g.start_date - g.prev_start) >= ''01:30:00''::interval AND EXISTS (SELECT 1 FROM events e1 JOIN events e2 ON e2.id = g.prev_id WHERE e1.id = g.id AND e1.source IS NOT DISTINCT FROM e2.source AND COALESCE(e1.ticketmaster_id, e1.source_url) IS NOT NULL AND COALESCE(e2.ticketmaster_id, e2.source_url) IS NOT NULL AND COALESCE(e1.ticketmaster_id, e1.source_url) <> COALESCE(e2.ticketmaster_id, e2.source_url))) THEN 1');
  if position('prev_id' in d) = 0 or position('e1.source IS NOT DISTINCT' in d) = 0 then
    raise exception 'event_canonical_base is not the expected definition; nothing changed';
  end if;
  execute 'create or replace view public.event_canonical_base as ' || d;
end $$;

-- Same access as before (migration 090): the view is read by the server only.
grant select on public.event_canonical_base to service_role;

-- Rebuild the stored grouping now rather than waiting for the next scheduled refresh.
select public.refresh_event_canonical() as rows_changed;
