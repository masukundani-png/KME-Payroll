import { useSyncExternalStore } from 'react';
import { getUser, publish, type PayrollShare } from './lib/kmeSuite';
import { runTotals, type Result } from './payroll';
import { emptyDb, sampleDb } from './seed';
import type { Actor, Db } from './types';

const KEY = 'kme-payroll:v1';
const listeners = new Set<() => void>();
let cache: Db | null = null;

function load(): Db {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = raw ? { ...emptyDb(), ...(JSON.parse(raw) as Db) } : emptyDb();
  } catch {
    cache = emptyDb();
  }
  return cache;
}

function commit(db: Db): void {
  cache = db;
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
  listeners.forEach((l) => l());
  shareWithSuite(db);
}

/** Publishes run totals so KME BI can show payroll cost. Individual salaries and payslips are never shared. */
export function shareWithSuite(db: Db = load()): void {
  const share: PayrollShare = {
    runs: db.runs.map((r) => {
      const t = runTotals(r);
      return { id: r.id, period: r.period, status: r.status, headcount: t.headcount, gross: t.gross, net: t.net, paye: t.paye, employerCost: t.employerCost, paidOn: r.paidOn };
    }),
  };
  publish('payroll', share, 'KME Payroll');
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cache = null;
      l();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
};

export const useDb = (): Db => useSyncExternalStore(subscribe, load);

/** Role comes from the signed-in KME account. */
export function actor(): Actor {
  const u = getUser();
  return { name: u?.name ?? 'Unknown user', role: u?.role === 'Owner' ? 'Owner' : 'Manager' };
}

/** Runs a pure rule against the current data and saves the result. Returns an error message or null. */
export function run(fn: (db: Db, by: Actor) => Result): string | null {
  const r = fn(load(), actor());
  if (!r.ok) return r.error;
  commit(r.db);
  return null;
}

/** The sample run is prepared by a made-up bookkeeper, so any signed-in Owner can approve it. */
export const loadSample = () => commit(sampleDb('Pieter van Wyk'));
export const clearAll = () => commit(emptyDb());
