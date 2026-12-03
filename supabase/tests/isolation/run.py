"""Tenant-isolation tests: act as real signed-in / signed-out database roles and try
to break the rules. Every check runs in its own transaction that is rolled back.

Usage:  python3 run.py <database>      (connection settings come from PGHOST/PGPORT/PGUSER/PGPASSWORD)
Needs the fixtures in setup.sql loaded first (run-local.sh does all of it).
"""
import os, subprocess, sys, re
DB = sys.argv[1]
def psql(sql, user=None, role="authenticated"):
    pre = "begin;\n"
    if role: pre += f"set local role {role};\n"
    if user: pre += f"select set_config('request.jwt.claim.sub','{user}',true) \\g /dev/null\n"
    sql = sql.rstrip()
    if not sql.endswith(";"): sql += ";"
    full = pre + sql + "\nrollback;\n"
    p = subprocess.run(["psql","-d",DB,"-At","-v","ON_ERROR_STOP=1","-q"],
                       input=full, capture_output=True, text=True, env=os.environ)
    out = p.stdout.strip()
    err = (p.stderr or "").strip().splitlines()
    err = next((l for l in err if "ERROR" in l), "")
    return out, err

A_SUPER='a2000000-0000-0000-0000-000000000001'; A_HEAD='a2000000-0000-0000-0000-000000000002'
A_ADMIN='a2000000-0000-0000-0000-000000000003'; A_STAFF='a2000000-0000-0000-0000-000000000004'
A_STAFF_LAB='a2000000-0000-0000-0000-000000000005'
B_SUPER='b2000000-0000-0000-0000-000000000001'; B_STAFF='b2000000-0000-0000-0000-000000000004'
PLAT='c2000000-0000-0000-0000-000000000001'; PLAT_STAFF='c2000000-0000-0000-0000-000000000002'; NOBODY='d2000000-0000-0000-0000-000000000001'
ORG_A='a0000000-0000-0000-0000-00000000000a'; ORG_B='b0000000-0000-0000-0000-00000000000b'
DEPT_A1='a1000000-0000-0000-0000-0000000000d1'; DEPT_B='b1000000-0000-0000-0000-0000000000d1'
ITEM_A1='a3000000-0000-0000-0000-000000000001'; ITEM_A2='a3000000-0000-0000-0000-000000000002'
ITEM_B='b3000000-0000-0000-0000-000000000001'

results=[]
def check(name, ok, detail=""):
    results.append((name, ok, detail)); print(("PASS " if ok else "FAIL ")+name+("" if ok else f"   <-- {detail}"))

def rows(user, sql, role="authenticated"):
    return psql(sql, user, role)

def expect_count(name, user, sql, want, role="authenticated"):
    out, err = rows(user, f"select count(*) from ({sql}) q;", role)
    check(name, out == str(want) and not err, f"got count={out!r} err={err!r}, wanted {want}")

def expect_blocked(name, user, sql, role="authenticated"):
    """Statement must either raise an error or touch zero rows."""
    wrapped = f"with x as ({sql} returning 1) select count(*) from x;" if re.match(r"\s*(update|delete|insert)", sql, re.I) else sql
    out, err = rows(user, wrapped, role)
    blocked = bool(err) or out == "0"
    check(name, blocked, f"statement went through (rows={out!r})")

def expect_allowed(name, user, sql, role="authenticated"):
    wrapped = f"with x as ({sql} returning 1) select count(*) from x;"
    out, err = rows(user, wrapped, role)
    check(name, (not err) and out.isdigit() and int(out) >= 1, f"unexpectedly blocked: rows={out!r} err={err!r}")

