import type { Db, Employee, PayRun, Payslip } from './types';

/** Reads and writes Supabase. The pure rules in payroll.ts decide what is allowed; the database enforces them again and recalculates every payslip. */
export interface Profile {
  id: string;
  name: string;
}
export interface Query<T = unknown> extends PromiseLike<{ data: T | null; error: { message: string } | null }> {
  select(cols?: string): Query<T>;
  order(col: string, o?: { ascending: boolean }): Query<T>;
  eq(col: string, v: string): Query<T>;
  insert(rows: object | object[]): Query<T>;
  update(row: object): Query<T>;
  delete(): Query<T>;
}
export interface Client {
  from(table: string): Query;
}

interface EmpRow { id: string; name: string; department: string; base: number | string; allowance: number | string; pension_pct: number | string; other_deduction: number | string; active: boolean }
interface RunRow { id: string; period: string; status: PayRun['status']; prepared_by: string | null; prepared_at: string; approved_by: string | null; approved_at: string | null; paid_on: string | null }
interface LineRow {
  run_id: string; employee_id: string; name: string; department: string; base: number | string; allowance: number | string; bonus: number | string; gross: number | string; pension: number | string; paye: number | string;
  uif_employee: number | string; other_deduction: number | string; extra_deduction: number | string; net: number | string; uif_employer: number | string; sdl: number | string; employer_cost: number | string;
}
const n = (v: number | string) => Number(v);

export function fromRows(emps: EmpRow[], runs: RunRow[], lines: LineRow[], profiles: Profile[]): Db {
  const who = (id: string | null) => profiles.find((p) => p.id === id)?.name ?? 'Unknown user';
  return {
    seq: 0,
    employees: emps.map((e): Employee => ({ id: e.id, name: e.name, department: e.department, base: n(e.base), allowance: n(e.allowance), pensionPct: n(e.pension_pct), otherDeduction: n(e.other_deduction), active: e.active })),
    runs: runs.map((r): PayRun => ({
      id: r.id, period: r.period, status: r.status, preparedBy: who(r.prepared_by), preparedAt: r.prepared_at,
      approvedBy: r.approved_by ? who(r.approved_by) : undefined, approvedAt: r.approved_at ?? undefined, paidOn: r.paid_on ?? undefined,
      lines: lines.filter((l) => l.run_id === r.id).map((l): Payslip => ({
        employeeId: l.employee_id, name: l.name, department: l.department, base: n(l.base), allowance: n(l.allowance), bonus: n(l.bonus), gross: n(l.gross), pension: n(l.pension), paye: n(l.paye),
        uifEmployee: n(l.uif_employee), otherDeduction: n(l.other_deduction), extraDeduction: n(l.extra_deduction), net: n(l.net), uifEmployer: n(l.uif_employer), sdl: n(l.sdl), employerCost: n(l.employer_cost),
      })).sort((a, b) => a.name.localeCompare(b.name)),
    })),
  };
}

const fail = (e: { message: string } | null) => {
  if (e) throw new Error(e.message);
};

export async function fetchAll(c: Client): Promise<{ db: Db; staff: Profile[] }> {
  const get = async <T,>(q: Query): Promise<T> => {
    const { data, error } = await q;
    fail(error);
    return (data ?? []) as T;
  };
  const [e, r, l, p] = await Promise.all([
    get<EmpRow[]>(c.from('pay_employees').select('*').order('created_at', { ascending: true })),
    get<RunRow[]>(c.from('pay_runs').select('*').order('period', { ascending: false })),
    get<LineRow[]>(c.from('pay_lines').select('*')),
    get<Profile[]>(c.from('profiles').select('id,name')),
  ]);
  return { db: fromRows(e, r, l, p), staff: p };
}

/** Works out what changed between two copies of the data and sends only that. Payslip figures are never sent: the database works them out. */
export async function persist(c: Client, prev: Db, next: Db): Promise<void> {
  const send = async (q: Query) => {
    const { error } = await q;
    fail(error);
  };
  const oldEmp = new Map(prev.employees.map((e) => [e.id, e]));
  for (const e of next.employees) {
    const row = { name: e.name, department: e.department, base: e.base, allowance: e.allowance, pension_pct: e.pensionPct, other_deduction: e.otherDeduction, active: e.active };
    const o = oldEmp.get(e.id);
    if (!o) await send(c.from('pay_employees').insert({ id: e.id, ...row }));
    else if (JSON.stringify(o) !== JSON.stringify(e)) await send(c.from('pay_employees').update(row).eq('id', e.id));
  }

  const keptRuns = new Set(next.runs.map((r) => r.id));
  for (const r of prev.runs) if (!keptRuns.has(r.id)) await send(c.from('pay_runs').delete().eq('id', r.id));

  const oldRuns = new Map(prev.runs.map((r) => [r.id, r]));
  for (const r of [...next.runs].reverse()) {
    const o = oldRuns.get(r.id);
    if (!o) await send(c.from('pay_runs').insert({ id: r.id, period: r.period }));
    const oldLines = new Map((o?.lines ?? []).map((l) => [l.employeeId, l]));
    const now = new Set(r.lines.map((l) => l.employeeId));
    for (const l of o?.lines ?? []) if (!now.has(l.employeeId)) await send(c.from('pay_lines').delete().eq('run_id', r.id).eq('employee_id', l.employeeId));
    for (const l of r.lines) {
      const ol = oldLines.get(l.employeeId);
      if (!ol) await send(c.from('pay_lines').insert({ run_id: r.id, employee_id: l.employeeId, bonus: l.bonus, extra_deduction: l.extraDeduction }));
      else if (JSON.stringify(ol) !== JSON.stringify(l)) await send(c.from('pay_lines').update({ bonus: l.bonus, extra_deduction: l.extraDeduction }).eq('run_id', r.id).eq('employee_id', l.employeeId));
    }
    if (o && o.status !== r.status) await send(c.from('pay_runs').update({ status: r.status }).eq('id', r.id));
  }
}
