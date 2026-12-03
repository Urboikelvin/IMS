-- ============================================================================
-- KAYA staging self-test.
--
-- HOW TO RUN: apply all migrations to a STAGING database (in file-name order),
-- open the Supabase SQL editor on it, paste this whole file, and run it.
--
-- It creates throwaway data, exercises the database logic that matters (stock
-- batches and balances, soft-delete, the role rules, the audit trail, the rate
-- limit, access rights) and then ALWAYS rolls everything back by raising an
-- error at the end. So an "error" is the NORMAL result:
--
--     SELF-TEST PASSED ...        <- everything behaved as designed
--     SELF-TEST FAILED ...        <- the message lists what went wrong
--
-- Nothing is saved either way. It needs at least one user in auth.users (sign
-- up one on staging first). Do not run it against production.
-- ============================================================================

do $selftest$
declare
  checks int := 0;
  failures text[] := '{}';
  skipped text[] := '{}';

  usr uuid;                       -- an existing user, for logged_by
  org uuid; dept uuid; dept2 uuid;
  item uuid; item2 uuid;
  batch_early uuid; batch_late uuid; batch_c uuid;
  out1 uuid;
  bal numeric; rem_early numeric; rem_late numeric;
  msg text;
  n int;

  head_u uuid := gen_random_uuid();
  super_u uuid := gen_random_uuid();
  staff_u uuid := gen_random_uuid();
  users_ok boolean := true;
  r1 boolean; r2 boolean; r3 boolean;
  missing text[] := '{}';
  t text;
  p text;
