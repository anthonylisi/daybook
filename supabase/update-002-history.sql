-- Daybook update 002: keep every earlier version of an entry.
-- Run once in the Supabase SQL Editor. Safe to run again.
--
-- Why: sync copies the latest edit over the old one. If a faulty app version ever wrote wrong data,
-- the good copy would be gone. With this, each replaced version is kept and can be read back
-- in the dashboard (Table Editor > entries_history). The app itself cannot read or change this table.

create table if not exists public.entries_history (
  hist_id      bigint generated always as identity primary key,
  id           uuid not null,                         -- the entry this was a version of
  user_id      uuid not null,
  kind         text not null,
  day          date,
  data         jsonb not null,
  updated_at   timestamptz not null,
  deleted      boolean not null,
  synced_at    timestamptz not null,
  replaced_at  timestamptz not null default now()     -- when a newer version took its place
);

create index if not exists entries_history_entry on public.entries_history (id, replaced_at);

-- Nobody reaches this table through the app's connection: no access rules grant anything.
alter table public.entries_history enable row level security;
revoke all on public.entries_history from anon;
revoke all on public.entries_history from authenticated;

create or replace function public.entries_keep_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.entries_history (id, user_id, kind, day, data, updated_at, deleted, synced_at)
  values (old.id, old.user_id, old.kind, old.day, old.data, old.updated_at, old.deleted, old.synced_at);
  return null;
end;
$$;

revoke all on function public.entries_keep_history() from public;
revoke all on function public.entries_keep_history() from anon;
revoke all on function public.entries_keep_history() from authenticated;

drop trigger if exists entries_keep_history on public.entries;
create trigger entries_keep_history
  after update on public.entries
  for each row
  when (old.data is distinct from new.data or old.deleted is distinct from new.deleted
        or old.kind is distinct from new.kind or old.day is distinct from new.day)
  execute function public.entries_keep_history();
