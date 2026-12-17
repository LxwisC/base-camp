-- Base Camp sync: run this once in Supabase (SQL Editor > New query > paste > Run).
-- One table holds every saved item (workouts, runs, weigh-ins, swaps and the history files).
-- Row-level security means each signed-in person can only ever read and change their own rows.

create table if not exists public.docs (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  coll       text        not null,
  id         text        not null,
  data       jsonb,
  deleted    boolean     not null default false,
  changed_at timestamptz not null default now(),  -- when the phone made the change
  synced_at  timestamptz not null default now(),  -- when the server got it (set by the trigger)
  primary key (user_id, coll, id)
);

create index if not exists docs_user_synced on public.docs (user_id, synced_at);

-- The server's clock decides synced_at, so devices with a wrong clock still pull everything.
create or replace function public.docs_touch() returns trigger
language plpgsql as $$
begin
  new.synced_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists docs_touch on public.docs;
create trigger docs_touch before insert or update on public.docs
for each row execute function public.docs_touch();

alter table public.docs enable row level security;

drop policy if exists "own rows: read" on public.docs;
drop policy if exists "own rows: add" on public.docs;
drop policy if exists "own rows: change" on public.docs;
drop policy if exists "own rows: remove" on public.docs;

create policy "own rows: read"   on public.docs for select to authenticated using (user_id = auth.uid());
create policy "own rows: add"    on public.docs for insert to authenticated with check (user_id = auth.uid());
create policy "own rows: change" on public.docs for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own rows: remove" on public.docs for delete to authenticated using (user_id = auth.uid());

revoke all on public.docs from anon;
grant select, insert, update, delete on public.docs to authenticated;
