-- Undoes migration 158: puts back the two views exactly as production held them on 2 Jan 2027 (pg_get_viewdef, word for
-- word). Run whole, in the SQL editor. The refresh at the end puts the old answers back in event_canonical_map at once; it
-- takes about 20 seconds.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
create or replace view public.event_canonical_base as
 WITH src AS (
         SELECT e.id,
            e.venue_id,
            e.start_date,
            e.created_at,
            btrim(e.title) AS title,
            (e.start_date AT TIME ZONE 'Europe/London'::text)::date AS day,
            e.source IS NULL AND e.ticketmaster_id IS NOT NULL AS is_tm,
            regexp_match(btrim(e.title), '^(.*\S)\s*[-–—:|]\s*([^-–—:|]*)$'::text) AS m,
            regexp_match(btrim(e.title), '^(?:north |south |east |west )?(?:venue premium(?: packages?| tickets?)?|premium (?:tickets?|packages?)|vip (?:upgrades?|packages?|tickets?|experiences?)|(?:shared |live )?lounge|hospitality)\s*[-–—:|]\s*(\S.*)$'::text, 'i'::text) AS mp
           FROM events e
          WHERE e.start_date >= (now() - '2 days'::interval) AND e.venue_id IS NOT NULL AND (e.status::text = ANY (ARRAY['upcoming'::text, 'on_sale'::text, 'sold_out'::text])) AND btrim(COALESCE(e.title, ''::text)) <> ''::text
        ), typed AS (
         SELECT s.id,
            s.venue_id,
            s.start_date,
            s.created_at,
            s.title,
            s.day,
            s.is_tm,
            s.m,
            s.mp,
            s.m IS NOT NULL AND s.m[2] ~* '(venue premium|premium (tickets?|packages?|priced)|vip (premium|packages?|tickets?|soundcheck|experiences?)|live lounge|official (vip|premium)|hospitality|merch bundle|^\s*(restaurant|dining)(\s+(tickets?|tables?))?\s*$)'::text OR s.mp IS NOT NULL OR s.title ~* '\m(official\s+)?(vip|premium)\M.*\m(tickets?|experiences?|packages?|upgrades?)\M\s*$'::text AS is_package
           FROM src s
        ), titled AS (
         SELECT t.id,
            t.venue_id,
            t.start_date,
            t.created_at,
            t.title,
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
        ), std_gaps AS (
         SELECT b.id,
            b.venue_id,
            b.start_date,
            b.created_at,
            b.title,
            b.day,
            b.is_tm,
            b.m,
            b.mp,
            b.is_package,
            b.base_title,
            b.base_norm,
            b.first_word,
            lag(b.start_date) OVER (PARTITION BY b.base_norm, b.venue_id, b.day ORDER BY b.start_date, b.id) AS prev_start,
            lag(b.id) OVER (PARTITION BY b.base_norm, b.venue_id, b.day ORDER BY b.start_date, b.id) AS prev_id
           FROM based b
          WHERE NOT b.is_package
        ), std_clusters AS (
         SELECT g.id,
            g.venue_id,
            g.start_date,
            g.created_at,
            g.title,
            g.day,
            g.is_tm,
            g.m,
            g.mp,
            g.is_package,
            g.base_title,
            g.base_norm,
            g.first_word,
            g.prev_start,
            sum(
                CASE
                    WHEN g.prev_start IS NULL OR (g.start_date - g.prev_start) > '02:00:00'::interval OR (g.start_date - g.prev_start) >= '01:30:00'::interval AND (EXISTS ( SELECT 1
                       FROM events e1
                         JOIN events e2 ON e2.id = g.prev_id
                      WHERE e1.id = g.id AND NOT e1.source IS DISTINCT FROM e2.source AND COALESCE(e1.ticketmaster_id, e1.source_url) IS NOT NULL AND COALESCE(e2.ticketmaster_id, e2.source_url) IS NOT NULL AND COALESCE(e1.ticketmaster_id, e1.source_url) <> COALESCE(e2.ticketmaster_id, e2.source_url))) THEN 1
                    ELSE 0
                END) OVER (PARTITION BY g.base_norm, g.venue_id, g.day ORDER BY g.start_date, g.id) AS cluster_no
           FROM std_gaps g
        ), std AS (
         SELECT c.id,
            c.base_norm,
            c.first_word,
            c.venue_id,
            c.day,
            c.start_date,
            first_value(c.id) OVER (PARTITION BY c.base_norm, c.venue_id, c.day, c.cluster_no ORDER BY c.is_tm DESC, c.created_at, c.id) AS canonical_id
           FROM std_clusters c
        ), pkg AS (
         SELECT p.id,
            COALESCE(( SELECT h.canonical_id
                   FROM std h
                  WHERE h.venue_id = p.venue_id AND h.day = p.day AND (h.base_norm = p.base_norm OR length(p.base_norm) >= 8 AND strpos(h.base_norm, p.base_norm) > 0 OR abs(EXTRACT(epoch FROM h.start_date - p.start_date)) <= 10800::numeric AND (length(p.base_norm) >= 3 AND "left"(h.base_norm, length(p.base_norm)) = p.base_norm OR length(p.base_norm) >= 5 AND strpos(h.base_norm, p.base_norm) > 0 OR length(h.base_norm) >= 8 AND strpos(p.base_norm, h.base_norm) > 0 OR p.first_word IS NOT NULL AND p.first_word = h.first_word))
                  ORDER BY (h.base_norm = p.base_norm) DESC, (abs(EXTRACT(epoch FROM h.start_date - p.start_date)))
                 LIMIT 1), p.id) AS canonical_id
           FROM based p
          WHERE p.is_package
        ), mapped AS (
         SELECT s.id,
            s.canonical_id,
            false AS is_package
           FROM std s
        UNION ALL
         SELECT k.id,
            k.canonical_id,
            true AS is_package
           FROM pkg k
        )
 SELECT id,
    canonical_id,
    is_package,
    id = canonical_id AS is_canonical
   FROM mapped m;

create or replace view public.event_canonical_calc with (security_invoker = true) as
 WITH base AS MATERIALIZED (
         SELECT event_canonical_base.id,
            event_canonical_base.canonical_id,
            event_canonical_base.is_package
           FROM event_canonical_base
        ), moved AS (
         SELECT e.id,
            k.canonical_id AS target
           FROM events e
             JOIN base d ON d.id = e.id
             JOIN base k ON k.id = e.merged_into
          WHERE e.merged_into IS NOT NULL AND e.merged_into <> e.id
        ), resolved AS (
         SELECT b.id,
            b.is_package,
            COALESCE(m.target, mc.target, b.canonical_id) AS canonical_id
           FROM base b
             LEFT JOIN moved m ON m.id = b.id
             LEFT JOIN moved mc ON mc.id = b.canonical_id
        )
 SELECT id,
    canonical_id,
    is_package,
    id = canonical_id AS is_canonical
   FROM resolved r;

do $check$
begin
  if md5(pg_get_viewdef('public.event_canonical_base'::regclass, true)) <> '5eb1384980b23191cb47da2ad06548da'
     or md5(pg_get_viewdef('public.event_canonical_calc'::regclass, true)) <> '925e6d00b73b53cc9c291876620a9859' then
    raise exception 'rollback 158: the views are not as they were';
  end if;
end $check$;
select public.refresh_event_canonical() as rows_put_back;
commit;
