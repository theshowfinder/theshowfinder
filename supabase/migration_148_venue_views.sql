-- Visitors per venue (outreach plan, 18 Dec 2026): one count per person per show page or venue page a day, so outreach
-- emails can say "1,200 people looked at shows at the Royal Albert Hall this month". Written only by the
-- service role through bump_venue_view (api/event-stats); bots are filtered there.
create table if not exists public.venue_views_daily (
  venue_id uuid not null references public.venues(id) on delete cascade,
  day date not null,
  views integer not null default 0,
  primary key (venue_id, day)
);
alter table public.venue_views_daily enable row level security;
revoke all on public.venue_views_daily from anon, authenticated;
grant select, insert, update, delete on public.venue_views_daily to service_role;

create or replace function public.bump_venue_view(p_event uuid, p_venue uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.venue_views_daily (venue_id, day, views)
  select v.id, (now() at time zone 'Europe/London')::date, 1
  from public.venues v
  where v.id = coalesce(p_venue, (select e.venue_id from public.events e where e.id = p_event))
  on conflict (venue_id, day) do update set views = public.venue_views_daily.views + 1;
$$;
revoke all on function public.bump_venue_view(uuid, uuid) from public, anon, authenticated;
grant execute on function public.bump_venue_view(uuid, uuid) to service_role;

-- Visitors per venue over the last N days, by venue name (outreach leads store the venue name).
create or replace function public.venue_visitors(p_days integer default 30)
returns table (venue_id uuid, venue_name text, city text, visitors bigint)
language sql stable security definer set search_path = public as $$
  select v.id, v.name, v.city, sum(d.views)::bigint
  from public.venue_views_daily d join public.venues v on v.id = d.venue_id
  where d.day > (now() at time zone 'Europe/London')::date - p_days
  group by v.id, v.name, v.city;
$$;
revoke all on function public.venue_visitors(integer) from public, anon, authenticated;
grant execute on function public.venue_visitors(integer) to service_role;
