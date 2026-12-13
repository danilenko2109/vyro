import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { AuditService } from '../audit/audit.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { Actor } from '../rbac/actor.js';

interface Item { referenceType: string; referenceId?: string; externalRef?: string; internalAmountMinor?: bigint; externalAmountMinor?: bigint; currency?: string; description: string }

/**
 * Reconciliation runs (spec 7.8). Each run stores its findings as items that finance staff
 * investigate and resolve. Nothing is auto-corrected: corrections are new, approved postings.
 *  - ledger_integrity: cached balances vs Σ entries; every transaction balanced per currency.
 *  - campaign_reservations: Σ campaign reserved budgets vs each wallet's RESERVED balance.
 *  - payment_provider: an uploaded provider/bank statement vs completed deposits and paid withdrawals.
 *  Network settlement and conversion payout reconciliation run against network reports from Phase 10.
 */
@Injectable()
export class ReconciliationService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly rbac: RbacService) {}

  async run(a: Actor | null, organizationId: string, kind: 'ledger_integrity' | 'campaign_reservations' | 'payment_provider', input: { periodStart?: string; periodEnd?: string; statement?: Array<{ reference: string; amountMinor: string; currency: string; direction: 'in' | 'out' }> } = {}) {
    if (a) this.rbac.require(a, 'finance.reconcile');
    const periodStart = input.periodStart ? new Date(input.periodStart) : new Date(0);
    const periodEnd = input.periodEnd ? new Date(input.periodEnd) : new Date();
    const rec = await this.prisma.reconciliation.create({ data: { id: newId('reconciliation'), organizationId, kind, periodStart, periodEnd, startedById: a?.membershipId ?? null } });
    try {
      const items =
        kind === 'ledger_integrity' ? await this.ledgerIntegrity(organizationId) :
        kind === 'campaign_reservations' ? await this.campaignReservations(organizationId) :
        await this.paymentProvider(organizationId, periodStart, periodEnd, input.statement ?? []);
      if (items.length) {
        await this.prisma.reconciliationItem.createMany({ data: items.map((i) => ({ id: newId('reconciliationItem'), reconciliationId: rec.id, ...i })) });
      }
      const done = await this.prisma.reconciliation.update({ where: { id: rec.id }, data: { status: 'COMPLETED', finishedAt: new Date(), summary: { discrepancies: items.length } } });
      await this.audit.record({ action: 'finance.reconciliation_run', resourceType: 'reconciliation', resourceId: rec.id, organizationId, metadata: { kind, discrepancies: items.length } });
      return { ...done, items: await this.prisma.reconciliationItem.findMany({ where: { reconciliationId: rec.id } }) };
    } catch (e) {
      await this.prisma.reconciliation.update({ where: { id: rec.id }, data: { status: 'FAILED', finishedAt: new Date(), summary: { error: (e as Error).message } } });
      throw e;
    }
  }

  private async ledgerIntegrity(organizationId: string): Promise<Item[]> {
    const drift = await this.prisma.$queryRaw<Array<{ id: string; currency: string; cached: bigint; computed: bigint }>>`
      SELECT a.id, a.currency, a."balanceMinor" AS cached,
        COALESCE(SUM(CASE WHEN (e.direction = 'D') = a."debitNormal" THEN e."amountMinor" ELSE -e."amountMinor" END), 0)::bigint AS computed
      FROM ledger_accounts a LEFT JOIN ledger_entries e ON e."accountId" = a.id
      WHERE a."organizationId" = ${organizationId}
      GROUP BY a.id HAVING a."balanceMinor" <> COALESCE(SUM(CASE WHEN (e.direction = 'D') = a."debitNormal" THEN e."amountMinor" ELSE -e."amountMinor" END), 0)`;
    const unbalanced = await this.prisma.$queryRaw<Array<{ id: string; currency: string; diff: bigint }>>`
      SELECT t.id, e.currency, SUM(CASE WHEN e.direction = 'D' THEN e."amountMinor" ELSE -e."amountMinor" END)::bigint AS diff
      FROM ledger_transactions t JOIN ledger_entries e ON e."transactionId" = t.id
      WHERE t."organizationId" = ${organizationId} GROUP BY t.id, e.currency
      HAVING SUM(CASE WHEN e.direction = 'D' THEN e."amountMinor" ELSE -e."amountMinor" END) <> 0`;
    return [
      ...drift.map((d) => ({ referenceType: 'ledger_account', referenceId: d.id, internalAmountMinor: d.cached, externalAmountMinor: d.computed, currency: d.currency, description: 'Cached balance differs from the sum of entries' })),
      ...unbalanced.map((u) => ({ referenceType: 'ledger_transaction', referenceId: u.id, internalAmountMinor: u.diff, currency: u.currency, description: 'Transaction is not balanced' })),
    ];
  }

  private async campaignReservations(organizationId: string): Promise<Item[]> {
    const rows = await this.prisma.$queryRaw<Array<{ wallet_id: string; currency: string; reserved: bigint; campaigns: bigint }>>`
      SELECT w.id AS wallet_id, acc.currency, acc."balanceMinor" AS reserved,
        COALESCE((SELECT SUM(b."reservedMinor") FROM campaigns c JOIN campaign_budgets b ON b."campaignId" = c.id
                  WHERE c."ownerMembershipId" = w."membershipId" AND b.currency = acc.currency), 0)::bigint AS campaigns
      FROM wallets w JOIN ledger_accounts acc ON acc."walletId" = w.id AND acc.type = 'RESERVED'
      WHERE w."organizationId" = ${organizationId}`;
    return rows.filter((r) => r.reserved !== r.campaigns).map((r) => ({
      referenceType: 'wallet', referenceId: r.wallet_id, internalAmountMinor: r.reserved, externalAmountMinor: r.campaigns, currency: r.currency,
      description: 'Wallet RESERVED balance differs from the sum of campaign reservations',
    }));
  }

  private async paymentProvider(organizationId: string, from: Date, to: Date, statement: Array<{ reference: string; amountMinor: string; currency: string; direction: 'in' | 'out' }>): Promise<Item[]> {
    if (!statement.length) throw Errors.validation({ statement: 'Upload at least one statement line' });
    const items: Item[] = [];
    const deposits = await this.prisma.deposit.findMany({ where: { organizationId, status: 'COMPLETED', completedAt: { gte: from, lte: to } } });
    const withdrawals = await this.prisma.withdrawal.findMany({ where: { organizationId, status: 'PAID', paidAt: { gte: from, lte: to } } });
    const ledgerRefs = await this.prisma.ledgerTransaction.findMany({ where: { organizationId, type: 'DEPOSIT', depositId: { in: deposits.map((d) => d.id) } }, select: { depositId: true, reference: true } });
    const depByRef = new Map<string, (typeof deposits)[number]>();
    for (const d of deposits) {
      if (d.providerReference) depByRef.set(d.providerReference, d);
      const bankRef = ledgerRefs.find((l) => l.depositId === d.id)?.reference;
      if (bankRef) depByRef.set(bankRef, d);
    }
    const wdByRef = new Map(withdrawals.filter((w) => w.providerReference).map((w) => [w.providerReference!, w]));
    const matched = new Set<string>();
    for (const line of statement) {
      const internal = line.direction === 'in' ? depByRef.get(line.reference) : wdByRef.get(line.reference);
      if (!internal) { items.push({ referenceType: 'statement_line', externalRef: line.reference, externalAmountMinor: BigInt(line.amountMinor), currency: line.currency, description: `Statement ${line.direction === 'in' ? 'credit' : 'debit'} without a matching ${line.direction === 'in' ? 'deposit' : 'withdrawal'}` }); continue; }
      matched.add(internal.id);
      if (internal.amountMinor !== BigInt(line.amountMinor) || internal.currency !== line.currency) {
        items.push({ referenceType: line.direction === 'in' ? 'deposit' : 'withdrawal', referenceId: internal.id, externalRef: line.reference, internalAmountMinor: internal.amountMinor, externalAmountMinor: BigInt(line.amountMinor), currency: line.currency, description: 'Amount or currency differs from the statement' });
      }
    }
    for (const d of deposits) if (!matched.has(d.id)) items.push({ referenceType: 'deposit', referenceId: d.id, internalAmountMinor: d.amountMinor, currency: d.currency, description: 'Completed deposit not found on the statement' });
    for (const w of withdrawals) if (!matched.has(w.id)) items.push({ referenceType: 'withdrawal', referenceId: w.id, internalAmountMinor: w.amountMinor, currency: w.currency, description: 'Paid withdrawal not found on the statement' });
    return items;
  }

  async list(a: Actor) {
    this.rbac.require(a, 'finance.reconcile');
    return this.prisma.reconciliation.findMany({ where: { organizationId: a.organizationId }, include: { items: true }, orderBy: { startedAt: 'desc' }, take: 50 });
  }

  async resolveItem(a: Actor, reconciliationId: string, itemId: string, input: { status: 'INVESTIGATING' | 'RESOLVED' | 'ACCEPTED'; resolution?: string }) {
    this.rbac.require(a, 'finance.reconcile');
    const item = await this.prisma.reconciliationItem.findFirst({ where: { id: itemId, reconciliationId, reconciliation: { organizationId: a.organizationId } } });
    if (!item) throw Errors.notFound('Reconciliation item');
    if (input.status !== 'INVESTIGATING' && !input.resolution) throw Errors.validation({ resolution: 'Describe the resolution' });
    const u = await this.prisma.reconciliationItem.update({ where: { id: itemId }, data: { status: input.status, resolution: input.resolution ?? null, resolvedById: input.status === 'INVESTIGATING' ? null : a.membershipId, resolvedAt: input.status === 'INVESTIGATING' ? null : new Date() } });
    await this.audit.record({ action: 'finance.reconciliation_item', resourceType: 'reconciliation_item', resourceId: itemId, before: { status: item.status }, after: input });
    return u;
  }
}
