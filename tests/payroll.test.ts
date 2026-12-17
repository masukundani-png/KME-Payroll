import { describe, expect, it } from 'vitest';
import { adjustLine, addEmployee, approveRun, createRun, discardRun, markPaid, refreshRun, runTotals, setActive, type Result } from '../src/payroll';
import { annualTax, computePay } from '../src/tax';
import { emptyDb } from '../src/seed';
import type { Actor, Db } from '../src/types';

const ok = (r: Result): Db => {
  if (!r.ok) throw new Error(r.error);
  return r.db;
};
const owner: Actor = { name: 'Naledi Owner', role: 'Owner' };
const manager: Actor = { name: 'Sipho Manager', role: 'Manager' };
const emp = { name: 'Thabo', department: 'Ops', base: 30_000, allowance: 0, pensionPct: 0, otherDeduction: 0 };
const withEmp = () => ok(addEmployee(emptyDb(), emp));
const withRun = () => ok(createRun(withEmp(), '2026-01', 'Sipho Manager'));

describe('tax', () => {
  it('matches a hand calculation for R30,000 a month', () => {
    // 360,000 a year: 42,678 + 26% of 122,900 = 74,632, less 17,235 rebate = 57,397
    expect(annualTax(360_000)).toBeCloseTo(57_397, 2);
    const p = computePay({ base: 30_000, allowance: 0, bonus: 0, pensionPct: 0, otherDeduction: 0, extraDeduction: 0 });
    expect(p.paye).toBeCloseTo(4_783.08, 2);
    expect(p.uifEmployee).toBe(177.12);
    expect(p.net).toBeCloseTo(30_000 - 4_783.08 - 177.12, 2);
    expect(p.sdl).toBe(300);
    expect(p.employerCost).toBeCloseTo(30_000 + 177.12 + 300, 2);
  });
  it('pays no tax below the threshold', () => {
    expect(computePay({ base: 7_000, allowance: 0, bonus: 0, pensionPct: 0, otherDeduction: 0, extraDeduction: 0 }).paye).toBe(0);
  });
  it('caps UIF at the ceiling', () => {
    expect(computePay({ base: 80_000, allowance: 0, bonus: 0, pensionPct: 0, otherDeduction: 0, extraDeduction: 0 }).uifEmployee).toBe(177.12);
  });
  it('retirement contributions lower tax', () => {
    const a = computePay({ base: 30_000, allowance: 0, bonus: 0, pensionPct: 0, otherDeduction: 0, extraDeduction: 0 });
    const b = computePay({ base: 30_000, allowance: 0, bonus: 0, pensionPct: 10, otherDeduction: 0, extraDeduction: 0 });
    expect(b.pension).toBe(3_000);
    expect(b.paye).toBeLessThan(a.paye);
  });
  it('is continuous across a bracket edge', () => {
    expect(annualTax(237_101) - annualTax(237_100)).toBeLessThan(1);
  });
});

describe('employees', () => {
  it('validates', () => {
    const db = emptyDb();
    expect(addEmployee(db, { ...emp, name: ' ' })).toMatchObject({ ok: false });
    expect(addEmployee(db, { ...emp, base: 0 })).toMatchObject({ ok: false });
    expect(addEmployee(db, { ...emp, pensionPct: 30 })).toMatchObject({ ok: false });
    expect(addEmployee(db, { ...emp, allowance: -1 })).toMatchObject({ ok: false });
  });
});

describe('pay runs', () => {
  it('needs a valid month, active staff, and one run per month', () => {
    expect(createRun(withEmp(), '2026-13', 'A')).toMatchObject({ ok: false });
    expect(createRun(emptyDb(), '2026-01', 'A')).toMatchObject({ ok: false });
    expect(createRun(withRun(), '2026-01', 'A')).toMatchObject({ ok: false });
  });
  it('only pays active employees', () => {
    let db = ok(addEmployee(withEmp(), { ...emp, name: 'Left' }));
    db = ok(setActive(db, 'EMP-2', false));
    expect(ok(createRun(db, '2026-01', 'A')).runs[0].lines).toHaveLength(1);
  });
  it('adjusts one-off amounts and rejects overdeduction', () => {
    const db = ok(adjustLine(withRun(), 'RUN-2', 'EMP-1', 5_000, 100));
    expect(db.runs[0].lines[0]).toMatchObject({ bonus: 5_000, extraDeduction: 100 });
    expect(db.runs[0].lines[0].gross).toBe(35_000);
    expect(adjustLine(withRun(), 'RUN-2', 'EMP-1', 0, 50_000)).toMatchObject({ ok: false });
    expect(adjustLine(withRun(), 'RUN-2', 'EMP-1', -1, 0)).toMatchObject({ ok: false });
  });
  it('refresh picks up changes and keeps one-offs', () => {
    let db = ok(adjustLine(withRun(), 'RUN-2', 'EMP-1', 1_000, 0));
    db = { ...db, employees: db.employees.map((e) => ({ ...e, base: 40_000 })) };
    db = ok(refreshRun(db, 'RUN-2'));
    expect(db.runs[0].lines[0]).toMatchObject({ base: 40_000, bonus: 1_000 });
  });
  it('approval: owner only, not the preparer', () => {
    const db = withRun();
    expect(approveRun(db, 'RUN-2', manager)).toMatchObject({ ok: false });
    expect(approveRun(db, 'RUN-2', { name: 'Sipho Manager', role: 'Owner' })).toMatchObject({ ok: false });
    expect(ok(approveRun(db, 'RUN-2', owner)).runs[0]).toMatchObject({ status: 'Approved', approvedBy: 'Naledi Owner' });
  });
  it('approved and paid runs are locked', () => {
    let db = ok(approveRun(withRun(), 'RUN-2', owner));
    expect(adjustLine(db, 'RUN-2', 'EMP-1', 1, 0)).toMatchObject({ ok: false });
    expect(discardRun(db, 'RUN-2')).toMatchObject({ ok: false });
    expect(refreshRun(db, 'RUN-2')).toMatchObject({ ok: false });
    expect(approveRun(db, 'RUN-2', owner)).toMatchObject({ ok: false });
    db = ok(markPaid(db, 'RUN-2'));
    expect(db.runs[0].status).toBe('Paid');
    expect(markPaid(db, 'RUN-2')).toMatchObject({ ok: false });
  });
  it('cannot pay before approval; drafts can be discarded', () => {
    expect(markPaid(withRun(), 'RUN-2')).toMatchObject({ ok: false });
    expect(ok(discardRun(withRun(), 'RUN-2')).runs).toHaveLength(0);
  });
  it('totals add up', () => {
    const t = runTotals(withRun().runs[0]);
    expect(t.headcount).toBe(1);
    expect(t.gross).toBe(30_000);
    expect(t.net).toBeCloseTo(t.gross - t.paye - 177.12, 2);
  });
});
