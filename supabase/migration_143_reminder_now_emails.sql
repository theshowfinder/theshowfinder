-- Migration 143 (2 Dec 2026): "On sale now" and "Presale open now" emails at release time, once per reminder.
-- Safe to re-run.
alter table public.event_reminders add column if not exists onsale_sent_at timestamptz;
alter table public.event_reminders add column if not exists presale_sent_at timestamptz;
create index if not exists event_reminders_onsale_pending_idx on public.event_reminders (event_id) where onsale_sent_at is null;
