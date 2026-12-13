import { toDecimalString } from '@vyra/shared';

/** "12345", "USD" → "USD 123.45" for notification texts (exact, no floating point). */
export const formatMinor = (amountMinor: string, currency: string) => `${currency} ${toDecimalString(BigInt(amountMinor), currency)}`;
