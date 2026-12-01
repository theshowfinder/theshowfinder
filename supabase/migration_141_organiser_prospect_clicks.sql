-- Migration 141: when a promoter first opens their personal sign-up link (theshowfinder.com/sell/<ref>). Safe to re-run.
alter table public.organiser_prospects add column if not exists clicked_at timestamptz;
create index if not exists organiser_prospects_clicked_idx on public.organiser_prospects (clicked_at) where clicked_at is not null;
