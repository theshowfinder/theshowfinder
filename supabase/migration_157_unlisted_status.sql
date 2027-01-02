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
-- changed in the same run.
--
-- Two more would sell tickets for it: claim_free_tickets and reserve_paid_tickets refuse only cancelled and postponed events,
-- and they can be called without the page. They now name the statuses that may be booked (the same three as today), so any
-- status added later is refused until someone allows it. Nothing else in them changes: sales window, capacity, limits, codes,
-- fees and who may call them. confirm_paid_order and void_ticket_order do not look at the event, so orders already made are
-- untouched. Tested on a real Postgres in tests/release/migration-157.test.ts.
--
-- One transaction: run the whole file at once. Its first step compares the live definitions with the ones that were
-- reviewed and tested (fingerprints below), so nothing can change between the check and the edits. If one differs, or the
-- result is not what it should be, everything is undone and the message says which.
begin;

do $$
declare want jsonb := '{
  "show_series_key": "66182bac2be5b32ab4cf759a26bbe3f9", "onsale_reissued_ids": "6b0a4040f061645949dd54de55d0a0b8",
  "claim_free_tickets": "841ae524437fe04a68fe3037bb2f232e", "reserve_paid_tickets": "d3da408cfcc2d3404b7b86462a3c64f4",
  "confirm_paid_order": "e0b248dacc7eb3ddd4f93dcbc4a7cf0e", "void_ticket_order": "19d71cf581c69503c65b91be21650255"}';
  r record;
begin
  if exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'event_status' and e.enumlabel = 'unlisted') then return; end if;   -- already applied
  for r in select key as name, value as md5, (select string_agg(md5(p.prosrc), ',') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = key) as live from jsonb_each_text(want) loop
    if r.live is distinct from r.md5 then raise exception 'migration 157: % is not the reviewed definition (%); nothing changed', r.name, coalesce(r.live, 'missing'); end if;
  end loop;
  if md5(pg_get_viewdef('public.link_venue_targets'::regclass, true)) <> '33fb47f5f914addbf3a567c749eca554' then raise exception 'migration 157: link_venue_targets is not the reviewed definition; nothing changed'; end if;
end $$;

alter type public.event_status add value if not exists 'unlisted';

do $$
declare d text; n text; f text;
begin
  d := regexp_replace(pg_get_viewdef('public.link_venue_targets'::regclass, true), ';\s*$', '');
  if position('unlisted' in d) = 0 then
    n := replace(d, $r$ARRAY['cancelled'::text, 'postponed'::text]$r$, $r$ARRAY['cancelled'::text, 'postponed'::text, 'unlisted'::text]$r$);
    if n = d then raise exception 'link_venue_targets: status line not found; nothing changed'; end if;
    -- Said again on purpose: "create or replace view" without it would drop the setting (found by the test, 31 Dec).
    execute 'create or replace view public.link_venue_targets with (security_invoker = true) as ' || n;
  end if;

  d := pg_get_functiondef('public.onsale_reissued_ids'::regproc);
  if position('unlisted' in d) = 0 then
    n := replace(d, $r$not in ('cancelled', 'postponed')$r$, $r$not in ('cancelled', 'postponed', 'unlisted')$r$);
    if n = d then raise exception 'onsale_reissued_ids: status line not found; nothing changed'; end if;
    execute n;
  end if;

  foreach f in array array['public.claim_free_tickets(uuid,text,text,integer)', 'public.reserve_paid_tickets(uuid,text,text,integer,text)'] loop
    d := pg_get_functiondef(f::regprocedure);
    if position($r$e.status::text not in ('upcoming', 'on_sale', 'sold_out')$r$ in d) = 0 then
      n := replace(d, $r$e.status in ('cancelled', 'postponed')$r$, $r$e.status::text not in ('upcoming', 'on_sale', 'sold_out')$r$);
      if n = d then raise exception '%: status line not found; nothing changed', f; end if;
      execute n;
    end if;
  end loop;
end $$;

-- Same access as before: the view is read by the server only.
grant select on public.link_venue_targets to service_role;

do $$
begin
  if position('unlisted' in pg_get_viewdef('public.link_venue_targets'::regclass)) = 0
    or position('unlisted' in pg_get_functiondef('public.onsale_reissued_ids'::regproc)) = 0
    or (select count(*) from pg_proc where oid in ('public.claim_free_tickets(uuid,text,text,integer)'::regprocedure, 'public.reserve_paid_tickets(uuid,text,text,integer,text)'::regprocedure)
          and position($r$e.status::text not in ('upcoming', 'on_sale', 'sold_out')$r$ in prosrc) > 0) <> 2
  then raise exception 'migration 157: the result is not as expected; nothing changed'; end if;
end $$;

commit;

-- Check: 'unlisted' is there, the definitions are the new ones, and no event uses it.
select (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'event_status' and e.enumlabel = 'unlisted') as value_added,
       position('unlisted' in pg_get_viewdef('public.link_venue_targets'::regclass)) > 0 as view_ok,
       position('unlisted' in pg_get_functiondef('public.onsale_reissued_ids'::regproc)) > 0 as function_ok,
       (select count(*) from pg_proc where oid in ('public.claim_free_tickets(uuid,text,text,integer)'::regprocedure, 'public.reserve_paid_tickets(uuid,text,text,integer,text)'::regprocedure)
          and position($r$e.status::text not in ('upcoming', 'on_sale', 'sold_out')$r$ in prosrc) > 0) = 2 as booking_ok,
       (select count(*) from public.events where status::text = 'unlisted') as events_using_it;
