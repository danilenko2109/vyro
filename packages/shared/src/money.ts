/**
 * Money is always an integer number of minor units (bigint) plus an ISO-4217 currency.
 * Never use floating point for amounts.
 */
export interface Money {
  amountMinor: bigint;
  currency: string;
}

export const CURRENCY_MINOR_UNITS: Record<string, number> = {
  USD: 2, EUR: 2, GBP: 2, UAH: 2, PLN: 2, USDT: 2, JPY: 0, KWD: 3,
};

export function minorUnits(currency: string): number {
  return CURRENCY_MINOR_UNITS[currency] ?? 2;
}

function assertSame(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new Error(`CURRENCY_MISMATCH: ${a.currency} vs ${b.currency}`);
}

export const money = (amountMinor: bigint, currency: string): Money => ({ amountMinor, currency });
export const add = (a: Money, b: Money): Money => (assertSame(a, b), money(a.amountMinor + b.amountMinor, a.currency));
export const sub = (a: Money, b: Money): Money => (assertSame(a, b), money(a.amountMinor - b.amountMinor, a.currency));

/** Basis-point share with banker's rounding (half-to-even), e.g. RevShare 35% = 3500 bp. */
export function applyBasisPoints(amountMinor: bigint, bp: number): bigint {
  if (!Number.isInteger(bp) || bp < 0 || bp > 10_000) throw new Error('INVALID_BASIS_POINTS');
  const num = amountMinor * BigInt(bp);
  const q = num / 10_000n;
  const r = num % 10_000n;
  const absR = r < 0n ? -r : r;
  if (absR * 2n > 10_000n) return q + (num < 0n ? -1n : 1n);
  if (absR * 2n < 10_000n) return q;
  return q % 2n === 0n ? q : q + (num < 0n ? -1n : 1n);
}

/** Parse a user-entered decimal string ("12.34") into minor units without floats. */
export function parseDecimal(input: string, currency: string): bigint {
  const digits = minorUnits(currency);
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(input.trim());
  if (!m) throw new Error('INVALID_AMOUNT');
  const [, neg, int, frac = ''] = m;
  if (frac.length > digits) throw new Error('TOO_MANY_DECIMALS');
  const v = BigInt(int! + frac.padEnd(digits, '0'));
  return neg ? -v : v;
}

/** Format minor units as a plain decimal string ("1234.50"). Locale formatting happens in the UI. */
export function toDecimalString(amountMinor: bigint, currency: string): string {
  const digits = minorUnits(currency);
  const neg = amountMinor < 0n;
  const s = (neg ? -amountMinor : amountMinor).toString().padStart(digits + 1, '0');
  const out = digits === 0 ? s : `${s.slice(0, -digits)}.${s.slice(-digits)}`;
  return neg ? `-${out}` : out;
}
