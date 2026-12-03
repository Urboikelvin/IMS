-- ============================================================================
-- Billing cycle + agreed price per cycle.
--
-- Clients don't all pay monthly. Each client now has:
--   billing_cycle  how often they normally pay: monthly | quarterly | annual
--                  (this pre-selects "months covered" when you record a payment)
--   cycle_amount   OPTIONAL agreed price for one cycle, e.g. a discounted annual
--                  fee. When set, it is the suggested payment; when blank the
--                  suggestion stays "standard monthly rate x months".
--
-- Nothing about payments changes: record_client_payment() already takes any
-- number of months (1-36), and the renewal date moves by exactly that many.
-- Existing clients become 'monthly' with no agreed price, i.e. unchanged.
--
-- Same access as the rest of organization_billing: the KAYA team can read it;
-- only the platform owner can change it (policies from platform_team).
-- One transaction; safe to re-run. Run AFTER 20261123100000_platform_team.sql.
-- ============================================================================

begin;

alter table public.organization_billing
  add column if not exists billing_cycle text not null default 'monthly',
  add column if not exists cycle_amount numeric(14, 2);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'organization_billing_cycle_check') then
    alter table public.organization_billing
      add constraint organization_billing_cycle_check
      check (billing_cycle in ('monthly', 'quarterly', 'annual'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'organization_billing_cycle_amount_check') then
    alter table public.organization_billing
      add constraint organization_billing_cycle_amount_check
      check (cycle_amount is null or cycle_amount > 0);
  end if;
end $$;

commit;
