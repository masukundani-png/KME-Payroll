# KME Payroll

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
