-- 158: which page stands for a show in the lists (Stage 3D, 2 Jan 2027).
--
-- Two views are replaced; no row of any table changes. refresh_event_canonical() (05:50 and 14:45 UTC, and after a merge)
-- applies the new answer to event_canonical_map the next time it runs.
--
--  1. Only a page a visitor can open may stand for a show. Before, a merged, hidden or extra page could be chosen, and every
--     live page of its group left the lists with it.
--  2. Two listings are one entry only with the same title, building, day and exact start, or when one of them gives the
--     other's start as its doors time. Being close in time is no reason, and nothing is chained. The doors rule holds only
--     between two sellers, for one pair of times, when nothing says they are two performances (performanceIdentity.ts).
--     Before: up to 2 hours apart, one after the other.
--     Timed entry to an attraction is the one exception, by its own rule: a family listing whose title ends in a kind of
--     entry ("... PEAK", "... Standard Entry"). Slots of one kind less than 90 minutes after each other share one entry, as
--     before; every slot keeps its page and its link is offered on that entry's page.
--     A page that sells tickets itself (an organiser's, or one with our ticket types) is always its own entry: behind another
--     page nobody would find its checkout.
--  3. A merged page follows merged_into to the end, not one step.
--  4. A package goes with a performance only when that is the one it can be: the one with its title and its exact start, or
--     the only one that day. With two sessions and a start that is neither's, it stays on its own. A cancelled session
--     counts as one it may belong to. A merged page's name counts too: its show is the page it leads to.
--  5. Speed: 18 seconds before. Each step of the title rules is worked out once per title (materialized) instead of again
--     wherever its answer is used, and packages are joined by venue and day instead of each reading every show.
--
-- Run whole, in the SQL editor: one transaction. It stops, changing nothing, if the live views are not the ones read on
-- 2 Jan 2027. Undo: supabase/rollback/migration_158_rollback.sql. The title rules (src, typed, titled, based) are unchanged.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $check$
begin
  if md5(pg_get_viewdef('public.event_canonical_base'::regclass, true)) <> '5eb1384980b23191cb47da2ad06548da'
     or md5(pg_get_viewdef('public.event_canonical_calc'::regclass, true)) <> '925e6d00b73b53cc9c291876620a9859' then
    raise exception '158: the live views are not the ones this was written for. Nothing was changed.';
  end if;
end $check$;

create or replace view public.event_canonical_base as
 WITH RECURSIVE src AS MATERIALIZED (
         SELECT e.id,
            e.venue_id,
            e.start_date,
            e.created_at,
            btrim(e.title) AS title,
            e.merged_into,
            e.status::text <> ALL (ARRAY['cancelled'::text, 'postponed'::text]) AS is_live,
            COALESCE(e.source, ''::text) AS seller,
            CASE WHEN e.doors_time < e.start_date AND (e.doors_time AT TIME ZONE 'Europe/London'::text)::date = (e.start_date AT TIME ZONE 'Europe/London'::text)::date THEN e.doors_time ELSE NULL::timestamp with time zone END AS doors,
            e.organiser_id IS NOT NULL OR COALESCE(e.source, ''::text) = 'organiser'::text OR EXISTS (SELECT 1 FROM ticket_types k WHERE k.event_id = e.id) AS sells_itself,
            e.category::text = 'family'::text AND btrim(e.title) ~* '\m(off[\s-]?peak|super[\s-]?peak|peak|standard|flexi(ble|time)?|any\s?time|open\s?dated?|fast[\s-]?track|priority)\s*((entry|admission|ticket)s?)?\s*$'::text AS is_slot,
            NOT COALESCE(e.is_addon, false) AS is_show,
            e.status::text <> ALL (ARRAY['cancelled'::text, 'postponed'::text]) AND e.merged_into IS NULL AND NOT COALESCE(e.is_addon, false) AND NOT EXISTS (SELECT 1 FROM listing_hides l WHERE l.event_id = e.id) AS is_open,
            (e.start_date AT TIME ZONE 'Europe/London'::text)::date AS day,
            e.source IS NULL AND e.ticketmaster_id IS NOT NULL AS is_tm,
            regexp_match(btrim(e.title), '^(.*\S)\s*[-–—:|]\s*([^-–—:|]*)$'::text) AS m,
            regexp_match(btrim(e.title), '^(?:north |south |east |west )?(?:venue premium(?: packages?| tickets?)?|premium (?:tickets?|packages?)|vip (?:upgrades?|packages?|tickets?|experiences?)|(?:shared |live )?lounge|hospitality)\s*[-–—:|]\s*(\S.*)$'::text, 'i'::text) AS mp
           FROM events e
          WHERE e.start_date >= (now() - '2 days'::interval) AND e.venue_id IS NOT NULL AND (e.status::text = ANY (ARRAY['upcoming'::text, 'on_sale'::text, 'sold_out'::text, 'cancelled'::text, 'postponed'::text])) AND btrim(COALESCE(e.title, ''::text)) <> ''::text
        ), typed AS MATERIALIZED (
         SELECT s.id,
            s.venue_id,
            s.start_date,
            s.created_at,
            s.title,
            s.merged_into,
            s.is_live,
            s.seller,
            s.doors,
            s.sells_itself,
            s.is_slot,
            s.is_show,
            s.is_open,
            s.day,
            s.is_tm,
            s.m,
            s.mp,
            s.m IS NOT NULL AND s.m[2] ~* '(venue premium|premium (tickets?|packages?|priced)|vip (premium|packages?|tickets?|soundcheck|experiences?)|live lounge|official (vip|premium)|hospitality|merch bundle|^\s*(restaurant|dining)(\s+(tickets?|tables?))?\s*$)'::text OR s.mp IS NOT NULL OR s.title ~* '\m(official\s+)?(vip|premium)\M.*\m(tickets?|experiences?|packages?|upgrades?)\M\s*$'::text AS is_package
           FROM src s
        ), titled AS MATERIALIZED (
         SELECT t.id,
            t.venue_id,
            t.start_date,
            t.created_at,
            t.title,
            t.merged_into,
            t.is_live,
            t.seller,
            t.doors,
            t.sells_itself,
            t.is_slot,
            t.is_show,
            t.is_open,
            t.day,
            t.is_tm,
            t.m,
            t.mp,
            t.is_package,
                CASE
                    WHEN t.mp IS NOT NULL THEN t.mp[1]
                    WHEN t.is_package AND t.m IS NOT NULL AND t.m[2] ~* '(venue premium|premium (tickets?|packages?|priced)|vip (premium|packages?|tickets?|soundcheck|experiences?)|live lounge|official (vip|premium)|hospitality|merch bundle|^\s*(restaurant|dining)(\s+(tickets?|tables?))?\s*$)'::text THEN t.m[1]
                    WHEN t.is_package THEN regexp_replace(t.title, '\s*[-–—:|]?\s*(official\s+)?(venue premium|vip|premium|live lounge|hospitality)\M.*$'::text, ''::text, 'i'::text)
                    ELSE t.title
                END AS base_title
           FROM typed t
        ), based AS (
         SELECT t.id,
            t.venue_id,
            t.start_date,
            t.created_at,
            t.title,
            t.merged_into,
            t.is_live,
            t.seller,
            t.doors,
            t.sells_itself,
            t.is_slot,
            t.is_show,
            t.is_open,
            t.day,
            t.is_tm,
            t.m,
            t.mp,
            t.is_package,
            t.base_title,
            COALESCE(NULLIF(regexp_replace(regexp_replace(translate(lower(t.base_title), 'áàâäãåçéèêëíìîïñóòôöõúùûüýÿ'::text, 'aaaaaaceeeeiiiinooooouuuuyy'::text), '^\s*the\s+'::text, ''::text), '[^a-z0-9]+'::text, ''::text, 'g'::text), ''::text), t.id::text) AS base_norm,
            NULLIF(
                CASE
                    WHEN length(split_part(regexp_replace(translate(lower(t.base_title), 'áàâäãåçéèêëíìîïñóòôöõúùûüýÿ'::text, 'aaaaaaceeeeiiiinooooouuuuyy'::text), '^\s*the\s+'::text, ''::text), ' '::text, 1)) >= 5 THEN regexp_replace(split_part(regexp_replace(translate(lower(t.base_title), 'áàâäãåçéèêëíìîïñóòôöõúùûüýÿ'::text, 'aaaaaaceeeeiiiinooooouuuuyy'::text), '^\s*the\s+'::text, ''::text), ' '::text, 1), '[^a-z0-9]+'::text, ''::text, 'g'::text)
                    ELSE NULL::text
                END, ''::text) AS first_word
           FROM titled t
        ), plays AS (
         SELECT b.id, b.base_norm, b.first_word, b.venue_id, b.day, b.start_date, b.created_at, b.is_tm, b.seller, b.doors, b.is_slot AND NOT b.sells_itself AS is_slot, b.sells_itself,
            b.is_slot AND NOT b.sells_itself AND b.start_date - lag(b.start_date) OVER (PARTITION BY b.is_slot AND NOT b.sells_itself, b.base_norm, b.venue_id, b.day ORDER BY b.start_date, b.id) < '01:30:00'::interval AS next_slot
           FROM based b
          WHERE b.is_open AND NOT b.is_package
        ), starts AS (
         SELECT p.base_norm, p.venue_id, p.day, p.start_date, bool_or(p.doors IS NOT NULL) AS says_doors, array_agg(p.seller) AS sellers
           FROM plays p
          WHERE NOT p.is_slot AND NOT p.sells_itself
          GROUP BY p.base_norm, p.venue_id, p.day, p.start_date
        ), said_doors AS (
         SELECT DISTINCT p.base_norm, p.venue_id, p.day, p.doors, p.start_date
           FROM plays p
          WHERE p.doors IS NOT NULL AND NOT p.is_slot AND NOT p.sells_itself
        ), doors_pairs AS (
         SELECT d.*,
            count(*) OVER (PARTITION BY d.base_norm, d.venue_id, d.day, d.doors) AS starts_for_it,
            count(*) OVER (PARTITION BY d.base_norm, d.venue_id, d.day, d.start_date) AS doors_for_it
           FROM said_doors d
        ), doors_sure AS (
         SELECT d.base_norm, d.venue_id, d.day, d.doors, d.start_date
           FROM doors_pairs d
             JOIN starts a ON a.base_norm = d.base_norm AND a.venue_id = d.venue_id AND a.day = d.day AND a.start_date = d.doors
             JOIN starts z ON z.base_norm = d.base_norm AND z.venue_id = d.venue_id AND z.day = d.day AND z.start_date = d.start_date
             LEFT JOIN said_doors n ON n.base_norm = d.base_norm AND n.venue_id = d.venue_id AND n.day = d.day AND n.doors = d.start_date
          WHERE d.starts_for_it = 1 AND d.doors_for_it = 1 AND NOT a.says_doors AND n.doors IS NULL AND NOT a.sellers && z.sellers
        ), numbered AS (
         SELECT p.*,
                CASE
                    WHEN p.sells_itself THEN p.id::text
                    WHEN p.is_slot THEN count(*) FILTER (WHERE p.next_slot IS NOT TRUE) OVER (PARTITION BY p.is_slot, p.base_norm, p.venue_id, p.day ORDER BY p.start_date, p.id)::text
                    ELSE COALESCE(d.start_date, p.start_date)::text
                END AS performance
           FROM plays p
             LEFT JOIN doors_sure d ON d.base_norm = p.base_norm AND d.venue_id = p.venue_id AND d.day = p.day AND d.doors = p.start_date AND NOT p.is_slot
        ), shows AS (
         SELECT n.id,
            n.base_norm,
            n.first_word,
            n.venue_id,
            n.day,
            n.start_date,
            first_value(n.id) OVER (PARTITION BY n.is_slot, n.base_norm, n.venue_id, n.day, n.performance ORDER BY n.is_tm DESC, n.created_at, n.id) AS canonical_id
           FROM numbered n
        ), follow(id, at, steps) AS (
         SELECT b.id, b.merged_into, 1 FROM based b WHERE b.is_live AND b.merged_into IS NOT NULL
        UNION ALL
         SELECT f.id, e.merged_into, f.steps + 1 FROM follow f JOIN events e ON e.id = f.at WHERE e.merged_into IS NOT NULL AND f.steps < 20
        ), named AS (
         SELECT s.id, s.base_norm, s.first_word, s.venue_id, s.day, s.start_date, s.canonical_id FROM shows s
        UNION ALL
         SELECT b.id, b.base_norm, b.first_word, b.venue_id, b.day, b.start_date, s.canonical_id
           FROM follow f
             JOIN shows s ON s.id = f.at
             JOIN based b ON b.id = f.id
          WHERE b.is_show AND NOT b.is_package AND s.venue_id = b.venue_id AND abs(s.day - b.day) <= 14
        UNION ALL
         SELECT b.id, b.base_norm, b.first_word, b.venue_id, b.day, b.start_date, NULL::uuid
           FROM based b
          WHERE NOT b.is_live AND b.merged_into IS NULL AND b.is_show AND NOT b.is_package
        ), package_shows AS (
         SELECT p.id,
            h.canonical_id,
            h.base_norm,
            abs(EXTRACT(epoch FROM h.start_date - p.start_date)) AS away,
                CASE
                    WHEN h.base_norm = p.base_norm THEN 1
                    WHEN strpos(h.base_norm, p.base_norm) > 0 OR strpos(p.base_norm, h.base_norm) > 0 THEN 2
                    ELSE 3
                END AS fit
           FROM based p
             JOIN named h ON h.venue_id = p.venue_id AND h.day = p.day
          WHERE p.is_live AND p.is_package AND (h.base_norm = p.base_norm OR length(p.base_norm) >= 8 AND strpos(h.base_norm, p.base_norm) > 0 OR abs(EXTRACT(epoch FROM h.start_date - p.start_date)) <= 10800::numeric AND (length(p.base_norm) >= 3 AND "left"(h.base_norm, length(p.base_norm)) = p.base_norm OR length(p.base_norm) >= 5 AND strpos(h.base_norm, p.base_norm) > 0 OR length(h.base_norm) >= 8 AND strpos(p.base_norm, h.base_norm) > 0 OR p.first_word IS NOT NULL AND p.first_word = h.first_word))
        ), package_fit AS (
         SELECT g.*, min(g.fit) OVER (PARTITION BY g.id) AS best FROM package_shows g
        ), package_home AS (
         SELECT f.id,
                CASE
                    WHEN count(DISTINCT COALESCE(f.canonical_id::text, ''::text)) FILTER (WHERE f.away = 0::numeric) = 1 THEN min(f.canonical_id::text) FILTER (WHERE f.away = 0::numeric)
                    WHEN bool_or(f.away = 0::numeric) THEN NULL::text
                    WHEN count(DISTINCT COALESCE(f.canonical_id::text, ''::text)) = 1 THEN min(f.canonical_id::text)
                    ELSE NULL::text
                END::uuid AS canonical_id
           FROM package_fit f
          WHERE f.fit = f.best
          GROUP BY f.id
        ), packages AS (
         SELECT p.id,
            COALESCE(b.canonical_id, p.id) AS canonical_id
           FROM based p
             LEFT JOIN package_home b ON b.id = p.id
          WHERE p.is_live AND p.is_package AND p.is_show AND p.merged_into IS NULL
        ), opened AS (
         SELECT s.id, s.canonical_id FROM shows s
        UNION ALL
         SELECT k.id, k.canonical_id FROM packages k JOIN based b ON b.id = k.id WHERE b.is_open
        ), merged AS (
         SELECT f.id, o.canonical_id FROM follow f JOIN opened o ON o.id = f.at
        ), beside AS (
         SELECT DISTINCT ON (b.id) b.id, s.canonical_id
           FROM based b
             JOIN shows s ON s.base_norm = b.base_norm AND s.venue_id = b.venue_id AND s.day = b.day AND s.start_date = b.start_date
          WHERE b.is_live AND NOT b.is_open AND b.is_show AND NOT b.is_package
          ORDER BY b.id, s.canonical_id
        ), mapped AS (
         SELECT b.id,
            COALESCE(o.canonical_id, m.canonical_id, k.canonical_id, n.canonical_id, b.id) AS canonical_id,
            b.is_package
           FROM based b
             LEFT JOIN opened o ON o.id = b.id
             LEFT JOIN merged m ON m.id = b.id
             LEFT JOIN packages k ON k.id = b.id
             LEFT JOIN beside n ON n.id = b.id
          WHERE b.is_live
        )
 SELECT id,
    canonical_id,
    is_package,
    id = canonical_id AS is_canonical
   FROM mapped;

create or replace view public.event_canonical_calc with (security_invoker = true) as
 SELECT id,
    canonical_id,
    is_package,
    is_canonical
   FROM event_canonical_base;

-- Both have this already, and replacing a view keeps it. Said again so that it holds wherever this file is run.
grant select on public.event_canonical_base to service_role;
grant select on public.event_canonical_calc to service_role;

-- Must be 0: a page visitors can open, whose stand-in they cannot. Anything else undoes the whole migration.
do $check$
declare bad integer;
begin
  with c as materialized (select id, canonical_id from public.event_canonical_calc),
       shut as (select e.id from public.events e where e.merged_into is not null or e.is_addon
                union select h.event_id from public.listing_hides h)
  select count(*) into bad from c where c.id not in (select id from shut) and c.canonical_id in (select id from shut);
  if bad > 0 then raise exception '158: % open pages would still stand behind a closed one. Nothing was changed.', bad; end if;
end $check$;

commit;
