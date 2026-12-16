-- Give this installation a persistent anonymous Supabase identity while keeping
-- every existing row owned by the original MONEYBALL account.
-- No business rows are copied, moved, or made public by this migration.

begin;

create schema if not exists private;

create table if not exists private.moneyball_app_owner (
  singleton boolean primary key default true check (singleton),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

insert into private.moneyball_app_owner (singleton, owner_user_id)
values (true, '668d578c-40dd-4767-8b9d-6b17c7eeebb5'::uuid)
on conflict (singleton) do nothing;

do $$
begin
  if not exists (
    select 1
    from private.moneyball_app_owner o
    join auth.users u on u.id = o.owner_user_id
    where o.singleton is true
      and o.owner_user_id = '668d578c-40dd-4767-8b9d-6b17c7eeebb5'::uuid
      and u.is_anonymous is false
  ) then
    raise exception 'MONEYBALL configured owner account does not match the existing permanent account';
  end if;
end
$$;

create table if not exists private.moneyball_device_owner_map (
  device_user_id uuid primary key references auth.users(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint moneyball_device_owner_map_not_self check (device_user_id <> owner_user_id)
);

create index if not exists moneyball_device_owner_map_owner_idx
  on private.moneyball_device_owner_map (owner_user_id);

alter table private.moneyball_app_owner enable row level security;
alter table private.moneyball_device_owner_map enable row level security;
revoke all on private.moneyball_app_owner from public, anon, authenticated;
revoke all on private.moneyball_device_owner_map from public, anon, authenticated;
grant usage on schema private to authenticated;

create or replace function private.moneyball_effective_owner_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when auth.uid() is null then null::uuid
    when coalesce((select u.is_anonymous from auth.users u where u.id = auth.uid()), false)
      then (select m.owner_user_id
            from private.moneyball_device_owner_map m
            where m.device_user_id = auth.uid())
    else auth.uid()
  end;
$function$;

revoke all on function private.moneyball_effective_owner_id() from public, anon;
grant execute on function private.moneyball_effective_owner_id() to authenticated;

create or replace function public.moneyball_current_owner_id()
returns uuid
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.moneyball_effective_owner_id();
$function$;

revoke all on function public.moneyball_current_owner_id() from public, anon;
grant execute on function public.moneyball_current_owner_id() to authenticated;

create or replace function public.moneyball_link_device_owner(p_device_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_caller uuid := auth.uid();
  v_expected_owner uuid;
  v_device_anonymous boolean;
  v_device_created_at timestamptz;
  v_linked_owner uuid;
begin
  if v_caller is null then
    raise exception 'Owner verification required' using errcode = '42501';
  end if;

  select o.owner_user_id
    into v_expected_owner
    from private.moneyball_app_owner o
   where o.singleton is true;

  if v_expected_owner is null or v_caller is distinct from v_expected_owner then
    raise exception 'This account is not authorized to bind a MONEYBALL device' using errcode = '42501';
  end if;

  if (select u.is_anonymous from auth.users u where u.id = v_caller) is distinct from false then
    raise exception 'A permanent owner session is required for device activation' using errcode = '42501';
  end if;

  select u.is_anonymous, u.created_at
    into v_device_anonymous, v_device_created_at
    from auth.users u
   where u.id = p_device_user_id;

  if not found or v_device_anonymous is distinct from true then
    raise exception 'A valid anonymous device account is required' using errcode = '42501';
  end if;

  if v_device_created_at < now() - interval '15 minutes' then
    raise exception 'Create a fresh device session and retry activation' using errcode = '42501';
  end if;

  insert into private.moneyball_device_owner_map (device_user_id, owner_user_id)
  values (p_device_user_id, v_caller)
  on conflict (device_user_id) do nothing;

  select m.owner_user_id
    into v_linked_owner
    from private.moneyball_device_owner_map m
   where m.device_user_id = p_device_user_id;

  if v_linked_owner is distinct from v_caller then
    raise exception 'This device account is already linked to a different owner' using errcode = '42501';
  end if;

  return true;
end;
$function$;

revoke all on function public.moneyball_link_device_owner(uuid) from public, anon;
grant execute on function public.moneyball_link_device_owner(uuid) to authenticated;

-- Existing owner-scoped RPCs must resolve the device identity to the original owner.
do $$
declare
  r record;
  v_definition text;
begin
  for r in
    select p.oid, p.proname, pg_get_functiondef(p.oid) as definition
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosrc like '%auth.uid()%'
      and p.proname not in ('moneyball_link_device_owner', 'moneyball_current_owner_id')
  loop
    v_definition := replace(r.definition, 'auth.uid()', 'private.moneyball_effective_owner_id()');
    if v_definition is distinct from r.definition then
      execute v_definition;
    end if;
  end loop;
end
$$;

-- Repoint only policies that currently enforce ownership through auth.uid().
-- Shared public fixture/reference reads and cron-token policies are untouched.
do $$
declare
  p record;
  v_using text;
  v_check text;
  v_sql text;
begin
  for p in
    select *
    from pg_policies
    where schemaname = 'public'
      and (
        coalesce(qual, '') like '%auth.uid()%'
        or coalesce(with_check, '') like '%auth.uid()%'
      )
  loop
    v_using := case
      when p.qual is null then null
      else replace(p.qual, 'auth.uid()', 'private.moneyball_effective_owner_id()')
    end;
    v_check := case
      when p.with_check is null then null
      else replace(p.with_check, 'auth.uid()', 'private.moneyball_effective_owner_id()')
    end;

    v_sql := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);

    -- Legacy MONEYBALL 3 policies target PUBLIC. Device sessions use the
    -- authenticated Postgres role, so make these ownership policies explicit.
    if p.roles = array['public']::name[] then
      v_sql := v_sql || ' to authenticated';
    end if;

    if v_using is not null and upper(p.cmd) in ('SELECT', 'UPDATE', 'DELETE', 'ALL') then
      v_sql := v_sql || format(' using (%s)', v_using);
    end if;
    if v_check is not null and upper(p.cmd) in ('INSERT', 'UPDATE', 'ALL') then
      v_sql := v_sql || format(' with check (%s)', v_check);
    end if;

    execute v_sql;
  end loop;
end
$$;

commit;
