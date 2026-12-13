import { minorUnits } from '@vyra/shared';

/** Formats a minor-unit string/bigint for display. Never converts through floating point for the integer part. */
export function formatMoney(amountMinor: string | bigint, currency: string, opts: { sign?: boolean; compact?: boolean } = {}): string {
  const v = typeof amountMinor === 'bigint' ? amountMinor : BigInt(amountMinor);
  const digits = minorUnits(currency);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(digits);
  const int = abs / base;
  const frac = abs % base;
  if (opts.compact && int >= 100_000n) {
    const n = Number(int);
    const c = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
    return `${neg ? '−' : opts.sign ? '+' : ''}${symbol(currency)}${c}`;
  }
  const intStr = int.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fracStr = digits ? '.' + frac.toString().padStart(digits, '0') : '';
  return `${neg ? '−' : opts.sign && v > 0n ? '+' : ''}${symbol(currency)}${intStr}${fracStr}`;
}

function symbol(currency: string): string {
  return ({ USD: '$', EUR: '€', GBP: '£', UAH: '₴', PLN: 'zł ' } as Record<string, string>)[currency] ?? `${currency} `;
}

export const formatInt = (n: number | bigint | string) =>
  new Intl.NumberFormat('en-US').format(typeof n === 'string' ? BigInt(n) : n);

/** Ratio as percentage. Returns an em dash when the denominator is zero, never NaN/Infinity. */
export function formatPercent(num: number, den: number, digits = 2): string {
  if (!den) return '—';
  return `${((num / den) * 100).toFixed(digits)}%`;
}

export const formatDateTime = (iso: string, tz?: string) =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(new Date(iso));

export const formatDate = (iso: string, tz?: string) =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: tz }).format(new Date(iso));