print("== A. Org A super admin can see ONLY Org A ==")
expect_count("A sees only its own items", A_SUPER, "select id from public.items", 2)
expect_count("A does not see Org B's item", A_SUPER, f"select 1 from public.items where id='{ITEM_B}'", 0)
expect_count("A sees only its own departments", A_SUPER, "select 1 from public.departments", 2)
expect_count("A sees only users in its own org (roles)", A_SUPER, "select 1 from public.user_roles", 5)
expect_count("A sees only people in its own org (profiles)", A_SUPER, "select 1 from public.profiles", 5)
expect_count("A cannot read Org B's profiles by id", A_SUPER, f"select 1 from public.profiles where id='{B_SUPER}'", 0)
expect_count("A sees only its own organisation row", A_SUPER, "select 1 from public.organizations", 1)
expect_count("A sees only its own stock-in", A_SUPER, "select 1 from public.stock_in", 1)
expect_count("A sees only its own stock-out", A_SUPER, "select 1 from public.stock_out", 1)
expect_count("A cannot see billing (fees/notes)", A_SUPER, "select 1 from public.organization_billing", 0)
expect_count("A cannot see payments", A_SUPER, "select 1 from public.client_payments", 0)
expect_count("A cannot see the platform activity feed", A_SUPER, "select 1 from public.platform_events", 0)
expect_count("A cannot see the platform admin list", A_SUPER, "select 1 from public.platform_admins", 0)
expect_count("A's audit log has no Org B rows", A_SUPER, f"select 1 from public.audit_log where organization_id='{ORG_B}'", 0)

print("== B. Org A cannot WRITE into Org B ==")
expect_blocked("A cannot insert an item into B's department", A_SUPER, f"insert into public.items (name, department_id) values ('evil','{DEPT_B}')")
expect_blocked("A cannot rename B's item", A_SUPER, f"update public.items set name='pwned' where id='{ITEM_B}'")
expect_blocked("A cannot delete B's item", A_SUPER, f"delete from public.items where id='{ITEM_B}'")
expect_blocked("A cannot move its own item into B's department", A_SUPER, f"update public.items set department_id='{DEPT_B}' where id='{ITEM_A1}'")
expect_blocked("A cannot log stock-in against B's item", A_SUPER, f"insert into public.stock_in (item_id, quantity, date, logged_by) values ('{ITEM_B}', 1, current_date, '{A_SUPER}')")
expect_blocked("A cannot log stock-out against B's item", A_SUPER, f"insert into public.stock_out (item_id, quantity, date, logged_by) values ('{ITEM_B}', 1, current_date, '{A_SUPER}')")
expect_blocked("A cannot create a department in B", A_SUPER, f"insert into public.departments (name, organization_id) values ('x','{ORG_B}')")
expect_blocked("A cannot give a role inside B", A_SUPER, f"insert into public.user_roles (user_id, role, organization_id) values ('{NOBODY}', 'staff', '{ORG_B}')")
expect_blocked("A cannot change B's user roles", A_SUPER, f"update public.user_roles set role='staff' where user_id='{B_SUPER}'")
expect_blocked("A cannot delete B's users' roles", A_SUPER, f"delete from public.user_roles where user_id='{B_STAFF}'")
expect_blocked("A cannot move one of its users into B", A_SUPER, f"update public.user_roles set organization_id='{ORG_B}' where user_id='{A_STAFF}'")
expect_blocked("A cannot edit its own organisation row (status/fee/date)", A_SUPER, f"update public.organizations set status='active', subscription_ends_on = current_date + 9999 where id='{ORG_A}'")

