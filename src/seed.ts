import { addEmployee, createRun, type Result } from './payroll';
import type { Db } from './types';

export const emptyDb = (): Db => ({ employees: [], runs: [], seq: 0 });

/** Fictional staff so the app can be explored straight away. */
export function sampleDb(preparedBy: string, now = new Date()): Db {
  let db = emptyDb();
  const step = (r: Result) => {
    if (r.ok) db = r.db;
  };
  const staff: [string, string, number, number, number, number][] = [
    ['Naledi Dlamini', 'Management', 62_000, 3_000, 7.5, 0],
    ['Sipho Khumalo', 'Operations', 34_500, 1_500, 7.5, 0],
    ['Lerato Mokoena', 'Sales', 24_000, 0, 5, 1_200],
    ['Pieter van Wyk', 'Finance', 41_000, 2_000, 10, 0],
    ['Ayesha Patel', 'Support', 15_500, 0, 0, 0],
  ];
  for (const [name, department, base, allowance, pensionPct, otherDeduction] of staff) step(addEmployee(db, { name, department, base, allowance, pensionPct, otherDeduction }));
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  step(createRun(db, `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}`, preparedBy, now));
  return db;
}
