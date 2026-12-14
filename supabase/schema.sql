begin;
create table if not exists public.achen_backups (
  owner uuid primary key references auth.users(id) on delete cascade,
  updated_at timestamptz not null default now(),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and
      payload->>'app' = 'Achen Running' and jsonb_typeof(payload->'records') = 'array')
);
alter table public.achen_backups enable row level security;
revoke all on public.achen_backups from anon, public;
grant select, insert, update, delete on public.achen_backups to authenticated;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public'
    and tablename='achen_backups' and policyname='achen_owner') then
    create policy achen_owner on public.achen_backups for all to authenticated
      using ((select auth.uid()) = owner) with check ((select auth.uid()) = owner);
  end if;
end $$;
commit;
select case when c.relrowsecurity
  and exists (select 1 from pg_policies where schemaname='public' and tablename='achen_backups' and policyname='achen_owner')
  and has_table_privilege('authenticated','public.achen_backups','INSERT')
  and not has_table_privilege('anon','public.achen_backups','SELECT')
  then 'RW_BACKUP_READY' else 'RW_CHECK_ACCESS' end as setup_status
from pg_class c where c.oid='public.achen_backups'::regclass;