print("== C. Role escalation inside one org ==")
expect_blocked("Staff cannot promote themselves", A_STAFF, f"update public.user_roles set role='super_admin' where user_id='{A_STAFF}'")
expect_blocked("Admin cannot promote themselves", A_ADMIN, f"update public.user_roles set role='super_admin' where user_id='{A_ADMIN}'")
expect_blocked("Head Staff cannot promote themselves", A_HEAD, f"update public.user_roles set role='super_admin' where user_id='{A_HEAD}'")
expect_blocked("Head Staff cannot demote a Super Admin", A_HEAD, f"update public.user_roles set role='staff' where user_id='{A_SUPER}'")
expect_blocked("Head Staff cannot delete a Super Admin", A_HEAD, f"delete from public.user_roles where user_id='{A_SUPER}'")
expect_blocked("Head Staff cannot grant Head Staff", A_HEAD, f"update public.user_roles set role='head_staff' where user_id='{A_STAFF}'")
expect_blocked("Head Staff cannot grant Super Admin", A_HEAD, f"update public.user_roles set role='super_admin' where user_id='{A_STAFF}'")
expect_blocked("Super Admin cannot change their own role", A_SUPER, f"update public.user_roles set role='staff' where user_id='{A_SUPER}'")
expect_blocked("Super Admin cannot delete their own role", A_SUPER, f"delete from public.user_roles where user_id='{A_SUPER}'")
expect_allowed("(control) Head Staff CAN change Staff -> Admin", A_HEAD, f"update public.user_roles set role='admin' where user_id='{A_STAFF}'")
expect_allowed("(control) Super Admin CAN make Head Staff", A_SUPER, f"update public.user_roles set role='head_staff', department_id=null where user_id='{A_STAFF}'")
expect_blocked("Staff cannot write roles at all", A_STAFF, f"insert into public.user_roles (user_id, role, department_id, organization_id) values ('{NOBODY}', 'staff', '{DEPT_A1}', '{ORG_A}')")

print("== D. Inside Org A: department scoping and privileges ==")
expect_count("Staff sees only their own department's items", A_STAFF, "select 1 from public.items", 1)
expect_count("Lab staff cannot see Pharmacy items", A_STAFF_LAB, f"select 1 from public.items where id='{ITEM_A1}'", 0)
expect_count("Head Staff sees every department in their org", A_HEAD, "select 1 from public.items", 2)
expect_blocked("Staff cannot create items", A_STAFF, f"insert into public.items (name, department_id) values ('x','{DEPT_A1}')")
expect_count("Staff cannot read the audit log", A_STAFF, "select 1 from public.audit_log", 0)
expect_count("Admin cannot read the audit log", A_ADMIN, "select 1 from public.audit_log", 0)
expect_blocked("Staff cannot edit their profile email", A_STAFF, f"update public.profiles set email='x@evil.com' where id='{A_STAFF}'")
expect_allowed("(control) Staff CAN edit their own name", A_STAFF, f"update public.profiles set name='New name' where id='{A_STAFF}'")
expect_allowed("(control) Staff can log stock-in for their dept's item", A_STAFF, f"insert into public.stock_in (item_id, quantity, date, logged_by) values ('{ITEM_A1}', 5, current_date, '{A_STAFF}')")
expect_blocked("Staff cannot log stock under someone else's name", A_STAFF, f"insert into public.stock_in (item_id, quantity, date, logged_by) values ('{ITEM_A1}', 5, current_date, '{A_SUPER}')")

print("== E. Audit log integrity ==")
expect_blocked("Nobody can forge an audit entry", A_SUPER, f"insert into public.audit_log (user_id, organization_id, action, entity) values ('{A_SUPER}','{ORG_A}','fake','x')")
expect_blocked("Nobody can edit the audit log", A_SUPER, "update public.audit_log set action='edited'")
expect_blocked("Nobody can delete from the audit log", A_SUPER, "delete from public.audit_log")
out, err = rows(A_SUPER, f"""insert into public.items (name, department_id) values ('Audited item','{DEPT_A1}') \\g /dev/null
  select count(*) from public.audit_log where action='item.create' and details->>'name'='Audited item' and organization_id='{ORG_A}' and user_id='{A_SUPER}';""")
check("(control) creating an item writes an audit row by itself", out == "1", f"{out!r} {err!r}")

