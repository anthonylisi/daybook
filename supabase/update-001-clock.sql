-- Update 1: run once in the Supabase SQL Editor. Safe to run more than once.
-- A device whose clock runs fast can no longer stamp an entry in the future.

create or replace function public.entries_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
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
