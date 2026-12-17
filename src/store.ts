import { useSyncExternalStore } from 'react';
import { publish, type PayrollShare } from './lib/kmeSuite';
import { setLiveIds } from './ids';
import { liveMode, supabase } from './lib/supabase';
import { fetchAll, persist, type Client } from './remote';
import { getUser } from './session';
import { runTotals, type Result } from './payroll';
import { emptyDb, sampleDb } from './seed';
import type { Actor, Db } from './types';

setLiveIds(liveMode);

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
  if (liveMode) {
    listeners.forEach((l) => l());
    shareWithSuite(db);
    return;
  }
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

// ---- Live mode (Supabase) ----
let syncError: string | null = null;
let queue: Promise<void> = Promise.resolve();
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
const client = supabase as unknown as Client | null;

async function refresh(): Promise<void> {
  if (!client) return;
  try {
    cache = (await fetchAll(client)).db;
    listeners.forEach((l) => l());
    shareWithSuite(cache);
  } catch (e) {
    syncError = e instanceof Error ? e.message : 'Could not load data';
    listeners.forEach((l) => l());
  }
}

/** Start loading from the server once someone is signed in, and keep the data fresh while the app is open. */
export function startLive(): () => void {
  if (!supabase || !client) return () => {};
  void refresh();
  const soon = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void refresh(), 400);
  };
  const channel = supabase.channel('payroll-changes');
  for (const table of ['pay_employees', 'pay_runs', 'pay_lines']) channel.on('postgres_changes', { event: '*', schema: 'public', table }, soon);
  channel.subscribe();
  return () => void supabase?.removeChannel(channel);
}

function saveRemote(prev: Db, next: Db): void {
  if (!client) return;
  syncError = null;
  queue = queue.then(async () => {
    try {
      await persist(client, prev, next);
    } catch (e) {
      syncError = e instanceof Error ? e.message : 'Could not save';
    }
    await refresh(); // success: pick up server-set fields; failure: roll back to what the server holds
  });
}

export const useSyncError = (): string | null => useSyncExternalStore(subscribe, () => syncError);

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
  const prev = load();
  commit(r.db);
  if (liveMode) saveRemote(prev, r.db);
  return null;
}

/** The sample run is prepared by a made-up bookkeeper, so any signed-in Owner can approve it. */
export const loadSample = () => {
  if (!liveMode) commit(sampleDb('Pieter van Wyk'));
};
export const clearAll = () => {
  if (!liveMode) commit(emptyDb());
};
