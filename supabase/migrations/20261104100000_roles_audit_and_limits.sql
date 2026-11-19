-- ============================================================================
-- Hardening: roles, audit trail, rate limits and a few smaller gaps.
--
--   1. Role hierarchy is now enforced BY THE DATABASE. Previously a Head Staff
--      user could promote themselves to Super Admin (or remove Super Admins)
--      by calling the API directly. Now: Super Admin can manage every role,
--      Head Staff can manage Admin and Staff only, and nobody can change their
--      own role.
--   2. The audit trail is written by database triggers, not by the browser, so
--      it can't be skipped or forged. Direct inserts into audit_log are
--      closed to signed-in users.
--   3. Rate limiting becomes atomic (a burst of parallel requests can no
--      longer slip past the limit).
--   4. Users can no longer edit their own profile email (low-stock alert
--      emails are sent to it); only their name.
--   5. Stock can't be logged against an item that has been deleted.
--
-- One transaction: it either applies fully or not at all. Safe to re-run.
-- Run AFTER 20261103180000_platform_billing_and_activity.sql.
--
-- DEPLOY ORDER: run this migration BEFORE deploying the new front-end. (The new
-- front-end no longer writes audit entries itself; the old one is simply
-- ignored by the database once step 2 is in place, so no entry is ever lost or
-- doubled.)
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Role hierarchy
-- ----------------------------------------------------------------------------

-- The rule in one place. Mirrored by src/lib/roles.ts for the screens.
create or replace function public.role_can_manage(_caller public.app_role, _target public.app_role)
returns boolean
language sql immutable
as $$
  select case _caller
    when 'super_admin' then true
    when 'head_staff'  then _target in ('admin', 'staff')
    else false
  end
$$;
grant execute on function public.role_can_manage(public.app_role, public.app_role) to authenticated;

create or replace function public.enforce_role_hierarchy()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  caller_role public.app_role;
begin
  -- No signed-in user means a trusted server context (the service-role server
  -- functions, which check the same rule themselves, or an operator in the SQL
  -- editor). Only requests made with a person's own login are restricted here.
  if caller is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  select role into caller_role from public.user_roles where user_id = caller;
  if caller_role is null then
    raise exception 'You do not have permission to change roles.';
  end if;

  if tg_op = 'INSERT' then
    if new.user_id = caller then
      raise exception 'You cannot change your own role.';
    end if;
    if not public.role_can_manage(caller_role, new.role) then
      raise exception 'Your role can''t grant the % role.', replace(new.role::text, '_', ' ');
    end if;
    return new;

  elsif tg_op = 'UPDATE' then
    -- (An upsert over an existing person arrives here too, so their CURRENT
    -- role is checked as well as the one they are being given.)
    if old.user_id = caller or new.user_id = caller then
      raise exception 'You cannot change your own role.';
    end if;
    if new.user_id <> old.user_id then
      raise exception 'A role cannot be reassigned to a different person.';
    end if;
    if not public.role_can_manage(caller_role, old.role) then
      raise exception 'Your role can''t change a % account.', replace(old.role::text, '_', ' ');
    end if;
    if not public.role_can_manage(caller_role, new.role) then
      raise exception 'Your role can''t grant the % role.', replace(new.role::text, '_', ' ');
    end if;
    return new;

  else -- DELETE
    if old.user_id = caller then
      raise exception 'You cannot change your own role.';
    end if;
    if not public.role_can_manage(caller_role, old.role) then
      raise exception 'Your role can''t change a % account.', replace(old.role::text, '_', ' ');
    end if;
    return old;
  end if;
end;
$$;
revoke all on function public.enforce_role_hierarchy() from public, anon, authenticated;

drop trigger if exists user_roles_enforce_hierarchy on public.user_roles;
create trigger user_roles_enforce_hierarchy
before insert or update or delete on public.user_roles
for each row execute function public.enforce_role_hierarchy();

-- ----------------------------------------------------------------------------
-- 2. Audit trail written by the database
-- ----------------------------------------------------------------------------

-- Only a real signed-in person's actions are recorded here. The service-role
-- server functions (create/remove user, create client) write their own entries.
create or replace function public.write_audit(
  _org uuid, _action text, _entity text, _entity_id uuid, _details jsonb
)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is null then return; end if;
  insert into public.audit_log (user_id, organization_id, action, entity, entity_id, details)
  values (auth.uid(), _org, _action, _entity, _entity_id, coalesce(_details, '{}'::jsonb));
end;
$$;
revoke all on function public.write_audit(uuid, text, text, uuid, jsonb) from public, anon, authenticated;

