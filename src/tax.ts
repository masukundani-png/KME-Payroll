/**
 * Simplified South African monthly pay calculation (2025/26 tax year).
 * It covers the income tax brackets, the primary rebate, UIF and SDL. It leaves out medical credits,
 * age rebates, fringe benefits and travel allowances, so it is a planning tool and not a replacement for a registered payroll service.
 * Check the rates against SARS before relying on any figure.
 */
export const BRACKETS: { upTo: number; base: number; rate: number; from: number }[] = [
  { from: 0, upTo: 237_100, base: 0, rate: 0.18 },
  { from: 237_100, upTo: 370_500, base: 42_678, rate: 0.26 },
  { from: 370_500, upTo: 512_800, base: 77_362, rate: 0.31 },
  { from: 512_800, upTo: 673_000, base: 121_475, rate: 0.36 },
  { from: 673_000, upTo: 857_900, base: 179_147, rate: 0.39 },
  { from: 857_900, upTo: 1_817_000, base: 251_258, rate: 0.41 },
  { from: 1_817_000, upTo: Infinity, base: 644_489, rate: 0.45 },
];
export const PRIMARY_REBATE = 17_235;
/** UIF: 1% each from employee and employer, on earnings up to this monthly ceiling. */
export const UIF_RATE = 0.01;
export const UIF_CEILING = 17_712;
/** Skills development levy, paid by the employer. */
export const SDL_RATE = 0.01;
/** A retirement contribution is only deductible up to this share of pay. */
export const MAX_PENSION_PCT = 27.5;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function annualTax(taxable: number): number {
  if (taxable <= 0) return 0;
  const b = BRACKETS.find((x) => taxable <= x.upTo)!;
  return Math.max(0, b.base + (taxable - b.from) * b.rate - PRIMARY_REBATE);
}

export interface PayInput {
  base: number;
  allowance: number;
  bonus: number;
  pensionPct: number;
  otherDeduction: number;
  extraDeduction: number;
}
export interface PayResult {
  gross: number;
  pension: number;
  paye: number;
  uifEmployee: number;
  uifEmployer: number;
  sdl: number;
  net: number;
  employerCost: number;
}

/** Monthly pay. Tax is worked out as if this month's taxable pay repeats for twelve months. */
export function computePay(i: PayInput): PayResult {
  const gross = round2(i.base + i.allowance + i.bonus);
  const pension = round2(Math.min(i.base * (i.pensionPct / 100), gross * (MAX_PENSION_PCT / 100)));
  const taxable = gross - pension;
  const paye = round2(annualTax(taxable * 12) / 12);
  const uif = round2(Math.min(gross, UIF_CEILING) * UIF_RATE);
  const sdl = round2(gross * SDL_RATE);
  const net = round2(gross - pension - paye - uif - i.otherDeduction - i.extraDeduction);
  return { gross, pension, paye, uifEmployee: uif, uifEmployer: uif, sdl, net, employerCost: round2(gross + uif + sdl) };
}
