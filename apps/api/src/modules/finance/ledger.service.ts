import { Injectable } from '@nestjs/common';
import { PrismaService, Prisma, type Tx } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import type { LedgerAccountType, LedgerTxType } from '../../generated/prisma/enums.js';

/**
 * Normal balance side per account type.
 * Debit-normal (asset/expense): balance grows with debits.
 * Credit-normal (amounts VYRA owes someone, or revenue): balance grows with credits.
 *   AVAILABLE, RESERVED, PENDING_EARNINGS, APPROVED_EARNINGS, WITHDRAWAL_HOLD — owed to the user
 *   ADVERTISING_SPEND — owed to traffic providers for spend recognised on campaigns
 *   FEES_REVENUE — platform revenue (fees, margin on conversions)
 */
export const DEBIT_NORMAL: Record<LedgerAccountType, boolean> = {
  AVAILABLE: false, RESERVED: false, PENDING_EARNINGS: false, APPROVED_EARNINGS: false, WITHDRAWAL_HOLD: false,
  PLATFORM_CASH: true, NETWORK_RECEIVABLE: true, ADJUSTMENTS: true,
  ADVERTISING_SPEND: false, FEES_REVENUE: false,
};
const USER_SIDE = new Set<LedgerAccountType>(['AVAILABLE', 'RESERVED', 'PENDING_EARNINGS', 'APPROVED_EARNINGS', 'WITHDRAWAL_HOLD']);

export interface AccountRef { type: LedgerAccountType; currency: string; walletId?: string }
export interface Leg { account: AccountRef; direction: 'D' | 'C'; amountMinor: bigint }
export interface PostingInput {
  organizationId: string;
  type: LedgerTxType;
  idempotencyKey: string;
  description: string;
  legs: Leg[];
  membershipId?: string;
  campaignId?: string;
  conversionId?: string;
  depositId?: string;
  withdrawalId?: string;
  reference?: string;
  actorId?: string | null;
  reversesId?: string;
}