begin
  -- ==========================================================================
  -- Step 0: are the migrations actually applied? If not, say so plainly
  -- instead of letting later checks fail in confusing ways.
  -- ==========================================================================
  if to_regproc('public.allocate_stock_out_fefo') is null
     or position('pg_advisory_xact_lock' in pg_get_functiondef(to_regproc('public.allocate_stock_out_fefo')::oid)) = 0
     or position('stock_dropped' in coalesce(pg_get_functiondef(to_regproc('public.check_low_stock_and_notify')::oid), '')) = 0 then
    missing := missing || '20261103120000_fix_low_stock_fefo_and_soft_delete.sql';
  end if;
  if to_regclass('public.organization_billing') is null or to_regproc('public.record_client_payment') is null then
    missing := missing || '20261103180000_platform_billing_and_activity.sql';
  end if;
  if to_regproc('public.enforce_role_hierarchy') is null or to_regproc('public.consume_rate_limit') is null then
    missing := missing || '20261104100000_roles_audit_and_limits.sql';
  end if;
  if to_regproc('public.is_platform_owner') is null then
    missing := missing || '20261123100000_platform_team.sql';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'organization_billing' and column_name = 'billing_cycle'
  ) then
    missing := missing || '20261130100000_billing_cycle.sql';
  end if;
  if cardinality(missing) > 0 then
    raise exception E'SELF-TEST SETUP: these migrations do not appear to be applied on this database yet:\n- %\nApply them in file-name order, then run this test again.',
      array_to_string(missing, E'\n- ');
  end if;

  select id into usr from auth.users limit 1;
  if usr is null then
    raise exception 'SELF-TEST SETUP: there are no users in auth.users. Sign up one user on staging first, then run again.';
  end if;

  -- ---- test data (all rolled back at the end) ----
  insert into public.organizations (name) values ('zz-selftest-' || gen_random_uuid()) returning id into org;
  insert into public.departments (name, organization_id) values ('Selftest A', org) returning id into dept;
  insert into public.departments (name, organization_id) values ('Selftest B', org) returning id into dept2;
  insert into public.items (name, department_id) values ('Selftest item', dept) returning id into item;

  -- ==========================================================================
  -- Stock batches: first-expiring-first-out, balances, over-issue
  -- ==========================================================================
  insert into public.stock_in (item_id, quantity, date, expiry_date, logged_by)
    values (item, 10, current_date, date '2030-01-01', usr) returning id into batch_late;
  insert into public.stock_in (item_id, quantity, date, expiry_date, logged_by)
    values (item, 5, current_date, date '2029-01-01', usr) returning id into batch_early;

  select current_balance into bal from public.items where id = item;
  checks := checks + 1;
  if bal is distinct from 15 then failures := failures || format('T1 balance after two deliveries should be 15, got %s', bal); end if;

  insert into public.stock_out (item_id, quantity, date, logged_by) values (item, 7, current_date, usr) returning id into out1;
  select remaining_quantity into rem_early from public.stock_in where id = batch_early;
  select remaining_quantity into rem_late  from public.stock_in where id = batch_late;
  select current_balance into bal from public.items where id = item;
  checks := checks + 1;
  if rem_early is distinct from 0 or rem_late is distinct from 8 then
    failures := failures || format('T2 FEFO: issuing 7 should empty the earlier-expiring batch (0 left) and take 2 from the later one (8 left); got early=%s late=%s', rem_early, rem_late);
  end if;
  checks := checks + 1;
  if bal is distinct from 8 then failures := failures || format('T3 balance after issuing 7 should be 8, got %s', bal); end if;

  -- low-stock flag: only meaningful when no webhook is configured (otherwise the flag is rightly set)
  if coalesce(current_setting('app.settings.low_stock_webhook_url', true), '') = '' then
    checks := checks + 1;
    if (select low_stock_notified from public.items where id = item) then
      failures := failures || 'T4 an item must not be marked "notified" when no alert was actually sent (if Step 0 passed, check the low-stock trigger is attached to the items table)';
    end if;
  else
    skipped := skipped || 'T4 (low-stock webhook is configured on this database)';
  end if;

  -- cannot issue more than exists
  begin
    insert into public.stock_out (item_id, quantity, date, logged_by) values (item, 9, current_date, usr);
    checks := checks + 1;
    failures := failures || 'T5 issuing 9 when only 8 exist should have been refused';
  exception when others then
    checks := checks + 1;
    if sqlerrm not ilike '%insufficient%' then failures := failures || format('T5 over-issue refused, but with an unexpected message: %s', sqlerrm); end if;
  end;

  -- ==========================================================================
  -- Soft-delete / restore of a Stock Out
  -- ==========================================================================
  update public.stock_out set deleted_at = now() where id = out1;
  select remaining_quantity into rem_early from public.stock_in where id = batch_early;
  select remaining_quantity into rem_late  from public.stock_in where id = batch_late;
  select current_balance into bal from public.items where id = item;
  checks := checks + 1;
  if rem_early is distinct from 5 or rem_late is distinct from 10 or bal is distinct from 15 then
    failures := failures || format('T6 deleting a Stock Out should give the stock back (early=5, late=10, balance=15); got early=%s late=%s balance=%s', rem_early, rem_late, bal);
  end if;

  update public.stock_out set deleted_at = null where id = out1;
  select remaining_quantity into rem_early from public.stock_in where id = batch_early;
  select current_balance into bal from public.items where id = item;
  checks := checks + 1;
  if rem_early is distinct from 0 or bal is distinct from 8 then
    failures := failures || format('T7 restoring the Stock Out should take the stock again (early=0, balance=8); got early=%s balance=%s', rem_early, bal);
  end if;

  -- a batch already issued from cannot be soft-deleted
  begin
    update public.stock_in set deleted_at = now() where id = batch_late;
    checks := checks + 1;
    failures := failures || 'T8 a batch that has been issued from must not be deletable';
  exception when others then
    checks := checks + 1;
    if sqlerrm not ilike '%already been issued%' then failures := failures || format('T8 refused, but with an unexpected message: %s', sqlerrm); end if;
  end;

  -- an untouched batch CAN be soft-deleted, and the balance follows
  insert into public.stock_in (item_id, quantity, date, logged_by) values (item, 4, current_date, usr) returning id into batch_c;
  update public.stock_in set deleted_at = now() where id = batch_c;
  select current_balance into bal from public.items where id = item;
  checks := checks + 1;
  if bal is distinct from 8 then failures := failures || format('T9 soft-deleting an unissued 4-unit batch should leave the balance at 8, got %s', bal); end if;

  -- no stock against a deleted item
  insert into public.items (name, department_id) values ('Selftest deleted item', dept) returning id into item2;
  update public.items set deleted_at = now() where id = item2;
  begin
    insert into public.stock_in (item_id, quantity, date, logged_by) values (item2, 1, current_date, usr);
    checks := checks + 1;
    failures := failures || 'T10 stock must not be loggable against a deleted item';
  exception when others then
    checks := checks + 1;
    if sqlerrm not ilike '%deleted%' then failures := failures || format('T10 refused, but with an unexpected message: %s', sqlerrm); end if;
  end;

  -- ==========================================================================
  -- Role rule (as a pure truth table)
  -- ==========================================================================
  checks := checks + 1;
  if not (public.role_can_manage('super_admin','super_admin') and public.role_can_manage('super_admin','head_staff')
          and public.role_can_manage('head_staff','admin') and public.role_can_manage('head_staff','staff')) then
    failures := failures || 'T11 role rule: Super Admin must manage everyone and Head Staff must manage Admin and Staff';
  end if;
  checks := checks + 1;
  if public.role_can_manage('head_staff','super_admin') or public.role_can_manage('head_staff','head_staff')
     or public.role_can_manage('admin','staff') or public.role_can_manage('staff','staff') then
    failures := failures || 'T12 role rule: Head Staff must NOT manage Super Admin or Head Staff, and Admin/Staff manage no one';
  end if;

  -- ==========================================================================
  -- Role rule enforced on real rows, audit trail, rate limit
  -- (needs throwaway login rows; skipped if this database won't allow them)
  -- ==========================================================================
  begin
    insert into auth.users (id, email) values (head_u,  'selftest-head-'  || head_u  || '@example.invalid');
    insert into auth.users (id, email) values (super_u, 'selftest-super-' || super_u || '@example.invalid');
    insert into auth.users (id, email) values (staff_u, 'selftest-staff-' || staff_u || '@example.invalid');
  exception when others then
    users_ok := false;
    skipped := skipped || ('T13-T20 (could not create throwaway users here: ' || sqlerrm || ')');
  end;

  if users_ok then
    -- set up as a trusted server context (no signed-in user), which the role trigger lets through
    insert into public.user_roles (user_id, role, department_id, organization_id) values (super_u, 'super_admin', null, org);
    insert into public.user_roles (user_id, role, department_id, organization_id) values (head_u,  'head_staff',  null, org);
    insert into public.user_roles (user_id, role, department_id, organization_id) values (staff_u, 'staff', dept, org);

    -- act as the Head Staff user
    perform set_config('request.jwt.claim.sub', head_u::text, true);

    begin
      update public.user_roles set role = 'super_admin' where user_id = head_u;
      checks := checks + 1; failures := failures || 'T13 Head Staff promoted THEMSELVES to Super Admin (this is the bug that was fixed)';
    exception when others then
      checks := checks + 1;
      if sqlerrm not ilike '%own role%' then failures := failures || format('T13 refused, but with an unexpected message: %s', sqlerrm); end if;
    end;

    begin
      update public.user_roles set role = 'head_staff', department_id = null where user_id = staff_u;
      checks := checks + 1; failures := failures || 'T14 Head Staff promoted someone else to Head Staff';
    exception when others then
      checks := checks + 1;
      if sqlerrm not ilike '%can''t grant%' then failures := failures || format('T14 refused, but with an unexpected message: %s', sqlerrm); end if;
    end;

    begin
      delete from public.user_roles where user_id = super_u;
      checks := checks + 1; failures := failures || 'T15 Head Staff removed a Super Admin';
    exception when others then
      checks := checks + 1;  -- refused by the role rule or by the last-super-admin guard: either is correct
    end;

    begin
      update public.user_roles set role = 'admin', department_id = dept where user_id = staff_u;
      checks := checks + 1;  -- allowed: Head Staff may manage Staff/Admin
    exception when others then
      checks := checks + 1; failures := failures || format('T16 Head Staff should be able to make Staff an Admin, but: %s', sqlerrm);
    end;

    -- act as the Super Admin
    perform set_config('request.jwt.claim.sub', super_u::text, true);
    begin
      update public.user_roles set role = 'head_staff', department_id = null where user_id = staff_u;
      checks := checks + 1;  -- allowed
    exception when others then
      checks := checks + 1; failures := failures || format('T17 Super Admin should be able to grant Head Staff, but: %s', sqlerrm);
    end;

    -- audit trail: written by the database for a signed-in person
    update public.items set name = 'Selftest item renamed' where id = item;
    insert into public.stock_in (item_id, quantity, date, logged_by) values (item, 3, current_date, usr);
    select count(*) into n from public.audit_log where action = 'item.update' and entity_id = item and user_id = super_u;
    checks := checks + 1;
    if n <> 1 then failures := failures || format('T18 renaming an item should write exactly one "item.update" audit entry, found %s (balance/expiry updates must not count)', n); end if;
    select count(*) into n from public.audit_log where action = 'stock_in.create' and user_id = super_u;
    checks := checks + 1;
    if n < 1 then failures := failures || 'T19 logging stock in should write a "stock_in.create" audit entry'; end if;

    -- rate limit: allows exactly the limit, then refuses
    perform set_config('request.jwt.claim.sub', '', true);
    -- (called one at a time: Postgres doesn't guarantee the order a boolean expression is evaluated in)
    r1 := public.consume_rate_limit(super_u, 'selftest', 2, 10);
    r2 := public.consume_rate_limit(super_u, 'selftest', 2, 10);
    r3 := public.consume_rate_limit(super_u, 'selftest', 2, 10);
    checks := checks + 1;
    if not (r1 and r2) or r3 then
      failures := failures || format('T20 rate limit: two actions should pass and the third be refused; got %s, %s, %s', r1, r2, r3);
    end if;
  end if;

  perform set_config('request.jwt.claim.sub', '', true);

  -- ==========================================================================
  -- Access rights: what signed-out and signed-in users may do to each table.
  -- (Row-level security decides WHICH rows; these decide whether the door
  -- exists at all. Both must be right.)
  -- ==========================================================================
  checks := checks + 1;
  if has_table_privilege('authenticated', 'public.audit_log', 'INSERT') then
    failures := failures || 'T21 signed-in users must NOT be able to write audit entries directly';
  end if;
  checks := checks + 1;
  if has_column_privilege('authenticated', 'public.profiles', 'email', 'UPDATE')
     or not has_column_privilege('authenticated', 'public.profiles', 'name', 'UPDATE') then
    failures := failures || 'T22 users must be able to edit their profile name but NOT their profile email';
  end if;

  -- T23: tables that must be READ-ONLY (or not accessible at all) for signed-in users
  checks := checks + 1;
  foreach t in array array['client_payments','platform_events','platform_admins','audit_log'] loop
    foreach p in array array['INSERT','UPDATE','DELETE','TRUNCATE'] loop
      if has_table_privilege('authenticated', 'public.' || t, p) then
        failures := failures || format('T23 signed-in users must not have %s on %s (apply 20261104110000_tighten_privileges.sql)', p, t);
      end if;
    end loop;
  end loop;
  foreach t in array array['rate_limit_log'] loop
    foreach p in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'] loop
      if has_table_privilege('authenticated', 'public.' || t, p) then
        failures := failures || format('T23 signed-in users must not have %s on %s (server-only table; apply 20261104110000_tighten_privileges.sql)', p, t);
      end if;
    end loop;
  end loop;
  if has_table_privilege('authenticated', 'public.organizations', 'DELETE') then
    failures := failures || 'T23 signed-in users must not be able to delete clients (apply 20261104110000_tighten_privileges.sql)';
  end if;

  -- T24: signed-out visitors get nothing, anywhere
  checks := checks + 1;
  foreach t in array array['items','stock_in','stock_out','categories','departments','user_roles','profiles','audit_log',
                           'organizations','organization_billing','client_payments','platform_events','platform_admins','rate_limit_log'] loop
    foreach p in array array['SELECT','INSERT','UPDATE','DELETE'] loop
      if has_table_privilege('anon', 'public.' || t, p) then
        failures := failures || format('T24 signed-out visitors must not have %s on %s (apply 20261104110000_tighten_privileges.sql)', p, t);
      end if;
    end loop;
  end loop;

  -- T25: and the tightening must not have taken away what the app needs
  checks := checks + 1;
  foreach t in array array['items','stock_in','stock_out','categories','departments','user_roles','profiles','audit_log','organizations'] loop
    if not has_table_privilege('authenticated', 'public.' || t, 'SELECT') then
      failures := failures || format('T25 signed-in users have lost SELECT on %s, so the app would break', t);
    end if;
  end loop;
  if not (has_table_privilege('authenticated', 'public.stock_in', 'INSERT')
      and has_table_privilege('authenticated', 'public.stock_out', 'INSERT')
      and has_table_privilege('authenticated', 'public.items', 'INSERT')
      and has_table_privilege('authenticated', 'public.items', 'UPDATE')
      and has_table_privilege('authenticated', 'public.organization_billing', 'INSERT')
      and has_table_privilege('authenticated', 'public.organization_billing', 'UPDATE')) then
    failures := failures || 'T25 signed-in users have lost a right the app needs (insert stock in/out or items, update items, or save billing details)';
  end if;

  -- T26: signed-out visitors can't run any of the permission / admin functions
  checks := checks + 1;
  foreach t in array array[
    'public.has_role(uuid, public.app_role)', 'public.is_head_staff_or_above(uuid)',
    'public.is_platform_admin()', 'public.my_org_id()', 'public.active_org_id()',
    'public.dept_in_my_org(uuid)', 'public.shares_org_with(uuid)',
    'public.can_view_department(uuid, uuid)', 'public.is_dept_admin_or_above(uuid, uuid)',
    'public.get_user_department(uuid)', 'public.platform_org_overview()',
    'public.record_client_payment(uuid, numeric, date, integer, text, text, boolean)',
    'public.void_client_payment(uuid)', 'public.write_audit(uuid, text, text, uuid, jsonb)',
    'public.consume_rate_limit(uuid, text, integer, integer)'
  ] loop
    if has_function_privilege('anon', t::regprocedure, 'EXECUTE') then
      failures := failures || format('T26 signed-out visitors must not be able to run %s (re-apply 20260824155457_32d55067-a7f4-46f7-a481-f10e82e25fa9.sql and 20261104110000_tighten_privileges.sql)', t);
    end if;
  end loop;

  -- T27: ...while signed-in users keep the helpers the row-level-security policies call
  checks := checks + 1;
  foreach t in array array[
    'public.has_role(uuid, public.app_role)', 'public.is_head_staff_or_above(uuid)',
    'public.is_platform_admin()', 'public.active_org_id()', 'public.can_view_department(uuid, uuid)'
  ] loop
    if not has_function_privilege('authenticated', t::regprocedure, 'EXECUTE') then
      failures := failures || format('T27 signed-in users have lost the right to run %s, so the app would break', t);
    end if;
  end loop;

  -- ==========================================================================
  -- Report. Raising an error is what rolls every test row back.
  -- ==========================================================================
  if cardinality(failures) > 0 then
    msg := format(E'SELF-TEST FAILED: %s of %s checks failed (nothing was saved).\n- %s',
                  cardinality(failures), checks, array_to_string(failures, E'\n- '));
  else
    msg := format('SELF-TEST PASSED: all %s checks behaved as designed (nothing was saved).', checks);
  end if;
  if cardinality(skipped) > 0 then
    msg := msg || E'\nSkipped: ' || array_to_string(skipped, '; ');
  end if;
  raise exception '%', msg;
end
$selftest$;
