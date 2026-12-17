-- Migration 146 (17 Dec 2026): Gigsberg sales through our affiliate links (Chris: "how do I know when I make a sale").
-- The gigsberg-orders job reads Gigsberg's affiliate order list every few hours, keeps each order here (with Gigsberg's
-- own record in raw), and emails Chris about new ones. Shown in Admin -> Gigsberg. Server only. Safe to re-run.
create table if not exists public.gigsberg_orders (
  order_key      text primary key,
  event_name     text,
  quantity       int,
  amount         numeric,
  commission     numeric,
  commission_estimated boolean not null default false,
  currency       text,
  status         text,
  ordered_at     timestamptz,
  raw            jsonb not null,
  first_seen_at  timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists gigsberg_orders_time on public.gigsberg_orders (coalesce(ordered_at, first_seen_at) desc);
alter table public.gigsberg_orders enable row level security;
revoke all on public.gigsberg_orders from anon, authenticated;
grant select, insert, update, delete on public.gigsberg_orders to service_role;
