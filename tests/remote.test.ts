import { describe, expect, it } from 'vitest';
import { addEmployee, adjustLine, approveRun, createRun, markPaid, type Result } from '../src/payroll';
import { fromRows, persist, type Client, type Query } from '../src/remote';
import { emptyDb } from '../src/seed';
import type { Actor, Db } from '../src/types';

type Call = { table: string; op: string; arg?: Record<string, unknown>; eq: string[] };
function fake(calls: Call[], failure?: string): Client {
  return {
    from(table: string) {
      let call: Call = { table, op: 'select', eq: [] };
      const q = {} as Record<string, unknown>;
      const self = q as unknown as Query;
      q.insert = (arg: Record<string, unknown>) => ((call = { table, op: 'insert', arg, eq: [] }), self);
      q.update = (arg: Record<string, unknown>) => ((call = { table, op: 'update', arg, eq: [] }), self);
      q.delete = () => ((call = { table, op: 'delete', eq: [] }), self);
      q.eq = (_c: string, v: string) => (call.eq.push(v), self);
      q.then = (res: (v: unknown) => unknown) => {
        calls.push(call);
        return Promise.resolve(res({ data: null, error: failure ? { message: failure } : null }));
      };
      return self;
    },
  };
}
const ok = (r: Result): Db => {
  if (!r.ok) throw new Error(r.error);
  return r.db;
};
const owner: Actor = { name: 'Naledi Owner', role: 'Owner' };
const emp = { name: 'Thandi', department: 'Ops', base: 30000, allowance: 0, pensionPct: 0, otherDeduction: 0 };
const names = (calls: Call[]) => calls.map((c) => `${c.table}:${c.op}`);

describe('payroll remote persist', () => {
  it('sends an employee, then a run with only the inputs for each payslip', async () => {
    const a = emptyDb();
    const b = ok(addEmployee(a, emp));
    let calls: Call[] = [];
    await persist(fake(calls), a, b);
    expect(names(calls)).toEqual(['pay_employees:insert']);
    const c = ok(createRun(b, '2026-03', 'Buyer'));
    calls = [];
    await persist(fake(calls), b, c);
    expect(names(calls)).toEqual(['pay_runs:insert', 'pay_lines:insert']);
    expect(Object.keys(calls[1].arg!).sort()).toEqual(['bonus', 'employee_id', 'extra_deduction', 'run_id']); // no tax or net figures
  });

  it('sends a bonus change, approval and payment', async () => {
    const b = ok(addEmployee(emptyDb(), emp));
    const c = ok(createRun(b, '2026-03', 'Preparer'));
    const run = c.runs[0].id;
    const d = ok(adjustLine(c, run, b.employees[0].id, 2000, 0));
    let calls: Call[] = [];
    await persist(fake(calls), c, d);
    expect(calls[0]).toMatchObject({ table: 'pay_lines', op: 'update', arg: { bonus: 2000, extra_deduction: 0 } });
    const e = ok(approveRun(d, run, owner));
    calls = [];
    await persist(fake(calls), d, e);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ table: 'pay_runs', op: 'update', arg: { status: 'Approved' } });
    const f = ok(markPaid(e, run));
    calls = [];
    await persist(fake(calls), e, f);
    expect(calls[0].arg).toEqual({ status: 'Paid' });
    await expect(persist(fake([], 'Only the Owner can approve a pay run.'), d, e)).rejects.toThrow('Only the Owner');
  });
});

describe('fromRows', () => {
  it('maps rows to the app model', () => {
    const db = fromRows(
      [{ id: 'e', name: 'Thandi', department: 'Ops', base: '30000.00', allowance: '0', pension_pct: '0', other_deduction: '0', active: true }],
      [{ id: 'r', period: '2026-03', status: 'Approved', prepared_by: 'u', prepared_at: 'a', approved_by: 'v', approved_at: 'b', paid_on: null }],
      [{ run_id: 'r', employee_id: 'e', name: 'Thandi', department: 'Ops', base: '30000.00', allowance: '0', bonus: '0', gross: '30000.00', pension: '0', paye: '4783.08', uif_employee: '177.12', other_deduction: '0', extra_deduction: '0', net: '25039.80', uif_employer: '177.12', sdl: '300.00', employer_cost: '30477.12' }],
      [{ id: 'u', name: 'Pieter' }, { id: 'v', name: 'Naledi' }],
    );
    expect(db.runs[0]).toMatchObject({ preparedBy: 'Pieter', approvedBy: 'Naledi' });
    expect(db.runs[0].lines[0]).toMatchObject({ paye: 4783.08, net: 25039.8 });
  });
});
