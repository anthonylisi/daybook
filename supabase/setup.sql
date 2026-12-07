-- Daybook database setup. Run once in the Supabase SQL Editor.
-- One table holds every kind of entry, so there is exactly one set of access rules to get right.

create table if not exists public.entries (
  id          uuid primary key,                       -- made on the device, so a resend never duplicates
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind        text not null,                          -- e.g. 'weight', 'set', 'note'
  day         date,                                   -- the local date the entry belongs to
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null,                   -- when the device last edited it
  deleted     boolean not null default false,         -- deletions are marked, never removed
  synced_at   timestamptz not null default now()      -- when the server last stored it
);

create index if not exists entries_user_synced on public.entries (user_id, synced_at);

-- The latest edit wins: an older copy arriving late is ignored.
create or replace function public.entries_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- A device whose clock runs fast must not stamp an entry in the future, or later correct edits would lose to it.
  if new.updated_at > now() then
    new.updated_at := now();
  end if;
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;
  end if;
  new.synced_at := now();
  return new;
end;
$$;

drop trigger if exists entries_before_write on public.entries;
create trigger entries_before_write
  before insert or update on public.entries
  for each row execute function public.entries_before_write();

-- Access rules: a signed-in user sees and writes only their own rows. Nobody else sees anything.
alter table public.entries enable row level security;
alter table public.entries force row level security;

revoke all on public.entries from anon;
revoke all on public.entries from authenticated;
grant select, insert, update on public.entries to authenticated;

drop policy if exists "read own entries" on public.entries;
create policy "read own entries" on public.entries
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "add own entries" on public.entries;
create policy "add own entries" on public.entries
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "edit own entries" on public.entries;
create policy "edit own entries" on public.entries
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
