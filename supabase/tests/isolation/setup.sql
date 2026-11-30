-- Two client organisations, users in every role, one platform admin, one user with no access.
insert into public.organizations (id, name, subscription_ends_on) values
  ('a0000000-0000-0000-0000-00000000000a', 'Org A', current_date + 60),
  ('b0000000-0000-0000-0000-00000000000b', 'Org B', current_date + 60);
insert into public.organization_billing (organization_id, monthly_fee, billing_notes) values
  ('a0000000-0000-0000-0000-00000000000a', 50000, 'A secret note'),
  ('b0000000-0000-0000-0000-00000000000b', 80000, 'B secret note')
on conflict (organization_id) do update set monthly_fee = excluded.monthly_fee, billing_notes = excluded.billing_notes;

insert into public.departments (id, name, organization_id) values
  ('a1000000-0000-0000-0000-0000000000d1', 'Pharmacy A', 'a0000000-0000-0000-0000-00000000000a'),
  ('a1000000-0000-0000-0000-0000000000d2', 'Lab A',      'a0000000-0000-0000-0000-00000000000a'),
  ('b1000000-0000-0000-0000-0000000000d1', 'Pharmacy B', 'b0000000-0000-0000-0000-00000000000b');

-- users (profiles are created by the sign-up trigger)
insert into auth.users (id, email) values
  ('a2000000-0000-0000-0000-000000000001', 'a-super@example.com'),
  ('a2000000-0000-0000-0000-000000000002', 'a-head@example.com'),
  ('a2000000-0000-0000-0000-000000000003', 'a-admin@example.com'),
  ('a2000000-0000-0000-0000-000000000004', 'a-staff@example.com'),
  ('a2000000-0000-0000-0000-000000000005', 'a-staff-lab@example.com'),
  ('b2000000-0000-0000-0000-000000000001', 'b-super@example.com'),
  ('b2000000-0000-0000-0000-000000000004', 'b-staff@example.com'),
  ('c2000000-0000-0000-0000-000000000001', 'platform@example.com'),
  ('c2000000-0000-0000-0000-000000000002', 'kaya-staff@example.com'),
  ('d2000000-0000-0000-0000-000000000001', 'nobody@example.com');

insert into public.user_roles (user_id, role, department_id, organization_id) values
  ('a2000000-0000-0000-0000-000000000001', 'super_admin', null, 'a0000000-0000-0000-0000-00000000000a'),
  ('a2000000-0000-0000-0000-000000000002', 'head_staff',  null, 'a0000000-0000-0000-0000-00000000000a'),
  ('a2000000-0000-0000-0000-000000000003', 'admin', 'a1000000-0000-0000-0000-0000000000d1', 'a0000000-0000-0000-0000-00000000000a'),
  ('a2000000-0000-0000-0000-000000000004', 'staff', 'a1000000-0000-0000-0000-0000000000d1', 'a0000000-0000-0000-0000-00000000000a'),
  ('a2000000-0000-0000-0000-000000000005', 'staff', 'a1000000-0000-0000-0000-0000000000d2', 'a0000000-0000-0000-0000-00000000000a'),
  ('b2000000-0000-0000-0000-000000000001', 'super_admin', null, 'b0000000-0000-0000-0000-00000000000b'),
  ('b2000000-0000-0000-0000-000000000004', 'staff', 'b1000000-0000-0000-0000-0000000000d1', 'b0000000-0000-0000-0000-00000000000b');

insert into public.platform_admins (user_id, role) values
  ('c2000000-0000-0000-0000-000000000001', 'owner'),
  ('c2000000-0000-0000-0000-000000000002', 'staff');

insert into public.items (id, name, department_id) values
  ('a3000000-0000-0000-0000-000000000001', 'A paracetamol', 'a1000000-0000-0000-0000-0000000000d1'),
  ('a3000000-0000-0000-0000-000000000002', 'A lab reagent', 'a1000000-0000-0000-0000-0000000000d2'),
  ('b3000000-0000-0000-0000-000000000001', 'B amoxicillin', 'b1000000-0000-0000-0000-0000000000d1');
insert into public.stock_in (item_id, quantity, date, logged_by) values
  ('a3000000-0000-0000-0000-000000000001', 100, current_date, 'a2000000-0000-0000-0000-000000000001'),
  ('b3000000-0000-0000-0000-000000000001', 200, current_date, 'b2000000-0000-0000-0000-000000000001');
insert into public.stock_out (item_id, quantity, date, logged_by) values
  ('a3000000-0000-0000-0000-000000000001', 5, current_date, 'a2000000-0000-0000-0000-000000000001'),
  ('b3000000-0000-0000-0000-000000000001', 9, current_date, 'b2000000-0000-0000-0000-000000000001');