/**
 * The only writer of ledger rows. Every posting is balanced, idempotent and atomic with the
 * caller's transaction. Cached balances are updated under row locks taken in a deterministic
 * order; the database re-verifies balance, immutability and non-negative user balances at commit.
 */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureWallet(tx: Tx, organizationId: string, membershipId: string) {
    const existing = await tx.wallet.findUnique({ where: { membershipId } });
    if (existing) return existing;
    await tx.wallet.createMany({ data: [{ id: newId('wallet'), organizationId, membershipId }], skipDuplicates: true });
    return tx.wallet.findUniqueOrThrow({ where: { membershipId } });
  }

  async post(tx: Tx, p: PostingInput) {
    // 1. Idempotency: the same business event never posts twice.
    const prior = await tx.ledgerTransaction.findUnique({ where: { organizationId_idempotencyKey: { organizationId: p.organizationId, idempotencyKey: p.idempotencyKey } } });
    if (prior) return { transaction: prior, replayed: true };

    // 2. Shape checks (the DB enforces balance again at commit).
    if (p.legs.length < 2) throw Errors.custom('LEDGER_UNBALANCED', 500, 'A posting needs at least two legs');
    const sums = new Map<string, bigint>();
    for (const l of p.legs) {
      if (l.amountMinor <= 0n) throw Errors.custom('LEDGER_INVALID_AMOUNT', 500, 'Ledger amounts must be positive');
      if (USER_SIDE.has(l.account.type) !== !!l.account.walletId) throw Errors.custom('LEDGER_ACCOUNT_INVALID', 500, `Account ${l.account.type} wallet mismatch`);
      sums.set(l.account.currency, (sums.get(l.account.currency) ?? 0n) + (l.direction === 'D' ? l.amountMinor : -l.amountMinor));
    }
    for (const [cur, v] of sums) if (v !== 0n) throw Errors.custom('LEDGER_UNBALANCED', 500, `Posting is unbalanced in ${cur}`);

    // 3. Resolve accounts and lock them in id order (prevents deadlocks between concurrent postings).
    const accounts = await Promise.all(p.legs.map((l) => this.account(tx, p.organizationId, l.account)));
    const ids = [...new Set(accounts.map((a) => a.id))].sort();
    await tx.$queryRaw`SELECT id FROM ledger_accounts WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;

    // 4. Apply balance deltas. A user-side balance going negative violates a CHECK constraint.
    const delta = new Map<string, bigint>();
    p.legs.forEach((l, i) => {
      const acc = accounts[i]!;
      const signed = (l.direction === 'D') === acc.debitNormal ? l.amountMinor : -l.amountMinor;
      delta.set(acc.id, (delta.get(acc.id) ?? 0n) + signed);
    });
    for (const [id, d] of delta) {
      try {
        await tx.$executeRaw`UPDATE ledger_accounts SET "balanceMinor" = "balanceMinor" + ${d} WHERE id = ${id}`;
      } catch (e) {
        if (/ledger_accounts_user_side_non_negative/.test((e as Error).message)) throw Errors.custom('INSUFFICIENT_FUNDS', 409, 'Insufficient funds');
        throw e;
      }
    }

    // 5. Write the immutable transaction and its entries.
    const txId = newId('ledgerTx');
    const transaction = await tx.ledgerTransaction.create({
      data: {
        id: txId, organizationId: p.organizationId, type: p.type, idempotencyKey: p.idempotencyKey, description: p.description,
        membershipId: p.membershipId, campaignId: p.campaignId, conversionId: p.conversionId, depositId: p.depositId, withdrawalId: p.withdrawalId,
        reference: p.reference, actorId: p.actorId ?? null, reversesId: p.reversesId,
      },
    });
    await tx.ledgerEntry.createMany({
      data: p.legs.map((l, i) => ({ id: newId('ledgerEntry'), transactionId: txId, accountId: accounts[i]!.id, direction: l.direction, amountMinor: l.amountMinor, currency: l.account.currency })),
    });
    return { transaction, replayed: false };
  }

  /** Compensating transaction: same legs, opposite directions; the original is marked REVERSED. */
  async reverse(tx: Tx, organizationId: string, originalId: string, idempotencyKey: string, description: string, actorId?: string | null) {
    const orig = await tx.ledgerTransaction.findFirst({ where: { id: originalId, organizationId }, include: { entries: { include: { account: true } } } });
    if (!orig) throw Errors.notFound('Ledger transaction');
    if (orig.status === 'REVERSED') throw Errors.custom('LEDGER_ALREADY_REVERSED', 409, 'This transaction was already reversed');
    const r = await this.post(tx, {
      organizationId, type: orig.type, idempotencyKey, description, reversesId: orig.id, actorId,
      membershipId: orig.membershipId ?? undefined, campaignId: orig.campaignId ?? undefined, conversionId: orig.conversionId ?? undefined,
      depositId: orig.depositId ?? undefined, withdrawalId: orig.withdrawalId ?? undefined,
      legs: orig.entries.map((e) => ({ account: { type: e.account.type, currency: e.currency, walletId: e.account.walletId ?? undefined }, direction: e.direction === 'D' ? 'C' : 'D', amountMinor: e.amountMinor })),
    });
    await tx.ledgerTransaction.update({ where: { id: orig.id }, data: { status: 'REVERSED' } });
    return r;
  }

  /** Balances per account type and currency for one wallet (cached values, verified nightly and by DB triggers). */
  async balances(walletId: string) {
    const rows = await this.prisma.ledgerAccount.findMany({ where: { walletId } });
    return rows.map((r) => ({ type: r.type, currency: r.currency, balanceMinor: r.balanceMinor }));
  }

  private async account(tx: Tx, organizationId: string, ref: AccountRef) {
    const where = { organizationId, walletId: ref.walletId ?? null, type: ref.type, currency: ref.currency };
    const found = await tx.ledgerAccount.findFirst({ where });
    if (found) return found;
    if (!(await tx.currency.findFirst({ where: { code: ref.currency, isEnabled: true } }))) throw Errors.validation({ currency: `Currency ${ref.currency} is not enabled` });
    // Concurrent creators race on the unique indexes; the loser re-reads.
    await tx.$executeRaw`INSERT INTO ledger_accounts (id, "organizationId", "walletId", type, currency, "debitNormal", "balanceMinor", "createdAt")
      VALUES (${newId('ledgerAccount')}, ${organizationId}, ${ref.walletId ?? null}, ${ref.type}::"LedgerAccountType", ${ref.currency}, ${DEBIT_NORMAL[ref.type]}, 0, now())
      ON CONFLICT DO NOTHING`;
    return tx.ledgerAccount.findFirstOrThrow({ where });
  }
}
