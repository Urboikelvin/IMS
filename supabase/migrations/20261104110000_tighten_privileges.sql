-- ============================================================================
-- Tighten table permissions.
--
-- Supabase automatically gives the "anon" (signed-out) and "authenticated"
-- (signed-in) roles broad rights on every new table. Row-level security is
-- what actually decides which rows anyone can touch, and it is doing its job
-- (for example nobody can write to client_payments: there is simply no policy
-- that allows it). But the broad rights shouldn't be there at all: if a policy
-- is ever added or loosened by mistake, they are the only thing left in the way.
--
--   1. KAYA has no signed-out access to any table, so "anon" gets nothing.
--   2. Signed-in users keep only what each table needs. In particular they
--      can't write to payments, the platform activity feed, the platform-admin
--      list, the rate-limit log or the audit log, and can't delete clients.
--   3. TRUNCATE, REFERENCES and TRIGGER (never used by the app, and not
--      controlled by row-level security) are removed for everyone.
--
-- Nothing the app does today needs any of the rights removed here. One
-- transaction; safe to re-run. Run AFTER 20261104100000_roles_audit_and_limits.sql.
-- ============================================================================

begin;

-- 1. Signed-out visitors: no table access at all.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- 3. Rights nothing in the app uses (and row-level security doesn't govern).
revoke truncate, references, trigger on all tables in schema public from authenticated;
alter default privileges in schema public revoke truncate, references, trigger on tables from authenticated;

-- 2. Signed-in users: exactly what each sensitive table needs.
revoke all on public.client_payments from authenticated;
grant select on public.client_payments to authenticated;

revoke all on public.platform_events from authenticated;
grant select on public.platform_events to authenticated;

revoke all on public.organization_billing from authenticated;
grant select, insert, update on public.organization_billing to authenticated;

revoke all on public.platform_admins from authenticated;
grant select on public.platform_admins to authenticated;

-- Only the server (service role) touches the rate-limit log.
revoke all on public.rate_limit_log from authenticated;

-- The audit log is read-only for people; the database writes it.
revoke all on public.audit_log from authenticated;
grant select on public.audit_log to authenticated;

-- Clients can be created and edited (by platform admins, through row-level
-- security) but never deleted through the API.
revoke delete on public.organizations from authenticated;

commit;
