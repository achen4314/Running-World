create table if not exists public.achen_backups (
 owner uuid primary key references auth.users(id) on delete cascade,
 updated_at timestamptz not null default now(),
 payload jsonb not null
);
alter table public.achen_backups enable row level security;
revoke all on public.achen_backups from anon, public;
grant select,insert,update,delete on public.achen_backups to authenticated;
drop policy if exists achen_owner on public.achen_backups;
create policy achen_owner on public.achen_backups for all to authenticated
 using (auth.uid() = owner) with check (auth.uid() = owner);