create or replace function public.audit_items()
returns trigger language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  select organization_id into org from public.departments where id = new.department_id;

  if tg_op = 'INSERT' then
    perform public.write_audit(org, 'item.create', 'items', new.id, jsonb_build_object(
      'name', new.name, 'category_id', new.category_id, 'unit', new.unit,
      'reorder_threshold', new.reorder_threshold, 'unit_price', new.unit_price,
      'department_id', new.department_id));
  elsif new.deleted_at is not null and old.deleted_at is null then
    perform public.write_audit(org, 'item.delete', 'items', new.id, jsonb_build_object('name', new.name));
  elsif new.deleted_at is null and (
        new.name is distinct from old.name
     or new.category_id is distinct from old.category_id
     or new.unit is distinct from old.unit
     or new.reorder_threshold is distinct from old.reorder_threshold
     or new.unit_price is distinct from old.unit_price
     or new.department_id is distinct from old.department_id) then
    -- balance / expiry / alert-flag updates made by other triggers are not edits
    perform public.write_audit(org, 'item.update', 'items', new.id, jsonb_build_object(
      'name', new.name, 'category_id', new.category_id, 'unit', new.unit,
      'reorder_threshold', new.reorder_threshold, 'unit_price', new.unit_price,
      'department_id', new.department_id));
  end if;
  return null;
end;
$$;
revoke all on function public.audit_items() from public, anon, authenticated;
drop trigger if exists items_audit on public.items;
create trigger items_audit after insert or update on public.items
for each row execute function public.audit_items();

create or replace function public.audit_categories()
returns trigger language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  if tg_op = 'INSERT' then
    select organization_id into org from public.departments where id = new.department_id;
    perform public.write_audit(org, 'category.create', 'categories', new.id, jsonb_build_object('name', new.name));
  else
    select organization_id into org from public.departments where id = old.department_id;
    perform public.write_audit(org, 'category.delete', 'categories', old.id, jsonb_build_object('name', old.name));
  end if;
  return null;
end;
$$;
revoke all on function public.audit_categories() from public, anon, authenticated;
drop trigger if exists categories_audit on public.categories;
create trigger categories_audit after insert or delete on public.categories
for each row execute function public.audit_categories();

create or replace function public.audit_stock_in()
returns trigger language plpgsql security definer set search_path = public as $$
declare org uuid; item uuid;
begin
  if tg_op = 'DELETE' then item := old.item_id; else item := new.item_id; end if;
  select d.organization_id into org
  from public.items i join public.departments d on d.id = i.department_id
  where i.id = item;

  if tg_op = 'INSERT' then
    perform public.write_audit(org, 'stock_in.create', 'stock_in', new.id,
      jsonb_build_object('item_id', new.item_id, 'quantity', new.quantity));
  elsif tg_op = 'DELETE' then
    perform public.write_audit(org, 'stock_in.delete', 'stock_in', old.id,
      jsonb_build_object('item_id', old.item_id, 'quantity', old.quantity));
  elsif new.deleted_at is not null and old.deleted_at is null then
    perform public.write_audit(org, 'stock_in.delete', 'stock_in', new.id,
      jsonb_build_object('item_id', new.item_id, 'quantity', new.quantity));
  elsif new.quantity is distinct from old.quantity then
    -- (remaining_quantity changes come from stock-out allocation and are not edits)
    perform public.write_audit(org, 'stock_in.update', 'stock_in', new.id,
      jsonb_build_object('item_id', new.item_id, 'quantity', new.quantity, 'previous_quantity', old.quantity));
  end if;
  return null;
end;
$$;
revoke all on function public.audit_stock_in() from public, anon, authenticated;
drop trigger if exists stock_in_audit on public.stock_in;
create trigger stock_in_audit after insert or update or delete on public.stock_in
for each row execute function public.audit_stock_in();

create or replace function public.audit_stock_out()
returns trigger language plpgsql security definer set search_path = public as $$
declare org uuid; item uuid;
begin
  if tg_op = 'DELETE' then item := old.item_id; else item := new.item_id; end if;
  select d.organization_id into org
  from public.items i join public.departments d on d.id = i.department_id
  where i.id = item;

  if tg_op = 'INSERT' then
    perform public.write_audit(org, 'stock_out.create', 'stock_out', new.id,
      jsonb_build_object('item_id', new.item_id, 'quantity', new.quantity));
  elsif tg_op = 'DELETE' then
    perform public.write_audit(org, 'stock_out.delete', 'stock_out', old.id,
      jsonb_build_object('item_id', old.item_id, 'quantity', old.quantity));
  elsif new.deleted_at is not null and old.deleted_at is null then
    perform public.write_audit(org, 'stock_out.delete', 'stock_out', new.id,
      jsonb_build_object('item_id', new.item_id, 'quantity', new.quantity));
  elsif new.quantity is distinct from old.quantity then
    perform public.write_audit(org, 'stock_out.update', 'stock_out', new.id,
      jsonb_build_object('item_id', new.item_id, 'quantity', new.quantity, 'previous_quantity', old.quantity));
  end if;
  return null;
