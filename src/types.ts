export interface Employee {
  id: string;
  name: string;
  department: string;
  /** Monthly basic salary. */
  base: number;
  /** Fixed monthly allowances that are taxed as pay. */
  allowance: number;
  /** Retirement contribution as a percentage of basic salary, deducted before tax. */
  pensionPct: number;
  /** Fixed monthly deduction after tax, such as a staff loan repayment. */
  otherDeduction: number;
  active: boolean;
}

export interface Payslip {
  employeeId: string;
  name: string;
  department: string;
  base: number;
  allowance: number;
  bonus: number;
  gross: number;
  pension: number;
  paye: number;
  uifEmployee: number;
  otherDeduction: number;
  /** One-off deduction for this run only. */
  extraDeduction: number;
  net: number;
  uifEmployer: number;
  sdl: number;
  employerCost: number;
}

export type RunStatus = 'Draft' | 'Approved' | 'Paid';
export interface PayRun {
  id: string;
  /** YYYY-MM */
  period: string;
  status: RunStatus;
  preparedBy: string;
  preparedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  paidOn?: string;
  lines: Payslip[];
}

export interface Db {
  employees: Employee[];
  runs: PayRun[];
  seq: number;
}

export interface Actor {
  name: string;
  role: 'Owner' | 'Manager';
}
export type View = 'overview' | 'employees' | 'runs';
