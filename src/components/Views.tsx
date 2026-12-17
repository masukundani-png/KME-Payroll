import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { addEmployee, adjustLine, approveRun, createRun, discardRun, markPaid, overview, refreshRun, runTotals, setActive, updateEmployee } from '../payroll';
import { actor, clearAll, loadSample, run } from '../store';
import { liveMode } from '../lib/supabase';
import { MAX_PENSION_PCT } from '../tax';
import type { Db, Employee, PayRun, RunStatus, View } from '../types';
import { EmptyState, ErrorLine, Field, Modal, Pill, ghostBtn, inputCls, money, primaryBtn, type Tone } from './ui';

const tone: Record<RunStatus, Tone> = { Draft: 'warn', Approved: 'info', Paid: 'good' };
const th = 'px-3 py-2 text-left font-mono text-[11px] uppercase tracking-[0.14em] text-slate-400';
const td = 'px-3 py-3 text-sm text-slate-200 align-top';
const cents = (n: number) => `R${n.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthName = (p: string) => new Date(`${p}-01T00:00:00`).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });

function Stat({ label, value, sub, tone: t }: { label: string; value: string | number; sub?: string; tone?: 'warn' }) {
  return (
    <div className="surface-panel rounded-xl p-4">
      <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate-400">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${t === 'warn' ? 'text-amber-300' : 'text-white'}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

export function Overview({ db, onGo }: { db: Db; onGo: (v: View) => void }) {
  if (!db.employees.length)
    return (
      <EmptyState title="No payroll data yet" body="Add your first employee to begin, or load sample data to look around.">
        <button type="button" className={primaryBtn} onClick={() => onGo('employees')}>Add an employee</button>
        {!liveMode && <button type="button" className={ghostBtn} onClick={loadSample}>Load sample data</button>}
      </EmptyState>
    );
  const o = overview(db);
  const t = o.latest ? runTotals(o.latest) : null;
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Active staff" value={o.headcount} sub={`${cents(o.monthlyGross)} a month before tax`} />
        <Stat label="Latest run" value={o.latest ? monthName(o.latest.period) : 'None yet'} sub={o.latest?.status} />
        <Stat label="Net pay, latest run" value={t ? cents(t.net) : '–'} sub={t ? `Employer cost ${cents(t.employerCost)}` : undefined} />
        <Stat label="Waiting on you" value={o.awaitingApproval + o.awaitingPayment} sub={`${o.awaitingApproval} to approve, ${o.awaitingPayment} to pay`} tone={o.awaitingApproval + o.awaitingPayment ? 'warn' : undefined} />
      </div>
      {t && (
        <section className="surface-panel rounded-xl p-4">
          <h2 className="mb-2 text-sm font-semibold text-white">{monthName(o.latest!.period)}: where the money goes</h2>
          {[['Net pay to staff', t.net], ['Income tax (PAYE) to the tax authority', t.paye], ['UIF, employee and employer', t.uif], ['Skills development levy', t.sdl]].map(([l, v]) => (
            <div key={l as string} className="flex justify-between border-t border-slate-800 py-2 text-sm first:border-t-0"><span className="text-slate-300">{l}</span><span className="text-slate-200">{cents(v as number)}</span></div>
          ))}
          <p className="mt-2 text-xs text-slate-500">Retirement contributions and other deductions are paid on to their funds and are not shown here.</p>
        </section>
      )}
      <p className="text-xs text-slate-500">Planning tool using simplified 2025/26 South African rates: it leaves out medical credits, age rebates and fringe benefits. Only run totals are shared with KME BI, never individual pay. {!liveMode && <button type="button" onClick={clearAll} className="underline hover:text-slate-300 cursor-pointer">Clear all data</button>}</p>
    </div>
  );
}

function EmployeeModal({ employee, onClose }: { employee?: Employee; onClose: () => void }) {
  const [f, setF] = useState({ name: employee?.name ?? '', department: employee?.department ?? '', base: String(employee?.base ?? ''), allowance: String(employee?.allowance ?? 0), pensionPct: String(employee?.pensionPct ?? 0), otherDeduction: String(employee?.otherDeduction ?? 0) });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const i = { name: f.name, department: f.department, base: Number(f.base), allowance: Number(f.allowance), pensionPct: Number(f.pensionPct), otherDeduction: Number(f.otherDeduction) };
    const m = run((d) => (employee ? updateEmployee(d, employee.id, i) : addEmployee(d, i)));
    if (m) setErr(m);
    else onClose();
  };
  const num = (id: string, k: keyof typeof f, extra = {}) => <input id={id} type="number" min={0} step="0.01" className={inputCls} value={f[k]} onChange={(e) => set(k, e.target.value)} {...extra} />;
  return (
    <Modal title={employee ? 'Edit employee' : 'Add employee'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name">{(id) => <input id={id} className={inputCls} value={f.name} onChange={(e) => set('name', e.target.value)} />}</Field>
          <Field label="Department">{(id) => <input id={id} className={inputCls} value={f.department} onChange={(e) => set('department', e.target.value)} />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Basic salary (R a month)">{(id) => num(id, 'base')}</Field>
          <Field label="Allowances (R a month)">{(id) => num(id, 'allowance')}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Retirement contribution %" hint={`Up to ${MAX_PENSION_PCT}%. Taken before tax.`}>{(id) => num(id, 'pensionPct', { max: MAX_PENSION_PCT })}</Field>
          <Field label="Other deduction (R)" hint="After tax, such as a loan repayment.">{(id) => num(id, 'otherDeduction')}</Field>
        </div>
        <ErrorLine error={err} />
        <div className="flex justify-end gap-2 pt-2"><button type="button" className={ghostBtn} onClick={onClose}>Cancel</button><button type="submit" className={primaryBtn}>Save employee</button></div>
      </form>
    </Modal>
  );
}

export function EmployeesView({ db }: { db: Db }) {
  const [modal, setModal] = useState<{ employee?: Employee } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><button type="button" className={primaryBtn} onClick={() => setModal({})}><Plus className="h-3.5 w-3.5" />Add employee</button></div>
      <ErrorLine error={err} />
      {db.employees.length === 0 ? <EmptyState title="No employees" body="Add the people you pay, with their monthly salary and deductions." /> : (
        <div className="surface-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[720px]">
            <thead><tr className="border-b border-slate-800"><th className={th}>Employee</th><th className={th}>Basic</th><th className={th}>Allowances</th><th className={th}>Retirement</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {db.employees.map((e) => (
                <tr key={e.id} className="border-b border-slate-800/60 last:border-0">
                  <td className={td}><p className="font-medium text-white">{e.name}</p><p className="text-xs text-slate-500">{e.department}</p></td>
                  <td className={td}>{money(e.base)}</td><td className={td}>{money(e.allowance)}</td><td className={td}>{e.pensionPct}%</td>
                  <td className={td}><Pill tone={e.active ? 'good' : 'muted'}>{e.active ? 'Active' : 'Left'}</Pill></td>
                  <td className={`${td} text-right`}><span className="inline-flex gap-1.5">
                    <button type="button" className={ghostBtn} onClick={() => setModal({ employee: e })}>Edit</button>
                    <button type="button" className={ghostBtn} onClick={() => setErr(run((d) => setActive(d, e.id, !e.active)))}>{e.active ? 'Mark as left' : 'Reinstate'}</button>
                  </span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && <EmployeeModal employee={modal.employee} onClose={() => setModal(null)} />}
    </div>
  );
}

function Adjust({ run: r, employeeId, bonus, extra }: { run: PayRun; employeeId: string; bonus: number; extra: number }) {
  const [b, setB] = useState(String(bonus));
  const [x, setX] = useState(String(extra));
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span className="inline-flex gap-1">
        <input aria-label="One-off bonus" type="number" min={0} className={`${inputCls} !w-24 !py-1`} value={b} onChange={(e) => setB(e.target.value)} />
        <input aria-label="One-off deduction" type="number" min={0} className={`${inputCls} !w-24 !py-1`} value={x} onChange={(e) => setX(e.target.value)} />
        <button type="button" className={ghostBtn} onClick={() => setErr(run((d) => adjustLine(d, r.id, employeeId, Number(b), Number(x))))}>Apply</button>
      </span>
      {err && <span role="alert" className="text-xs text-rose-300">{err}</span>}
    </span>
  );
}

function RunDetail({ id, db, onClose }: { id: string; db: Db; onClose: () => void }) {
  const r = db.runs.find((x) => x.id === id);
  const [err, setErr] = useState<string | null>(null);
  if (!r) return null;
  const t = runTotals(r);
  const me = actor();
  return (
    <div className="surface-panel space-y-4 rounded-xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-base font-semibold text-white">{monthName(r.period)} <Pill tone={tone[r.status]}>{r.status}</Pill></h2>
          <p className="text-xs text-slate-500">Prepared by {r.preparedBy}{r.approvedBy ? ` · approved by ${r.approvedBy}` : ''}{r.paidOn ? ` · paid ${r.paidOn}` : ''}</p></div>
        <div className="flex flex-wrap gap-2">
          {r.status === 'Draft' && <>
            <button type="button" className={ghostBtn} onClick={() => setErr(run((d) => refreshRun(d, r.id)))}>Refresh from employees</button>
            <button type="button" className={ghostBtn} onClick={() => { const m = run((d) => discardRun(d, r.id)); setErr(m); if (!m) onClose(); }}>Discard</button>
            <button type="button" className={primaryBtn} disabled={me.role !== 'Owner'} title={me.role !== 'Owner' ? 'Only the Owner approves' : undefined} onClick={() => setErr(run((d, by) => approveRun(d, r.id, by)))}>Approve run</button></>}
          {r.status === 'Approved' && <button type="button" className={primaryBtn} onClick={() => setErr(run((d) => markPaid(d, r.id)))}>Mark as paid</button>}
          <button type="button" className={ghostBtn} onClick={onClose}>Close</button>
        </div>
      </div>
      <ErrorLine error={err} />
      <div className="grid gap-3 sm:grid-cols-4 text-sm">
        <div><p className="text-slate-500">Gross</p><p className="text-white">{cents(t.gross)}</p></div>
        <div><p className="text-slate-500">Net pay</p><p className="text-white">{cents(t.net)}</p></div>
        <div><p className="text-slate-500">PAYE</p><p className="text-white">{cents(t.paye)}</p></div>
        <div><p className="text-slate-500">Employer cost</p><p className="text-white">{cents(t.employerCost)}</p></div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px]">
          <thead><tr className="border-b border-slate-800"><th className={th}>Employee</th><th className={th}>Gross</th><th className={th}>PAYE</th><th className={th}>UIF</th><th className={th}>Other</th><th className={th}>Net</th>{r.status === 'Draft' && <th className={th}>One-off bonus / deduction</th>}</tr></thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={l.employeeId} className="border-b border-slate-800/60 last:border-0">
                <td className={td}>{l.name}<p className="text-xs text-slate-500">{l.department}</p></td>
                <td className={td}>{cents(l.gross)}</td><td className={td}>{cents(l.paye)}</td><td className={td}>{cents(l.uifEmployee)}</td>
                <td className={td}>{cents(l.pension + l.otherDeduction + l.extraDeduction)}</td><td className={`${td} font-medium text-white`}>{cents(l.net)}</td>
                {r.status === 'Draft' && <td className={`${td} text-right`}><Adjust key={`${l.bonus}-${l.extraDeduction}-${l.gross}`} run={r} employeeId={l.employeeId} bonus={l.bonus} extra={l.extraDeduction} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function RunsView({ db }: { db: Db }) {
  const now = new Date();
  const [period, setPeriod] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const [openId, setOpenId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const create = () => {
    const m = run((d, by) => createRun(d, period, by.name));
    setErr(m);
    if (!m) setOpenId(null);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Month">{(id) => <input id={id} type="month" className={`${inputCls} !w-44`} value={period} onChange={(e) => setPeriod(e.target.value)} />}</Field>
        <button type="button" className={primaryBtn} onClick={create}><Plus className="h-3.5 w-3.5" />Start pay run</button>
      </div>
      <ErrorLine error={err} />
      {db.runs.length === 0 ? <EmptyState title="No pay runs" body="Start a pay run for a month. It is prepared as a draft, approved by the Owner, then marked paid." /> : (
        <div className="surface-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[640px]">
            <thead><tr className="border-b border-slate-800"><th className={th}>Month</th><th className={th}>Staff</th><th className={th}>Net pay</th><th className={th}>Employer cost</th><th className={th}>Status</th></tr></thead>
            <tbody>
              {db.runs.map((r) => {
                const t = runTotals(r);
                return (
                  <tr key={r.id} className="border-b border-slate-800/60 last:border-0 hover:bg-slate-900/50">
                    <td className={td}><button type="button" onClick={() => setOpenId(r.id)} className="font-medium text-white hover:text-sky-300 cursor-pointer">{monthName(r.period)}</button></td>
                    <td className={td}>{t.headcount}</td><td className={td}>{cents(t.net)}</td><td className={td}>{cents(t.employerCost)}</td><td className={td}><Pill tone={tone[r.status]}>{r.status}</Pill></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {openId && <RunDetail id={openId} db={db} onClose={() => setOpenId(null)} />}
    </div>
  );
}
