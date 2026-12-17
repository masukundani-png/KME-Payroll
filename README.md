# KME Payroll

**Live demo:** https://masukundani-png.github.io/KME-Payroll/ (sample data in your browser)  
**Portfolio:** https://masukundani-png.github.io/

Employees, monthly pay runs, tax and payslip figures with an approval step. Part of the KME business suite: it shares sign-in with the other KME apps and shares run totals with them.

## What it does

- **Employees**: basic salary, allowances, retirement contribution (up to 27.5%, taken before tax) and a fixed after-tax deduction.
- **Pay runs**: one draft per month, built from the active employees. Each person can get a one-off bonus or deduction for that month. A deduction that is more than the pay left after tax is refused.
- **Approval**: only the Owner approves a run, and never the person who prepared it. An approved run is locked, then marked paid. Only drafts can be changed, refreshed or discarded.
- **Calculation**: PAYE from the 2025/26 South African brackets less the primary rebate, UIF at 1% each side up to the monthly ceiling, and the 1% skills development levy. Tax is worked out as if the month's taxable pay repeats for twelve months.

This is a planning tool. It leaves out medical credits, age rebates, fringe benefits, travel allowances and year-end reconciliation. Check the rates in `src/tax.ts` against SARS before relying on any figure.

## How it connects

KME apps are served from the same origin, so they share browser storage and one sign-in. This app publishes `payroll` through `src/lib/kmeSuite.ts`, an identical copy in every KME repo. Only run totals are shared (month, status, headcount, gross, net, PAYE, employer cost), never names or individual pay. KME BI shows approved and paid runs as payroll outflows. Draft runs are not counted.

This is demo infrastructure: data stays in the browser. For real salary data you would need server-side storage with access control, which this does not have. Demo accounts: `owner@kme.app` or `manager@kme.app`, password `demo1234`.

## Develop

```bash
npm install --legacy-peer-deps
npm run dev      # http://localhost:3000
npm test         # tax and pay-run rules
npm run lint     # type check
npm run build
```

Rules are pure functions in `src/tax.ts` and `src/payroll.ts`, covered by `tests/payroll.test.ts`.

## Deploy

`.github/workflows/pages.yml` builds with `VITE_BASE=/KME-Payroll/` and publishes to GitHub Pages. In the repo settings choose Pages, then source GitHub Actions. Pages on a private repository needs a plan that supports it.

## Live mode with Supabase (real accounts and server storage)

With no keys this app runs as a demo: data and sign-in live in the browser. With a Supabase project it uses real accounts and keeps data on the server, so everyone sees the same records.

**Not yet tested against a real Supabase project.** The SQL (tables, row-level security, triggers) is tested locally against Postgres in `supabase/tests/policies.check.mjs` (run it with `node --experimental-strip-types supabase/tests/policies.check.mjs`); the browser code is unit-tested with a fake client. Try it with test data first.

1. Create a project at supabase.com. In Authentication, turn on email sign-in and set the Site URL to `https://masukundani-png.github.io`.
2. In the SQL editor run, in order: `supabase/migrations/0001_profiles.sql`, then `supabase/migrations/0002_payroll.sql`. Both are safe to run again. Use the same Supabase project as the other KME apps so one account works everywhere.
3. In Authentication, add the users. Everyone starts as **Manager**. Make the first Owner in the SQL editor:
   `update public.profiles set role = 'Owner' where email = 'you@example.com';`
   After that only an Owner can change roles.
4. In this repository open Settings, Secrets and variables, Actions, Variables, and add `VITE_SUPABASE_URL` (Project URL) and `VITE_SUPABASE_ANON_KEY` (the anon / publishable key). Re-run the Pages workflow.
5. The anon key is meant to be public: what each person can do is decided by row-level security in the database. Never put the service_role key in this app or in GitHub variables.

What the database enforces whatever the browser sends: every payslip is recalculated on the server from the employee's record (PAYE, UIF, SDL and net pay; a test checks the SQL gives the same answers as `src/tax.ts`), so a browser cannot send its own figures; only a draft run can change; only the Owner can approve, and never the person who prepared the run; a run cannot be approved empty or with negative net pay; the paid date is set by the server; paid and approved runs cannot be edited or deleted.

**Who can see salaries:** any signed-in staff member (Owner or Manager) can read employees and pay runs, as in the demo. If Managers should not see pay, change the `staff read` policies in `0002_payroll.sql` to `public.is_owner()`; the app would then need a view that handles that.

If the tax rates change, update both `src/tax.ts` and `pay_annual_tax` / `pay_line_guard` in `0002_payroll.sql`; the local test will fail if they drift apart. The rates are simplified 2025/26 figures from memory: check them against SARS.
