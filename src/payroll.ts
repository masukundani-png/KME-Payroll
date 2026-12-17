import { makeId } from './ids';
import { computePay, MAX_PENSION_PCT, round2 } from './tax';
import type { Actor, Db, Employee, PayRun, Payslip } from './types';

/** Pure payroll rules. Every function returns a new Db or an error message; nothing here touches storage. */
export type Result = { ok: true; db: Db } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });
const money = (n: number) => Number.isFinite(n) && n >= 0;

// ---- Employees ----
export type EmployeeInput = Omit<Employee, 'id' | 'active'>;
export function validateEmployee(i: EmployeeInput): string | null {
  if (!i.name.trim()) return 'Employee name is required.';
  if (!i.department.trim()) return 'Department is required.';
  if (!(Number.isFinite(i.base) && i.base > 0)) return 'Basic salary must be above zero.';
  if (!money(i.allowance)) return 'Allowance cannot be negative.';
  if (!money(i.otherDeduction)) return 'Deduction cannot be negative.';
  if (!(Number.isFinite(i.pensionPct) && i.pensionPct >= 0 && i.pensionPct <= MAX_PENSION_PCT)) return `Retirement contribution must be between 0 and ${MAX_PENSION_PCT}%.`;
  return null;
}
export function addEmployee(db: Db, i: EmployeeInput): Result {
  const err = validateEmployee(i);
  if (err) return fail(err);
  const seq = db.seq + 1;
  return { ok: true, db: { ...db, seq, employees: [...db.employees, { ...i, name: i.name.trim(), department: i.department.trim(), id: makeId('EMP', seq), active: true }] } };
}
export function updateEmployee(db: Db, id: string, i: EmployeeInput): Result {
  if (!db.employees.some((e) => e.id === id)) return fail('Employee not found.');
  const err = validateEmployee(i);
  if (err) return fail(err);
  return { ok: true, db: { ...db, employees: db.employees.map((e) => (e.id === id ? { ...e, ...i, name: i.name.trim(), department: i.department.trim() } : e)) } };
}
export function setActive(db: Db, id: string, active: boolean): Result {
  if (!db.employees.some((e) => e.id === id)) return fail('Employee not found.');
  return { ok: true, db: { ...db, employees: db.employees.map((e) => (e.id === id ? { ...e, active } : e)) } };
}

// ---- Pay runs ----
export function payslip(e: Employee, bonus = 0, extraDeduction = 0): Payslip {
  const p = computePay({ base: e.base, allowance: e.allowance, bonus, pensionPct: e.pensionPct, otherDeduction: e.otherDeduction, extraDeduction });
  return {
    employeeId: e.id, name: e.name, department: e.department, base: e.base, allowance: e.allowance, bonus, gross: p.gross, pension: p.pension, paye: p.paye,
    uifEmployee: p.uifEmployee, otherDeduction: e.otherDeduction, extraDeduction, net: p.net, uifEmployer: p.uifEmployer, sdl: p.sdl, employerCost: p.employerCost,
  };
}

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const findRun = (db: Db, id: string) => db.runs.find((r) => r.id === id);
const setRun = (db: Db, id: string, fn: (r: PayRun) => PayRun): Db => ({ ...db, runs: db.runs.map((r) => (r.id === id ? fn(r) : r)) });

export function createRun(db: Db, period: string, by: string, now = new Date()): Result {
  if (!PERIOD.test(period)) return fail('Choose a month.');
  if (db.runs.some((r) => r.period === period)) return fail(`There is already a pay run for ${period}.`);
  const staff = db.employees.filter((e) => e.active);
  if (!staff.length) return fail('Add at least one active employee first.');
  const seq = db.seq + 1;
  const run: PayRun = { id: makeId('RUN', seq), period, status: 'Draft', preparedBy: by, preparedAt: now.toISOString(), lines: staff.map((e) => payslip(e)) };
  return { ok: true, db: { ...db, seq, runs: [run, ...db.runs] } };
}

