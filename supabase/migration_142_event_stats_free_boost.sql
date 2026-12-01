-- Migration 142 (1 Dec 2026): free Boost on an organiser's first event, and view / click counts for organiser listings
-- (for the "your event got X views" email the day after). Server only. Safe to re-run.
alter table public.event_submissions drop constraint if exists event_submissions_boost_check;
alter table public.event_submissions add constraint event_submissions_boost_check check (boost in ('boost', 'promoter', 'first_free'));

create table if not exists public.event_stats (
  event_id        uuid primary key references public.events(id) on delete cascade,
  views           integer not null default 0,
  ticket_clicks   integer not null default 0,
  updated_at      timestamptz not null default now(),
  report_sent_at  timestamptz
);
alter table public.event_stats enable row level security;
revoke all on public.event_stats from anon, authenticated;
grant select, insert, update, delete on public.event_stats to service_role;

-- Counts only organiser listings, so nothing else can grow the table.
create or replace function public.bump_event_stat(p_event uuid, p_kind text) returns void
language sql security definer set search_path = public as $$
  insert into public.event_stats (event_id, views, ticket_clicks)
  select e.id, case when p_kind = 'view' then 1 else 0 end, case when p_kind = 'click' then 1 else 0 end
  from public.events e where e.id = p_event and e.source = 'organiser'
  on conflict (event_id) do update
    set views = public.event_stats.views + excluded.views,
        ticket_clicks = public.event_stats.ticket_clicks + excluded.ticket_clicks,
        updated_at = now();
$$;
revoke all on function public.bump_event_stat(uuid, text) from public, anon, authenticated;
grant execute on function public.bump_event_stat(uuid, text) to service_role;