print("== F. Billing and platform controls ==")
expect_blocked("Client cannot record a payment", A_SUPER, f"select public.record_client_payment('{ORG_A}', 1000, current_date, 12)")
expect_blocked("Client cannot void a payment", A_SUPER, "select public.void_client_payment(gen_random_uuid())")
expect_blocked("Client cannot read the platform overview", A_SUPER, "select 1/ (select count(*) from public.platform_org_overview())")
expect_blocked("Client cannot add a platform admin", A_SUPER, f"insert into public.platform_admins (user_id) values ('{A_SUPER}')")
expect_blocked("Client cannot delete its organisation", A_SUPER, f"delete from public.organizations where id='{ORG_A}'")
expect_blocked("Client cannot touch the rate-limit log", A_SUPER, "select 1 from public.rate_limit_log")

print("== G. Platform admin: manages clients, cannot read their inventory ==")
expect_count("Platform admin sees all organisations", PLAT, "select 1 from public.organizations", 3)
expect_count("Platform admin cannot read any items", PLAT, "select 1 from public.items", 0)
expect_count("Platform admin cannot read any stock", PLAT, "select 1 from public.stock_in", 0)
expect_count("Platform admin cannot read any audit log", PLAT, "select 1 from public.audit_log", 0)
expect_count("Platform admin cannot read client user lists", PLAT, "select 1 from public.user_roles where organization_id is not null and user_id <> '"+PLAT+"'", 0)
expect_count("Platform admin sees billing for every client", PLAT, "select 1 from public.organization_billing", 3)
out, err = rows(PLAT, f"select user_count||'/'||item_count from public.platform_org_overview() where org_id='{ORG_A}';")
check("Platform overview returns counts only (A: 5 users / 2 items)", out == "5/2", f"{out!r} {err!r}")
out, err = rows(PLAT, f"select public.record_client_payment('{ORG_A}', 50000, current_date, 1);")
check("(control) Platform admin can record a payment", bool(re.match(r"\d{4}-\d{2}-\d{2}$", out)) and not err, f"{out!r} {err!r}")
out, err = rows(PLAT, f"""select public.record_client_payment('{ORG_A}', 50000, current_date, 1) \\g /dev/null
  select (select count(*) from public.client_payments where organization_id='{ORG_A}')||'|'||(select count(*) from public.platform_events where kind='payment.recorded');""")
check("Payment writes a ledger row and an activity event", out == "1|1", f"{out!r} {err!r}")
expect_blocked("Platform admin cannot write payments directly", PLAT, f"insert into public.client_payments (organization_id, amount) values ('{ORG_A}', 1)")
expect_blocked("Platform admin cannot forge activity events", PLAT, f"insert into public.platform_events (kind) values ('client.created')")

