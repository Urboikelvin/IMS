-- ============================================================================
-- KAYA team: platform owner + platform staff.
--
-- Until now every row in platform_admins had identical, full power. This gives
-- the platform two levels:
--
--   owner  you. Everything below, plus: onboard / suspend / edit clients,
--          record or void payments, and manage the KAYA team.
--   staff  KAYA employees. Can sign in and VIEW every client's counts, usage,
--          billing and the activity feed. Cannot change anything.
--
-- Neither level can ever read a client's stock records, audit log or user list
-- (that separation is untouched). Staff accounts are created by the owner from
-- the app (server function), never by SQL.
--
-- Existing platform_admins rows predate roles, so they all become OWNERS.
-- NEW rows default to "staff": a safe default. To add an owner by SQL, say so:
--   insert into public.platform_admins (user_id, role)
--   select id, 'owner' from auth.users where email = '...' on conflict do nothing;
--
-- One transaction; safe to re-run.
-- Run AFTER 20261104110000_tighten_privileges.sql.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Role column (existing admins become owners, exactly once)
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'platform_admins' and column_name = 'role'
  ) then
    alter table public.platform_admins add column role text not null default 'staff';
    alter table public.platform_admins
      add constraint platform_admins_role_check check (role in ('owner', 'staff'));
    update public.platform_admins set role = 'owner';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Who is the owner?
-- ----------------------------------------------------------------------------
create or replace function public.is_platform_owner()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.platform_admins where user_id = auth.uid() and role = 'owner'
  )
$$;
revoke all on function public.is_platform_owner() from public, anon;
grant execute on function public.is_platform_owner() to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. Reads stay open to the whole KAYA team; WRITES become owner-only
-- ----------------------------------------------------------------------------
drop policy if exists "organizations_insert_platform" on public.organizations;
drop policy if exists "organizations_update_platform" on public.organizations;
create policy "organizations_insert_platform" on public.organizations for insert to authenticated
  with check (public.is_platform_owner());
create policy "organizations_update_platform" on public.organizations for update to authenticated
  using (public.is_platform_owner()) with check (public.is_platform_owner());

drop policy if exists "organization_billing_insert" on public.organization_billing;
drop policy if exists "organization_billing_update" on public.organization_billing;
create policy "organization_billing_insert" on public.organization_billing for insert to authenticated
  with check (public.is_platform_owner());
create policy "organization_billing_update" on public.organization_billing for update to authenticated
  using (public.is_platform_owner()) with check (public.is_platform_owner());

-- Payments: only the owner may record or void one (same bodies as before; only the check changed).
create or replace function public.record_client_payment(
  _org_id uuid,
  _amount numeric,
  _paid_on date,
  _months integer,
  _reference text default null,
  _note text default null,
  _extend boolean default true
)
returns date
language plpgsql security definer set search_path = public as $$
declare
  org public.organizations;
  paid date := coalesce(_paid_on, current_date);
  new_end date;
  payment_id uuid;
begin
  if not public.is_platform_owner() then
    raise exception 'Only the platform owner can record payments.';
  end if;
  if _amount is null or _amount <= 0 then
    raise exception 'Enter an amount greater than zero.';
  end if;
  if _months is null or _months < 1 or _months > 36 then
    raise exception 'Months covered must be between 1 and 36.';
  end if;

  select * into org from public.organizations where id = _org_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  new_end := org.subscription_ends_on;
  if _extend then
    new_end := (greatest(coalesce(org.subscription_ends_on, paid), paid) + make_interval(months => _months))::date;
  end if;

  insert into public.client_payments (organization_id, amount, paid_on, months_covered, extended, reference, note, recorded_by)
  values (_org_id, _amount, paid, _months, _extend, nullif(btrim(_reference), ''), nullif(btrim(_note), ''), auth.uid())
  returning id into payment_id;

  if _extend then
    perform set_config('kaya.suppress_subscription_event', 'on', true);
    update public.organizations set subscription_ends_on = new_end where id = _org_id;
    perform set_config('kaya.suppress_subscription_event', 'off', true);
  end if;

  insert into public.platform_events (organization_id, organization_name, kind, details, actor_id)
  values (_org_id, org.name, 'payment.recorded',
          jsonb_build_object('payment_id', payment_id, 'amount', _amount, 'months', _months,
                             'extended', _extend, 'new_end', new_end),
          auth.uid());

  return new_end;
end;
$$;

create or replace function public.void_client_payment(_payment_id uuid)
returns date
language plpgsql security definer set search_path = public as $$
declare
  pay public.client_payments;
  org public.organizations;
  new_end date;
begin
  if not public.is_platform_owner() then
    raise exception 'Only the platform owner can void payments.';
  end if;

  select * into pay from public.client_payments where id = _payment_id for update;
  if not found then
    raise exception 'Payment not found.';
  end if;

  select * into org from public.organizations where id = pay.organization_id for update;
  new_end := org.subscription_ends_on;

  delete from public.client_payments where id = _payment_id;

  if pay.extended and org.subscription_ends_on is not null then
    new_end := (org.subscription_ends_on - make_interval(months => pay.months_covered))::date;
    perform set_config('kaya.suppress_subscription_event', 'on', true);
    update public.organizations set subscription_ends_on = new_end where id = org.id;
    perform set_config('kaya.suppress_subscription_event', 'off', true);
  end if;

  insert into public.platform_events (organization_id, organization_name, kind, details, actor_id)
  values (org.id, org.name, 'payment.voided',
          jsonb_build_object('amount', pay.amount, 'months', pay.months_covered, 'paid_on', pay.paid_on, 'new_end', new_end),
          auth.uid());

  return new_end;
end;
$$;

-- The owner can see the whole team; everyone else sees only their own row.
drop policy if exists "platform_admins_select_owner" on public.platform_admins;
create policy "platform_admins_select_owner" on public.platform_admins for select to authenticated
  using (public.is_platform_owner());

-- ----------------------------------------------------------------------------
-- 4. The platform can never be left without an owner
-- ----------------------------------------------------------------------------
create or replace function public.platform_admins_keep_owner()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'owner'
     and (tg_op = 'DELETE' or new.role <> 'owner')
     and not exists (
       select 1 from public.platform_admins where role = 'owner' and user_id <> old.user_id
     )
  then
    raise exception 'The platform must always have an owner.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
revoke all on function public.platform_admins_keep_owner() from public, anon, authenticated;

drop trigger if exists platform_admins_keep_owner on public.platform_admins;
create trigger platform_admins_keep_owner
  before update or delete on public.platform_admins
  for each row execute function public.platform_admins_keep_owner();

-- ----------------------------------------------------------------------------
-- 5. Team changes appear in the platform activity feed (written by the database)
-- ----------------------------------------------------------------------------
create or replace function public.platform_admins_activity()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  member public.platform_admins;
  member_email text;
begin
  member := case when tg_op = 'DELETE' then old else new end;
  select email into member_email from auth.users where id = member.user_id;
  insert into public.platform_events (kind, details)
  values (
    case when tg_op = 'DELETE' then 'team.removed' else 'team.added' end,
    jsonb_build_object('email', member_email, 'role', member.role)
  );
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
revoke all on function public.platform_admins_activity() from public, anon, authenticated;

drop trigger if exists platform_admins_activity on public.platform_admins;
create trigger platform_admins_activity
  after insert or delete on public.platform_admins
  for each row execute function public.platform_admins_activity();

commit;