/** Sets this month's one-off bonus and deduction for one person. Only a draft can change. */
export function adjustLine(db: Db, runId: string, employeeId: string, bonus: number, extraDeduction: number): Result {
  const run = findRun(db, runId);
  if (!run) return fail('Pay run not found.');
  if (run.status !== 'Draft') return fail('Only a draft pay run can be changed.');
  const emp = db.employees.find((e) => e.id === employeeId);
  if (!emp || !run.lines.some((l) => l.employeeId === employeeId)) return fail('That employee is not on this run.');
  if (!money(bonus) || !money(extraDeduction)) return fail('Amounts cannot be negative.');
  const line = payslip(emp, bonus, extraDeduction);
  if (line.net < 0) return fail('Deductions are more than the pay left after tax.');
  return { ok: true, db: setRun(db, runId, (r) => ({ ...r, lines: r.lines.map((l) => (l.employeeId === employeeId ? line : l)) })) };
}

/** Recalculates a draft from the current employee records, keeping each person's one-off amounts. Adds new staff, drops inactive ones. */
export function refreshRun(db: Db, runId: string): Result {
  const run = findRun(db, runId);
  if (!run) return fail('Pay run not found.');
  if (run.status !== 'Draft') return fail('Only a draft pay run can be refreshed.');
  const lines = db.employees.filter((e) => e.active).map((e) => {
    const old = run.lines.find((l) => l.employeeId === e.id);
    return payslip(e, old?.bonus ?? 0, old?.extraDeduction ?? 0);
  });
  if (!lines.length) return fail('No active employees left to pay.');
  return { ok: true, db: setRun(db, runId, (r) => ({ ...r, lines })) };
}

export function discardRun(db: Db, runId: string): Result {
  const run = findRun(db, runId);
  if (!run) return fail('Pay run not found.');
  if (run.status !== 'Draft') return fail('Only a draft pay run can be discarded.');
  return { ok: true, db: { ...db, runs: db.runs.filter((r) => r.id !== runId) } };
}

/** Money is going out, so only the Owner approves, and never the person who prepared the run. */
export function approveRun(db: Db, runId: string, by: Actor, now = new Date()): Result {
  const run = findRun(db, runId);
  if (!run) return fail('Pay run not found.');
  if (run.status !== 'Draft') return fail('This pay run has already been approved.');
  if (by.role !== 'Owner') return fail('Only the Owner can approve a pay run.');
  if (run.preparedBy === by.name) return fail('You prepared this run, so someone else must approve it.');
  if (run.lines.some((l) => l.net < 0)) return fail('A payslip has a negative net pay. Fix it first.');
  return { ok: true, db: setRun(db, runId, (r) => ({ ...r, status: 'Approved', approvedBy: by.name, approvedAt: now.toISOString() })) };
}

export function markPaid(db: Db, runId: string, now = new Date()): Result {
  const run = findRun(db, runId);
  if (!run) return fail('Pay run not found.');
  if (run.status !== 'Approved') return fail('Approve the pay run before paying it.');
  return { ok: true, db: setRun(db, runId, (r) => ({ ...r, status: 'Paid', paidOn: now.toISOString().slice(0, 10) })) };
}

// ---- Measures ----
export function runTotals(run: PayRun) {
  const sum = (f: (l: Payslip) => number) => round2(run.lines.reduce((s, l) => s + f(l), 0));
  return {
    headcount: run.lines.length,
    gross: sum((l) => l.gross),
    net: sum((l) => l.net),
    paye: sum((l) => l.paye),
    uif: sum((l) => l.uifEmployee + l.uifEmployer),
    sdl: sum((l) => l.sdl),
    employerCost: sum((l) => l.employerCost),
  };
}

export function overview(db: Db) {
  const active = db.employees.filter((e) => e.active);
  const latest = [...db.runs].sort((a, b) => b.period.localeCompare(a.period))[0];
  return {
    headcount: active.length,
    monthlyGross: round2(active.reduce((s, e) => s + e.base + e.allowance, 0)),
    latest,
    awaitingApproval: db.runs.filter((r) => r.status === 'Draft').length,
    awaitingPayment: db.runs.filter((r) => r.status === 'Approved').length,
  };
}