print("== G2. KAYA staff (platform team, not owner): can look, cannot change ==")
expect_count("Staff sees every client organisation", PLAT_STAFF, "select 1 from public.organizations", 3)
expect_count("Staff sees every client's billing", PLAT_STAFF, "select 1 from public.organization_billing", 3)
out, err = rows(PLAT_STAFF, "select count(*) > 0 from public.platform_events;")
check("Staff can read the activity feed", out == "t" and not err, f"{out!r} {err!r}")
out, err = rows(PLAT_STAFF, f"select user_count||'/'||item_count from public.platform_org_overview() where org_id='{ORG_A}';")
check("Staff gets the per-client overview (counts only)", out == "5/2", f"{out!r} {err!r}")
expect_count("Staff cannot read any client's items", PLAT_STAFF, "select 1 from public.items", 0)
expect_count("Staff cannot read any client's stock", PLAT_STAFF, "select 1 from public.stock_in", 0)
expect_count("Staff cannot read any client's audit log", PLAT_STAFF, "select 1 from public.audit_log", 0)
expect_count("Staff cannot read any client's user list", PLAT_STAFF, f"select 1 from public.user_roles where organization_id is not null", 0)
expect_blocked("Staff cannot record a payment", PLAT_STAFF, f"select public.record_client_payment('{ORG_A}', 1000, current_date, 1)")
expect_blocked("Staff cannot void a payment", PLAT_STAFF, "select public.void_client_payment(gen_random_uuid())")
expect_blocked("Staff cannot suspend a client", PLAT_STAFF, f"update public.organizations set status='suspended' where id='{ORG_A}'")
expect_blocked("Staff cannot edit a client's details", PLAT_STAFF, f"update public.organizations set name='Renamed' where id='{ORG_A}'")
expect_blocked("Staff cannot create a client", PLAT_STAFF, "insert into public.organizations (name) values ('Sneaky Client')")
expect_blocked("Staff cannot change a client's fee", PLAT_STAFF, f"update public.organization_billing set monthly_fee=1 where organization_id='{ORG_A}'")
expect_blocked("Staff cannot add billing rows", PLAT_STAFF, "insert into public.organization_billing (organization_id, monthly_fee) values (gen_random_uuid(), 1)")
expect_blocked("Staff cannot add themselves as owner", PLAT_STAFF, f"update public.platform_admins set role='owner' where user_id='{PLAT_STAFF}'")
expect_blocked("Staff cannot add a platform admin", PLAT_STAFF, f"insert into public.platform_admins (user_id, role) values ('{NOBODY}', 'staff')")
expect_count("Staff sees only their own team row", PLAT_STAFF, "select 1 from public.platform_admins", 1)
expect_count("Owner sees the whole team", PLAT, "select 1 from public.platform_admins", 2)
expect_count("A client user sees no team rows", A_SUPER, "select 1 from public.platform_admins", 0)
expect_allowed("(control) Owner CAN edit a client's details", PLAT, f"update public.organizations set contact_name='Ada' where id='{ORG_A}'")
expect_allowed("(control) Owner CAN change a client's fee", PLAT, f"update public.organization_billing set monthly_fee=60000 where organization_id='{ORG_A}'")
expect_blocked("Owner cannot write the team through the API (server only)", PLAT, f"insert into public.platform_admins (user_id, role) values ('{NOBODY}', 'staff')")

print("== G2b. Billing cycle and agreed price ==")
out, err = rows(PLAT, f"select billing_cycle||'/'||coalesce(cycle_amount::text,'none') from public.organization_billing where organization_id='{ORG_A}';")
check("Existing clients default to monthly with no agreed price", out == "monthly/none" and not err, f"{out!r} {err!r}")
expect_allowed("(control) Owner CAN set a client's billing cycle", PLAT, f"update public.organization_billing set billing_cycle='annual' where organization_id='{ORG_A}'")
expect_allowed("(control) Owner CAN set an agreed price", PLAT, f"update public.organization_billing set cycle_amount=500000 where organization_id='{ORG_A}'")
expect_blocked("Staff cannot change a client's billing cycle", PLAT_STAFF, f"update public.organization_billing set billing_cycle='quarterly' where organization_id='{ORG_A}'")
expect_blocked("Staff cannot set an agreed price", PLAT_STAFF, f"update public.organization_billing set cycle_amount=1 where organization_id='{ORG_A}'")
expect_blocked("A client cannot change its own billing cycle", A_SUPER, f"update public.organization_billing set billing_cycle='annual' where organization_id='{ORG_A}'")
for label, sql in [("an unknown cycle", "billing_cycle='weekly'"), ("a zero agreed price", "cycle_amount=0"), ("a negative agreed price", "cycle_amount=-5")]:
    out, err = rows(None, f"update public.organization_billing set {sql} where organization_id='{ORG_A}';", role=None)
    check(f"The database itself rejects {label}", "violates check constraint" in err, f"{out!r} {err!r}")
out, err = rows(PLAT, f"""update public.organization_billing set billing_cycle='quarterly', cycle_amount=120000 where organization_id='{ORG_A}' \\g /dev/null
  select public.record_client_payment('{ORG_A}', 120000, current_date, 3);""")
check("A quarterly payment (3 months) is accepted and extends the date", bool(re.match(r"\d{4}-\d{2}-\d{2}$", out)) and not err, f"{out!r} {err!r}")

