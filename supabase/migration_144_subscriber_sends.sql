-- Migration 144 (2 Dec 2026): one row per subscriber email we sent about something, so each is sent once:
-- 'onsale' (an act or venue they follow has a show going on sale now; ref = event id) and
-- 'weekend' (This weekend in your city; ref = the weekend's Friday date). Server only. Safe to re-run.
create table if not exists public.subscriber_sends (
  id       uuid primary key default gen_random_uuid(),
  email    text not null,
  kind     text not null,
  ref      text not null,
  sent_at  timestamptz not null default now(),
  unique (email, kind, ref)
);
alter table public.subscriber_sends enable row level security;
revoke all on public.subscriber_sends from anon, authenticated;
grant select, insert, update, delete on public.subscriber_sends to service_role;