end;
$$;
revoke all on function public.audit_stock_out() from public, anon, authenticated;
drop trigger if exists stock_out_audit on public.stock_out;
create trigger stock_out_audit after insert or update or delete on public.stock_out
for each row execute function public.audit_stock_out();

create or replace function public.audit_departments()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.write_audit(new.organization_id, 'department.create', 'departments', new.id, jsonb_build_object('name', new.name));
  elsif tg_op = 'UPDATE' then
    if new.name is distinct from old.name then
      perform public.write_audit(new.organization_id, 'department.rename', 'departments', new.id,
        jsonb_build_object('name', new.name, 'previous_name', old.name));
    end if;
  else
    perform public.write_audit(old.organization_id, 'department.delete', 'departments', old.id, jsonb_build_object('name', old.name));
  end if;
  return null;
end;
$$;
revoke all on function public.audit_departments() from public, anon, authenticated;
drop trigger if exists departments_audit on public.departments;
create trigger departments_audit after insert or update or delete on public.departments
for each row execute function public.audit_departments();

create or replace function public.audit_user_roles()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.write_audit(new.organization_id, 'user.create', 'user_roles', new.user_id,
      jsonb_build_object('role', new.role,
        'email', (select p.email from public.profiles p where p.id = new.user_id)));
  elsif tg_op = 'UPDATE' then
    if new.role is distinct from old.role or new.department_id is distinct from old.department_id then
      perform public.write_audit(new.organization_id, 'user.role_change', 'user_roles', new.user_id,
        jsonb_build_object('role', new.role, 'departmentId', new.department_id, 'previous_role', old.role));
    end if;
  else
    perform public.write_audit(old.organization_id, 'user.remove', 'user_roles', old.user_id,
      jsonb_build_object('role', old.role));
  end if;
  return null;
end;
$$;
revoke all on function public.audit_user_roles() from public, anon, authenticated;
drop trigger if exists user_roles_audit on public.user_roles;
create trigger user_roles_audit after insert or update or delete on public.user_roles
for each row execute function public.audit_user_roles();

-- Signed-in users can no longer write audit entries themselves.
drop policy if exists "audit_insert" on public.audit_log;
revoke insert on public.audit_log from authenticated;

-- ----------------------------------------------------------------------------
-- 3. Atomic rate limiting
-- ----------------------------------------------------------------------------

-- Returns true and records the action if the person is under the limit,
-- false if they are over it. The advisory lock makes check-and-record one step,
-- so parallel requests can't all pass the check at once.
create or replace function public.consume_rate_limit(
  _user_id uuid, _action text, _max integer, _window_minutes integer
)
returns boolean
language plpgsql
security definer set search_path = public
as $$
declare used integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(_user_id::text || ':' || _action, 0));

  select count(*) into used
  from public.rate_limit_log
  where user_id = _user_id and action = _action
    and created_at > now() - make_interval(mins => _window_minutes);

  if used >= _max then
    return false;
  end if;

  insert into public.rate_limit_log (user_id, action) values (_user_id, _action);
  delete from public.rate_limit_log where created_at < now() - interval '1 day';
  return true;
end;
$$;
revoke all on function public.consume_rate_limit(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(uuid, text, integer, integer) to service_role;

-- ----------------------------------------------------------------------------
-- 4. Profile email is not user-editable
-- ----------------------------------------------------------------------------

revoke update on public.profiles from authenticated;
grant update (name) on public.profiles to authenticated;

-- ----------------------------------------------------------------------------
-- 5. No stock against deleted items
-- ----------------------------------------------------------------------------

create or replace function public.block_movement_on_deleted_item()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.items where id = new.item_id and deleted_at is not null) then
    raise exception 'This item has been deleted, so stock can''t be logged against it.';
  end if;
  return new;
end;
$$;
revoke all on function public.block_movement_on_deleted_item() from public, anon, authenticated;

drop trigger if exists stock_in_block_deleted_item on public.stock_in;
create trigger stock_in_block_deleted_item before insert on public.stock_in
for each row execute function public.block_movement_on_deleted_item();

drop trigger if exists stock_out_block_deleted_item on public.stock_out;
create trigger stock_out_block_deleted_item before insert on public.stock_out
for each row execute function public.block_movement_on_deleted_item();

commit;