print("== G3. The platform always keeps an owner; team changes are logged ==")
out, err = rows(None, f"delete from public.platform_admins where user_id='{PLAT}';", role=None)
check("The only owner cannot be removed", "must always have an owner" in err, f"{out!r} {err!r}")
out, err = rows(None, f"update public.platform_admins set role='staff' where user_id='{PLAT}';", role=None)
check("The only owner cannot be demoted", "must always have an owner" in err, f"{out!r} {err!r}")
out, err = rows(None, f"""insert into public.platform_admins (user_id, role) values ('{NOBODY}', 'owner') \\g /dev/null
  delete from public.platform_admins where user_id='{PLAT}' \\g /dev/null
  select count(*) from public.platform_admins where role='owner';""", role=None)
check("(control) With a second owner, the first can be removed", out == "1" and not err, f"{out!r} {err!r}")
out, err = rows(None, f"""delete from public.platform_admins where user_id='{PLAT_STAFF}' \\g /dev/null
  select count(*) from public.platform_events where kind='team.removed' and details->>'email'='kaya-staff@example.com' and details->>'role'='staff';""", role=None)
check("Removing a team member is recorded in the activity feed", out == "1" and not err, f"{out!r} {err!r}")
out, err = rows(None, "select count(*) from public.platform_events where kind='team.added';", role=None)
check("Adding team members was recorded in the activity feed", out.isdigit() and int(out) >= 2, f"{out!r} {err!r}")

print("== H. Suspension cuts a client off instantly ==")
def suspended(sql, user): return psql(f"reset role;\nupdate public.organizations set status='suspended' where id='{ORG_A}';\nset local role authenticated;\n"+sql, user, role="authenticated")
for name, sql, want in [("items", "select count(*) from public.items", "0"),
                        ("departments", "select count(*) from public.departments", "0"),
                        ("stock_in", "select count(*) from public.stock_in", "0"),
                        ("audit log", "select count(*) from public.audit_log", "0"),
                        ("other users' profiles", f"select count(*) from public.profiles where id <> '{A_SUPER}'", "0")]:
    out, err = suspended(sql, A_SUPER)
    check(f"Suspended Org A super admin sees no {name}", out == want and not err, f"{out!r} {err!r}")
out, err = suspended("select count(*) from public.organizations", A_SUPER)
check("Suspended org can still read its own org row (to show the 'suspended' notice)", out == "1", f"{out!r} {err!r}")
out, err = suspended(f"with x as (insert into public.items (name, department_id) values ('s','{DEPT_A1}') returning 1) select count(*) from x", A_SUPER)
check("Suspended Org A cannot create anything", bool(err) or out == "0", f"{out!r}")

print("== I. Signed-out and no-access users ==")
for t in ["items","stock_in","stock_out","departments","profiles","user_roles","organizations","audit_log","organization_billing","platform_admins"]:
    out, err = rows(None, f"select count(*) from public.{t};", role="anon")
    check(f"Signed-out visitor is denied on {t}", bool(err) and "permission denied" in err, f"{out!r} {err!r}")
out, err = rows(None, "select public.has_role(gen_random_uuid(),'staff');", role="anon")
check("Signed-out visitor cannot call has_role()", "permission denied" in err, f"{out!r} {err!r}")
expect_count("A user with no role sees no items", NOBODY, "select 1 from public.items", 0)
expect_count("A user with no role sees no organisation", NOBODY, "select 1 from public.organizations", 0)
expect_count("A user with no role sees no other profiles", NOBODY, f"select 1 from public.profiles where id <> '{NOBODY}'", 0)
out, err = rows(A_SUPER, f"select public.has_role('{B_SUPER}','super_admin');")
check("Role probe: A cannot learn whether a B user is a super admin", out == "f", f"{out!r} {err!r}")

bad=[r for r in results if not r[1]]
print(f"\n{len(results)-len(bad)}/{len(results)} checks passed" + ("" if not bad else f" — {len(bad)} FAILED"))
sys.exit(1 if bad else 0)
