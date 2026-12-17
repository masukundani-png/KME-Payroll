-- KME Payroll: employees, pay runs and payslips.
-- Tax and net pay are worked out here from the employee's record, so a browser cannot send its own figures.
-- Simplified South African 2025/26 monthly rates (see src/tax.ts). Check against SARS before relying on any figure.

create table if not exists public.pay_employees (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  department text not null check (length(trim(department)) > 0),
  base numeric(14,2) not null check (base > 0),
  allowance numeric(14,2) not null default 0 check (allowance >= 0),
  pension_pct numeric(5,2) not null default 0 check (pension_pct between 0 and 27.5),
  other_deduction numeric(14,2) not null default 0 check (other_deduction >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.pay_runs (
  id uuid primary key default gen_random_uuid(),
  period text not null unique check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status text not null default 'Draft' check (status in ('Draft', 'Approved', 'Paid')),
  prepared_by uuid references public.profiles (id),
  prepared_at timestamptz not null default now(),
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  paid_on date
);

create table if not exists public.pay_lines (
  run_id uuid not null references public.pay_runs (id) on delete cascade,
  employee_id uuid not null references public.pay_employees (id),
  name text not null default '',
  department text not null default '',
  base numeric(14,2) not null default 0,
  allowance numeric(14,2) not null default 0,
  pension_pct numeric(5,2) not null default 0,
  other_deduction numeric(14,2) not null default 0,
  bonus numeric(14,2) not null default 0 check (bonus >= 0),
  extra_deduction numeric(14,2) not null default 0 check (extra_deduction >= 0),
  gross numeric(14,2) not null default 0,
  pension numeric(14,2) not null default 0,
  paye numeric(14,2) not null default 0,
  uif_employee numeric(14,2) not null default 0,
  uif_employer numeric(14,2) not null default 0,
  sdl numeric(14,2) not null default 0,
  net numeric(14,2) not null default 0,
  employer_cost numeric(14,2) not null default 0,
  primary key (run_id, employee_id)
);

-- Annual tax on taxable income, after the primary rebate.
create or replace function public.pay_annual_tax(taxable numeric) returns numeric
language sql immutable as
$$
  select case
    when taxable <= 0 then 0
    else greatest(0, case
      when taxable <= 237100 then taxable * 0.18
      when taxable <= 370500 then 42678 + (taxable - 237100) * 0.26
      when taxable <= 512800 then 77362 + (taxable - 370500) * 0.31
      when taxable <= 673000 then 121475 + (taxable - 512800) * 0.36
      when taxable <= 857900 then 179147 + (taxable - 673000) * 0.39
      when taxable <= 1817000 then 251258 + (taxable - 857900) * 0.41
      else 644489 + (taxable - 1817000) * 0.45 end - 17235)
  end
$$;

create or replace function public.pay_line_guard() returns trigger
language plpgsql as
$$
declare e public.pay_employees; r public.pay_runs; pen numeric; taxable numeric; uif numeric;
begin
  select * into r from public.pay_runs where id = new.run_id;
  if not found then raise exception 'Pay run not found.'; end if;
  if r.status <> 'Draft' then raise exception 'Only a draft pay run can be changed.'; end if;
  select * into e from public.pay_employees where id = new.employee_id;
  if not found then raise exception 'Employee not found.'; end if;
  if tg_op = 'INSERT' and not e.active then raise exception 'That employee is not active.'; end if;
  new.name := e.name; new.department := e.department; new.base := e.base; new.allowance := e.allowance;
  new.pension_pct := e.pension_pct; new.other_deduction := e.other_deduction;
  new.gross := round(e.base + e.allowance + new.bonus, 2);
  pen := round(least(e.base * (e.pension_pct / 100), new.gross * 0.275), 2);
  new.pension := pen;
  taxable := new.gross - pen;
  new.paye := round(public.pay_annual_tax(taxable * 12) / 12, 2);
  uif := round(least(new.gross, 17712) * 0.01, 2);
  new.uif_employee := uif; new.uif_employer := uif;
  new.sdl := round(new.gross * 0.01, 2);
  new.net := round(new.gross - pen - new.paye - uif - e.other_deduction - new.extra_deduction, 2);
  new.employer_cost := round(new.gross + uif + new.sdl, 2);
  if new.net < 0 then raise exception 'Deductions are more than the pay left after tax.'; end if;
  return new;
end
$$;
drop trigger if exists pay_line_guard on public.pay_lines;
create trigger pay_line_guard before insert or update on public.pay_lines for each row execute function public.pay_line_guard();

create or replace function public.pay_line_delete_guard() returns trigger
language plpgsql as
$$
begin
  if (select status from public.pay_runs where id = old.run_id) <> 'Draft' then raise exception 'Only a draft pay run can be changed.'; end if;
  return old;
end
$$;
drop trigger if exists pay_line_delete_guard on public.pay_lines;
create trigger pay_line_delete_guard before delete on public.pay_lines for each row execute function public.pay_line_delete_guard();

-- Money is going out: only the Owner approves, and never the person who prepared the run.
create or replace function public.pay_run_guard() returns trigger
language plpgsql as
$$
begin
  if tg_op = 'INSERT' then
    new.status := 'Draft'; new.prepared_by := auth.uid(); new.prepared_at := now();
    new.approved_by := null; new.approved_at := null; new.paid_on := null;
    return new;
  end if;
  new.period := old.period; new.prepared_by := old.prepared_by; new.prepared_at := old.prepared_at;
  if new.status = old.status then
    new.approved_by := old.approved_by; new.approved_at := old.approved_at; new.paid_on := old.paid_on;
    return new;
  end if;
  if old.status = 'Draft' and new.status = 'Approved' then
    if not public.is_owner() then raise exception 'Only the Owner can approve a pay run.'; end if;
    if old.prepared_by = auth.uid() then raise exception 'You prepared this run, so someone else must approve it.'; end if;
    if not exists (select 1 from public.pay_lines where run_id = old.id) then raise exception 'This pay run has no payslips.'; end if;
    if exists (select 1 from public.pay_lines where run_id = old.id and net < 0) then raise exception 'A payslip has a negative net pay. Fix it first.'; end if;
    new.approved_by := auth.uid(); new.approved_at := now(); new.paid_on := null;
  elsif old.status = 'Approved' and new.status = 'Paid' then
    new.approved_by := old.approved_by; new.approved_at := old.approved_at; new.paid_on := current_date;
  else
    raise exception 'Approve the pay run before paying it.';
  end if;
  return new;
end
$$;
drop trigger if exists pay_run_guard on public.pay_runs;
create trigger pay_run_guard before insert or update on public.pay_runs for each row execute function public.pay_run_guard();

do $$
declare t text;
begin
  foreach t in array array['pay_employees', 'pay_runs', 'pay_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "staff read" on public.%I', t);
    execute format('create policy "staff read" on public.%I for select to authenticated using (public.is_staff())', t);
    execute format('drop policy if exists "staff add" on public.%I', t);
    execute format('create policy "staff add" on public.%I for insert to authenticated with check (public.is_staff())', t);
    execute format('drop policy if exists "staff edit" on public.%I', t);
    execute format('create policy "staff edit" on public.%I for update to authenticated using (public.is_staff()) with check (public.is_staff())', t);
  end loop;
end $$;
drop policy if exists "delete draft runs" on public.pay_runs;
create policy "delete draft runs" on public.pay_runs for delete to authenticated using (public.is_staff() and status = 'Draft');
drop policy if exists "delete draft lines" on public.pay_lines;
create policy "delete draft lines" on public.pay_lines for delete to authenticated using (public.is_staff());
grant select, insert, update on public.pay_employees to authenticated;
grant select, insert, update, delete on public.pay_runs, public.pay_lines to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.pay_employees, public.pay_runs, public.pay_lines;
  end if;
exception when duplicate_object then null;
end $$;
