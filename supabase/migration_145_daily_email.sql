-- Migration 145 (16 Dec 2026): the daily subscriber email ("Your daily update", Chris 11 Dec).
-- 1. email_log: one row per email we send a subscriber (daily update, welcome, follow confirmation...), with what was in
--    it, so Admin -> Subscribers can show exactly what each person got. ref is the London day for the daily email, so
--    a second run the same day cannot send twice.
-- 2. subscribers.email_frequency: 'daily' (default) or 'weekly' (Mondays only), chosen on the unsubscribe page.
-- 3. email_settings: the daily email's switch. Starts in 'preview' (sends sample copies to hello@ only) until Chris
--    presses "Start sending" in Admin -> Subscribers.
-- Server only. Safe to re-run.
create table if not exists public.email_log (
  id        bigserial primary key,
  email     text not null,
  kind      text not null,
  ref       text,
  subject   text,
  summary   jsonb,
  resend_id text,
  status    text not null default 'sent',
  sent_at   timestamptz not null default now()
);
create unique index if not exists email_log_once on public.email_log (email, kind, ref) where ref is not null;
create index if not exists email_log_email_time on public.email_log (email, sent_at desc);
create index if not exists email_log_time on public.email_log (sent_at desc);
alter table public.email_log enable row level security;
revoke all on public.email_log from anon, authenticated;
grant select, insert, update, delete on public.email_log to service_role;
grant usage, select on sequence public.email_log_id_seq to service_role;

alter table public.subscribers add column if not exists email_frequency text not null default 'daily';
do $$ begin
  alter table public.subscribers add constraint subscribers_email_frequency_check check (email_frequency in ('daily', 'weekly'));
exception when duplicate_object then null; end $$;

create table if not exists public.email_settings (
  id          int primary key default 1 check (id = 1),
  daily_mode  text not null default 'preview' check (daily_mode in ('off', 'preview', 'live')),
  updated_at  timestamptz not null default now()
);
insert into public.email_settings (id) values (1) on conflict (id) do nothing;
alter table public.email_settings enable row level security;
revoke all on public.email_settings from anon, authenticated;
grant select, insert, update on public.email_settings to service_role;
