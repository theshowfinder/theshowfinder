-- Migration 147 (17 Dec 2026): one act, one artist record. ~1,480 artist names exist twice or more ("Australian Pink
-- Floyd Show" / "The Australian Pink Floyd Show", two "Jimmy Carr"s), which splits an act's dates, follows and alerts.
-- merged_into: this record was merged into another (its page redirects there; nothing is deleted).
-- aliases: other names the act is known by. not_same_as: records a person said are a different act.
-- Safe to re-run.
alter table public.artists add column if not exists merged_into uuid references public.artists(id) on delete set null;
alter table public.artists add column if not exists aliases text[] not null default '{}';
alter table public.artists add column if not exists not_same_as uuid[] not null default '{}';
create index if not exists artists_merged_into on public.artists (merged_into) where merged_into is not null;

