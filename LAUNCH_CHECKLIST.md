# KAYA launch checklist

Work through this top to bottom. The code is ready for it; the steps below are the ones only you can do (they need your Supabase, Vercel and GitHub accounts). Tick each box as you go.

## 1. Today, before anything else

- [ ] **Rotate the Supabase service-role key** (it was committed to git). Supabase dashboard → Project Settings → API Keys. Legacy keys can't be rotated one at a time: either rotate the JWT secret, or switch to the new `sb_secret_…` key and disable the legacy ones.
- [ ] Put the new key in **Vercel → Project → Settings → Environment Variables** as `SUPABASE_SERVICE_ROLE_KEY`. Redeploy.
- [ ] In your repo: `git rm --cached .env` and commit. (`.env` is already in `.gitignore`.)
- [ ] Make the GitHub repo **private** (rotating is the real fix, this is the extra lock).
- [ ] If the repo was ever public, check Supabase → Logs for requests you don't recognise.

## 2. Apply the database changes — on STAGING first

Create a second Supabase project (or a branch) as staging and a second Vercel deployment pointing at it.

Run these in the Supabase SQL editor, **in this order**:

1. `supabase/migrations/20261103120000_fix_low_stock_fefo_and_soft_delete.sql`
2. `supabase/migrations/20261103180000_platform_billing_and_activity.sql`
3. `supabase/migrations/20261104100000_roles_audit_and_limits.sql`
4. `supabase/migrations/20261104110000_tighten_privileges.sql`
5. `supabase/migrations/20261123100000_platform_team.sql` (adds the KAYA team: your existing platform-admin row becomes the **owner**)
6. `supabase/migrations/20261130100000_billing_cycle.sql` (adds each client's billing cycle and optional agreed price; existing clients stay monthly)

Then run **`supabase/tests/staging_selftest.sql`**. It ends with an "error", which is normal and rolls everything back. You want to see `SELF-TEST PASSED`. If it says `FAILED`, send me the message. If it says a migration "does not appear to be applied", run that file and try again.

> Always apply migrations **before** deploying the matching code. The audit log, for example, is now written by the database; deploying new code first would leave a gap.

## 3. Supabase dashboard settings (Authentication)

- [ ] **Disable public sign-ups** (Authentication → Sign In / Providers → turn off "Allow new users to sign up"). Everyone is created by an admin.
- [ ] **Redirect URLs:** add `https://YOUR-DOMAIN/auth` (and your staging URL's `/auth`). Password-reset links won't work without this. Also set **Site URL** to your real domain.
- [ ] **Custom SMTP** (Authentication → Emails → SMTP). The built-in sender allows only a handful of emails per hour, so password resets will fail under real use. You already use Resend for alerts; use it here too.
- [ ] **Password strength:** minimum length 10, and turn on **leaked-password protection** if your plan has it.
- [ ] **Multi-factor authentication** on your own Supabase, Vercel and GitHub accounts. These hold the keys to everything.
- [ ] Platform admins: only add people you fully trust (`insert into platform_admins …`). They can see every client's counts and billing.

## 4. Backups and recovery

- [ ] Upgrade to a plan with **daily backups** (Pro), and consider **Point-in-Time Recovery** since this is clinical stock data.
- [ ] **Test a restore once** into a scratch project. A backup you've never restored is a hope, not a backup.

## 5. Vercel / site

- [ ] Production env vars set: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] **Turn the Content-Security-Policy on.** It currently ships as `Content-Security-Policy-Report-Only` in `vercel.json`. On staging, open the browser console and visit: sign in, dashboard, Items, Stock In, Stock Out, Reports (download an Excel file), Users, Platform, a password reset. If you see **no** "Content Security Policy" messages, change the header name to `Content-Security-Policy` and redeploy. If you see some, send them to me.
- [ ] Custom domain with HTTPS. Check it at <https://securityheaders.com> (aim for A or better).

## 6. Click-through test on staging

Do each once, in a private/incognito window:

- [ ] Platform admin: create a client. Record a payment; the renewal date moves. Suspend the client; their users are locked out. Reactivate.
- [ ] New client admin: first sign-in forces "Choose your own password".
- [ ] Forgot password: request a link, receive the email, set a new password, sign in.
- [ ] As Super Admin: create Head Staff, Admin and Staff users.
- [ ] As **Head Staff**: you can create Admin/Staff, and the role dropdown does **not** offer Super Admin or Head Staff; Super Admin rows are read-only.
- [ ] As Staff: Stock In, then Stock Out, in expiry order. Try to issue more than exists (refused).
- [ ] Audit page shows each of the above with the right person and time.
- [ ] Sign out, sign in as a different user in the **same tab**: none of the first user's data flashes up.
- [ ] Two clients: confirm Client A can never see Client B's items, users or audit entries.
- [ ] Low-stock email arrives once when an item drops below its threshold, and **not** when you create a new item.

## 7. Monitoring (so you hear about problems before clients do)

- [ ] Free uptime monitor (UptimeRobot / Better Stack) on your sign-in page URL, alerting your phone.
- [ ] Supabase → Reports and Logs: check weekly; set an alert for database CPU/disk if your plan offers it.
- [ ] Run Supabase **Advisors → Security** once and fix anything red.
- [ ] Optional but recommended: an error tracker (Sentry's free tier) so crashes in users' browsers reach you.
- [ ] GitHub: turn on **Dependabot alerts** (Settings → Code security).

## 8. Pilot first

Launch to **one or two friendly clients** for 2–4 weeks before the public. Ask them to use it for real work, keep a list of anything confusing, and review the Platform page weekly.

## Known limits (honest list)

- The new screens and SQL were tested by automated checks and review, **not yet run in a browser or database**; steps 2 and 6 are how you close that gap.
- There is no support/help system, terms of service, privacy notice or data-processing agreement in the app. For a healthcare-adjacent product used by the public you will want these, and legal advice on data-protection rules in your market.
- Platform "admin" is all-or-nothing; there is no read-only platform role.
