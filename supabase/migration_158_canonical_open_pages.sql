-- 158: which page stands for a show in the lists (Stage 3D, 2 Jan 2027).
--
-- Two views are replaced; no row of any table changes. refresh_event_canonical() (05:50 and 14:45 UTC, and after a merge)
-- applies the new answer to event_canonical_map the next time it runs.
--
--  1. Only a page a visitor can open may stand for a show. Before, a merged, hidden or extra page could be chosen, and every
--     live page of its group left the lists with it.
--  2. Starts more than 90 minutes apart are separate performances, whoever lists them, as in performanceIdentity.ts. Before:
--     2 hours between two sources. (Exactly 90 from one seller also is, as before.) Closer ones stay one entry in the lists, with every start and link on its page (timed entry: every 15 minutes).
--  3. A merged page follows merged_into to the end, not one step.
--  4. A package goes with a show by its full name first. When only part of the name fits and two different shows fit as well,
--     it stays on its own: no guess. A merged page's name counts too: its show is the page it leads to.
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
            e.source,
            COALESCE(e.ticketmaster_id, e.source_url) AS listing,
            NOT COALESCE(e.is_addon, false) AS is_show,
            e.merged_into IS NULL AND NOT COALESCE(e.is_addon, false) AND NOT EXISTS (SELECT 1 FROM listing_hides l WHERE l.event_id = e.id) AS is_open,
            (e.start_date AT TIME ZONE 'Europe/London'::text)::date AS day,
            e.source IS NULL AND e.ticketmaster_id IS NOT NULL AS is_tm,
            regexp_match(btrim(e.title), '^(.*\S)\s*[-–—:|]\s*([^-–—:|]*)$'::text) AS m,
            regexp_match(btrim(e.title), '^(?:north |south |east |west )?(?:venue premium(?: packages?| tickets?)?|premium (?:tickets?|packages?)|vip (?:upgrades?|packages?|tickets?|experiences?)|(?:shared |live )?lounge|hospitality)\s*[-–—:|]\s*(\S.*)$'::text, 'i'::text) AS mp
           FROM events e
          WHERE e.start_date >= (now() - '2 days'::interval) AND e.venue_id IS NOT NULL AND (e.status::text = ANY (ARRAY['upcoming'::text, 'on_sale'::text, 'sold_out'::text])) AND btrim(COALESCE(e.title, ''::text)) <> ''::text
        ), typed AS MATERIALIZED (
         SELECT s.id,
            s.venue_id,
            s.start_date,
            s.created_at,
            s.title,
            s.merged_into,
            s.source,
            s.listing,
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
            t.source,
            t.listing,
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
            t.source,
            t.listing,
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
        ), gaps AS (
         SELECT b.id,
            b.base_norm,
            b.venue_id,
            b.day,
            b.start_date,
            b.created_at,
            b.is_tm,
            b.first_word,
            b.start_date - lag(b.start_date) OVER w AS gap,
            COALESCE(b.source, ''::text) = lag(COALESCE(b.source, ''::text)) OVER w AND b.listing <> lag(b.listing) OVER w AS one_seller
           FROM based b
          WHERE b.is_open AND NOT b.is_package
          WINDOW w AS (PARTITION BY b.base_norm, b.venue_id, b.day ORDER BY b.start_date, b.id)
        ), numbered AS (
         SELECT g.*,
            count(*) FILTER (WHERE g.gap > '01:30:00'::interval OR g.gap = '01:30:00'::interval AND g.one_seller) OVER (PARTITION BY g.base_norm, g.venue_id, g.day ORDER BY g.start_date, g.id) AS performance
           FROM gaps g
        ), shows AS (
         SELECT n.id,
            n.base_norm,
            n.first_word,
            n.venue_id,
            n.day,
            n.start_date,
            first_value(n.id) OVER (PARTITION BY n.base_norm, n.venue_id, n.day, n.performance ORDER BY n.is_tm DESC, n.created_at, n.id) AS canonical_id
           FROM numbered n
        ), follow(id, at, steps) AS (
         SELECT b.id, b.merged_into, 1 FROM based b WHERE b.merged_into IS NOT NULL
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
          WHERE p.is_package AND (h.base_norm = p.base_norm OR length(p.base_norm) >= 8 AND strpos(h.base_norm, p.base_norm) > 0 OR abs(EXTRACT(epoch FROM h.start_date - p.start_date)) <= 10800::numeric AND (length(p.base_norm) >= 3 AND "left"(h.base_norm, length(p.base_norm)) = p.base_norm OR length(p.base_norm) >= 5 AND strpos(h.base_norm, p.base_norm) > 0 OR length(h.base_norm) >= 8 AND strpos(p.base_norm, h.base_norm) > 0 OR p.first_word IS NOT NULL AND p.first_word = h.first_word))
        ), package_best AS (
         SELECT f.*,
            f.fit = 1 OR min(f.base_norm) OVER (PARTITION BY f.id, f.fit) = max(f.base_norm) OVER (PARTITION BY f.id, f.fit) OR min(f.canonical_id::text) OVER (PARTITION BY f.id, f.fit) = max(f.canonical_id::text) OVER (PARTITION BY f.id, f.fit) AS one_show,
            row_number() OVER (PARTITION BY f.id ORDER BY f.fit, f.away, f.canonical_id) AS place
           FROM package_shows f
        ), packages AS (
         SELECT p.id,
            COALESCE(b.canonical_id, p.id) AS canonical_id
           FROM based p
             LEFT JOIN package_best b ON b.id = p.id AND b.place = 1 AND b.one_show
          WHERE p.is_package AND p.is_show AND p.merged_into IS NULL
        ), opened AS (
         SELECT s.id, s.canonical_id FROM shows s
        UNION ALL
         SELECT k.id, k.canonical_id FROM packages k JOIN based b ON b.id = k.id WHERE b.is_open
        ), merged AS (
         SELECT f.id, o.canonical_id FROM follow f JOIN opened o ON o.id = f.at
        ), beside AS (
         SELECT DISTINCT ON (b.id) b.id, s.canonical_id
           FROM based b
             JOIN shows s ON s.base_norm = b.base_norm AND s.venue_id = b.venue_id AND s.day = b.day AND abs(EXTRACT(epoch FROM s.start_date - b.start_date)) < 5400::numeric
          WHERE NOT b.is_open AND b.is_show AND NOT b.is_package
          ORDER BY b.id, abs(EXTRACT(epoch FROM s.start_date - b.start_date)), s.canonical_id
        ), mapped AS (
         SELECT b.id,
            COALESCE(o.canonical_id, m.canonical_id, k.canonical_id, n.canonical_id, b.id) AS canonical_id,
            b.is_package
           FROM based b
             LEFT JOIN opened o ON o.id = b.id
             LEFT JOIN merged m ON m.id = b.id
             LEFT JOIN packages k ON k.id = b.id
             LEFT JOIN beside n ON n.id = b.id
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
