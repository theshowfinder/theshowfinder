-- Migration 157: an event can be "unlisted" (Stage 3B-2, 31 Dec 2026). FOR REVIEW, NOT APPLIED.
-- Every source that had the show has stopped listing it and nobody said it was cancelled. It is not on sale, and it is
-- not cancelled. Until now it was stored as cancelled.
--
-- Additive: no row changes, nothing writes the new value yet. RUN ONLY AFTER the site code that understands it is live
-- (src/lib/listingState.ts): older code would show a status it does not know as "coming soon" with ticket buttons.
-- Undo: an enum value cannot be dropped. Set any rows that use it back to their old status and leave the value unused.
--
-- The public lists and event_canonical_base name the live statuses, so they leave it out already. Two things name the dead
-- ones instead and would count it as live: link_venue_targets and onsale_reissued_ids. Both compare as text, so they can be
-- changed in the same run. Applied as edits to the live definitions; refuses to run if they are not the expected ones.
alter type public.event_status add value if not exists 'unlisted';

do $$
declare d text; n text;
begin
  d := regexp_replace(pg_get_viewdef('public.link_venue_targets'::regclass, true), ';\s*$', '');
  if position('unlisted' in d) = 0 then
    n := replace(d, $r$ARRAY['cancelled'::text, 'postponed'::text]$r$, $r$ARRAY['cancelled'::text, 'postponed'::text, 'unlisted'::text]$r$);
    if n = d then raise exception 'link_venue_targets: status line not found; nothing changed'; end if;
    execute 'create or replace view public.link_venue_targets as ' || n;
  end if;

  d := pg_get_functiondef('public.onsale_reissued_ids'::regproc);
  if position('unlisted' in d) = 0 then
    n := replace(d, $r$not in ('cancelled', 'postponed')$r$, $r$not in ('cancelled', 'postponed', 'unlisted')$r$);
    if n = d then raise exception 'onsale_reissued_ids: status line not found; nothing changed'; end if;
    execute n;
  end if;
end $$;

-- Same access as before: the view is read by the server only.
grant select on public.link_venue_targets to service_role;

-- Check: 'unlisted' is there, both definitions name it, and no event uses it.
select (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'event_status' and e.enumlabel = 'unlisted') as value_added,
       position('unlisted' in pg_get_viewdef('public.link_venue_targets'::regclass)) > 0 as view_ok,
       position('unlisted' in pg_get_functiondef('public.onsale_reissued_ids'::regproc)) > 0 as function_ok,
       (select count(*) from public.events where status::text = 'unlisted') as events_using_it;
