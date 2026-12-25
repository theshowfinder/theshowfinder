-- Migration 154: the health check's "time pairs pending" counts only pairs not yet done (25 Dec 2026).
-- It counted every seller + council pair with two times, including ones the facts check had already turned into
-- doors + start (council copy folded in, seller has doors before start). So it rose every night as work was done:
-- 61 -> 69 -> 72, of which 69 were finished. A pair is open until the council copy is folded into the seller's
-- listing and that listing has a doors time before a start later than the council's time.
do $$
declare d text; n text;
begin
  d := regexp_replace(pg_get_functiondef('site_invariants'::regproc), ';\s*$', '');
  n := replace(d, '(select count(*) from facts_time_pairs())',
    '(select count(*) from facts_time_pairs() p join events c on c.id = p.council_id join events s on s.id = p.seller_id where not (c.merged_into = p.seller_id and s.doors_time is not null and s.doors_time < s.start_date and s.start_date > p.council_start))');
  if n = d then raise exception 'site_invariants: time_pairs_pending line not found'; end if;
  execute n;
end $$;

grant execute on function site_invariants() to service_role;
