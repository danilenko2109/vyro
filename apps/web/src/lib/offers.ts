import { formatMoney } from './format';
import type { Offer } from './types';

/** Human payout line, e.g. "$14.00 CPL", "30% RevShare", "$5.00 + 10%". */
export function payoutLabel(o: Pick<Offer, 'payoutModel' | 'payoutAmountMinor' | 'revSharePercentBp' | 'currency'>) {
  const fixed = o.payoutAmountMinor ? formatMoney(o.payoutAmountMinor, o.currency) : null;
  const share = o.revSharePercentBp != null ? `${(o.revSharePercentBp / 100).toString()}%` : null;
  if (o.payoutModel === 'REVSHARE') return `${share ?? '—'} RevShare`;
  if (o.payoutModel === 'HYBRID') return `${fixed ?? '—'} + ${share ?? '—'}`;
  return `${fixed ?? '—'} ${o.payoutModel}`;
}

export const ACCESS_LABEL: Record<Offer['access'], string> = { GRANTED: 'Open', REQUIRED: 'Approval required', PENDING: 'Access requested', REJECTED: 'Access declined', REVOKED: 'Access revoked' };
