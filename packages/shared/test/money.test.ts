import { describe, expect, it } from 'vitest';
import { add, applyBasisPoints, money, parseDecimal, toDecimalString } from '../src/money';

describe('money', () => {
  it('parses and formats without floats', () => {
    expect(parseDecimal('12.34', 'USD')).toBe(1234n);
    expect(parseDecimal('0.1', 'USD')).toBe(10n);
    expect(parseDecimal('5', 'JPY')).toBe(5n);
    expect(() => parseDecimal('1.234', 'USD')).toThrow('TOO_MANY_DECIMALS');
    expect(() => parseDecimal('1e5', 'USD')).toThrow('INVALID_AMOUNT');
    expect(toDecimalString(5n, 'USD')).toBe('0.05');
    expect(toDecimalString(-123456n, 'USD')).toBe('-1234.56');
  });
  it('refuses to mix currencies', () => {
    expect(() => add(money(1n, 'USD'), money(1n, 'EUR'))).toThrow('CURRENCY_MISMATCH');
  });
  it('applies basis points with half-to-even rounding', () => {
    expect(applyBasisPoints(10_000n, 3500)).toBe(3500n);
    expect(applyBasisPoints(1n, 5000)).toBe(0n); // 0.5 -> 0 (even)
    expect(applyBasisPoints(3n, 5000)).toBe(2n); // 1.5 -> 2 (even)
    expect(applyBasisPoints(101n, 3333)).toBe(34n); // 33.6633 -> 34
  });
});
