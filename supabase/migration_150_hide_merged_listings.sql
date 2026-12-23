-- Migration 150 (21 Dec 2026): listings folded into another (events.merged_into: duplicates merged by the facts
-- check, venue-family merges, and the days of a multi-day event folded onto one page) no longer appear in lists.
-- Their pages already redirect to the kept listing; before this they still showed up in city, venue and "this week"
-- lists as a second card (1,857 upcoming rows on 21 Dec). Same columns as before, one extra condition.
create or replace view listed_events_with_venue as
 SELECT ewv.id,
    ewv.title,
    ewv.slug,
    ewv.description,
    ewv.category,
    ewv.start_date,
    ewv.end_date,
    ewv.image_url,
    ewv.price_from,
    ewv.price_to,
    ewv.currency,
    ewv.tickets_url,
    ewv.status,
    ewv.is_featured,
    ewv.onsale_date,
    ewv.public_onsale_start,
    ewv.public_onsale_end,
    ewv.presale_start,
    ewv.presale_end,
    ewv.presale_name,
    ewv.on_sale_this_week,
    ewv.presale_this_week,
    ewv.upcoming_presale,
    ewv.newly_announced,
    ewv.last_synced_at,
    ewv.venue_id,
    ewv.venue_name,
    ewv.venue_city,
    ewv.venue_postcode,
    ewv.venue_capacity,
    ewv.venue_slug,
    ewv.resale_from,
    ewv.gigsberg_inventory_status
   FROM (events_with_venue ewv
     LEFT JOIN event_canonical_map m ON ((m.id = ewv.id)))
  WHERE (((m.id IS NULL) OR m.is_canonical) AND (NOT (EXISTS ( SELECT 1
           FROM events x
          WHERE ((x.id = ewv.id) AND (x.is_addon OR x.merged_into IS NOT NULL))))) AND (NOT (EXISTS ( SELECT 1
           FROM listing_hides h
          WHERE (h.event_id = ewv.id)))));

-- Grant kept explicit (Supabase Data API change, 30 Oct 2026; migrationGrants.test.ts). A replaced view keeps its grants.
grant select on public.listed_events_with_venue to anon, authenticated, service_role;
