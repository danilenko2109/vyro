import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService, Prisma, type Tx } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { decodeCursor, encodeCursor, page } from '../../common/http.js';
import { SettingsService } from '../../common/settings.service.js';
import { DomainEvents } from '../../common/events.js';
import { encrypt } from '../../common/crypto.js';
import { AuditService } from '../audit/audit.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { Actor } from '../rbac/actor.js';
import { LedgerService } from './ledger.service.js';
import { ApprovalsService } from './approvals.service.js';
import type { WithdrawalStatus } from '../../generated/prisma/enums.js';
import { StatsService } from '../tracking/stats.service.js';

const big = (v: string | bigint) => (typeof v === 'bigint' ? v : BigInt(v));

/**
 * Money workflows on top of the ledger. React components never compute balances: everything
 * a screen shows comes from here, and every change goes through LedgerService postings.
 */
@Injectable()
export class FinanceService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly approvals: ApprovalsService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
    private readonly rbac: RbacService,
    private readonly events: DomainEvents,
    private readonly stats: StatsService,
  ) {}

  onModuleInit() {
    this.approvals.register('deposit.confirm', (tx, r, approver) => this.completeDeposit(tx, r.resourceId, approver, String(r.payload.reference)));
    this.approvals.register('withdrawal.approve', (tx, r, approver) => this.markWithdrawalApproved(tx, r.resourceId, approver));
    this.approvals.register('adjustment.create', (tx, r, approver) => this.executeAdjustment(tx, r.resourceId, approver));
    this.approvals.register('refund.create', (tx, r, approver) => this.executeRefund(tx, r.resourceId, approver));
  }

  // ───────────── wallets & ledger views ─────────────

  async wallet(a: Actor, membershipId: string) {
    const m = await this.prisma.membership.findUnique({ where: { id: membershipId } });
    if (!m) throw Errors.notFound('Wallet');
    await this.policy.assertMembershipAccess(a, 'finance.read', { membershipId, organizationId: m.organizationId }, 'Wallet');
    const wallet = await this.prisma.wallet.findUnique({ where: { membershipId } });
    if (!wallet) return { membershipId, balances: [] };
    const accounts = await this.ledger.balances(wallet.id);
    const paid = await this.prisma.$queryRaw<Array<{ currency: string; total: bigint }>>`
      SELECT e.currency, COALESCE(SUM(e."amountMinor"),0)::bigint AS total FROM ledger_entries e
      JOIN ledger_transactions t ON t.id = e."transactionId" JOIN ledger_accounts acc ON acc.id = e."accountId"
      WHERE acc."walletId" = ${wallet.id} AND t.type = 'WITHDRAWAL_PAYOUT' AND e.direction = 'D' AND t.status = 'POSTED' GROUP BY e.currency`;
    const currencies = [...new Set(accounts.map((x) => x.currency))];
    return {
      membershipId,
      walletId: wallet.id,
      balances: currencies.map((currency) => {
        const bal = (type: string) => accounts.find((x) => x.type === type && x.currency === currency)?.balanceMinor ?? 0n;
        return {
          currency,
          availableMinor: bal('AVAILABLE'),
          reservedMinor: bal('RESERVED'),
          pendingEarningsMinor: bal('PENDING_EARNINGS'),
          approvedEarningsMinor: bal('APPROVED_EARNINGS'),
          withdrawalHoldMinor: bal('WITHDRAWAL_HOLD'),
          // Withdrawable = available. Approved earnings become available through settlement.
          withdrawableMinor: bal('AVAILABLE'),
          paidMinor: paid.find((p) => p.currency === currency)?.total ?? 0n,
        };
      }),
    };
  }

  async ledgerList(a: Actor, q: { membershipId?: string; campaignId?: string; type?: string; from?: Date; to?: Date; limit: number; cursor?: string }) {
    const visible = await this.policy.membershipFilter(a, 'finance.read');
    const cursorId = decodeCursor(q.cursor);
    const rows = await this.prisma.ledgerTransaction.findMany({
      where: {
        organizationId: a.organizationId,
        ...(visible ? { membershipId: visible } : {}),
        ...(q.membershipId ? { membershipId: visible ? { in: visible.in.filter((x) => x === q.membershipId) } : q.membershipId } : {}),
        ...(q.campaignId ? { campaignId: q.campaignId } : {}),
        ...(q.type ? { type: q.type as never } : {}),
        ...(q.from || q.to ? { postedAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
        ...(cursorId ? { id: { lt: cursorId } } : {}),
      },
      include: { entries: { include: { account: { select: { type: true, walletId: true } } } } },
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit).map((t) => ({
      id: t.id, type: t.type, status: t.status, description: t.description, postedAt: t.postedAt, membershipId: t.membershipId, campaignId: t.campaignId,
      conversionId: t.conversionId, depositId: t.depositId, withdrawalId: t.withdrawalId, reference: t.reference, reversesId: t.reversesId,
      entries: t.entries.map((e) => ({ accountType: e.account.type, userSide: !!e.account.walletId, direction: e.direction, amountMinor: e.amountMinor, currency: e.currency })),
    }));
    return page(items, rows.length > q.limit ? encodeCursor(items[items.length - 1]!.id) : null, q.limit);
  }

  /** Financial dashboard (spec 7.7). Scope: own wallet for buyers, whole organization for finance staff. */
  async summary(a: Actor) {
    const visible = await this.policy.membershipFilter(a, 'finance.read');
    const walletWhere = visible ? Prisma.sql`AND w."membershipId" = ANY(${visible.in})` : Prisma.empty;
    const balances = await this.prisma.$queryRaw<Array<{ type: string; currency: string; total: bigint }>>`
      SELECT acc.type, acc.currency, SUM(acc."balanceMinor")::bigint AS total FROM ledger_accounts acc
      JOIN wallets w ON w.id = acc."walletId" WHERE acc."organizationId" = ${a.organizationId} ${walletWhere}
      GROUP BY acc.type, acc.currency`;
    const memberWhere = visible ? Prisma.sql`AND t."membershipId" = ANY(${visible.in})` : Prisma.empty;
    const flows = await this.prisma.$queryRaw<Array<{ type: string; currency: string; total: bigint }>>`
      SELECT t.type, e.currency, SUM(e."amountMinor")::bigint AS total FROM ledger_transactions t
      JOIN ledger_entries e ON e."transactionId" = t.id AND e.direction = 'C'
      WHERE t."organizationId" = ${a.organizationId} AND t.status = 'POSTED' AND t."reversesId" IS NULL
        AND t.type IN ('DEPOSIT','WITHDRAWAL_PAYOUT','BUDGET_SPEND','EARNING_APPROVE','SETTLEMENT') ${memberWhere}
      GROUP BY t.type, e.currency`;
    const currencies = [...new Set([...balances, ...flows].map((r) => r.currency))];
    return currencies.map((currency) => {
      const b = (type: string) => balances.find((r) => r.type === type && r.currency === currency)?.total ?? 0n;
      const f = (type: string) => flows.find((r) => r.type === type && r.currency === currency)?.total ?? 0n;
      return {
        currency,
        totalDepositsMinor: f('DEPOSIT'),
        totalWithdrawalsMinor: f('WITHDRAWAL_PAYOUT'),
        availableMinor: b('AVAILABLE'),
        reservedMinor: b('RESERVED'),
        pendingEarningsMinor: b('PENDING_EARNINGS'),
        approvedEarningsMinor: b('APPROVED_EARNINGS'),
        withdrawalHoldMinor: b('WITHDRAWAL_HOLD'),
        totalSpendMinor: f('BUDGET_SPEND'),
        totalPayoutsMinor: f('EARNING_APPROVE'),
        // What users hold with the platform in this currency.
        netPositionMinor: b('AVAILABLE') + b('RESERVED') + b('APPROVED_EARNINGS') + b('WITHDRAWAL_HOLD'),
      };
    });
  }

  // ───────────── deposits ─────────────

  async createDeposit(a: Actor, input: { amountMinor: string; currency: string; method: 'bank_transfer' }, idempotencyKey: string) {
    this.rbac.require(a, 'finance.deposit');
    const instructions = await this.settings.get(a.organizationId, 'finance.bank_instructions');
    if (input.method === 'bank_transfer' && !instructions) {
      throw Errors.custom('INTEGRATION_NOT_CONFIGURED', 503, 'Deposits are not available yet: the organization has not configured payment details');
    }
    await this.assertCurrency(input.currency);
    const id = newId('deposit');
    const reference = `VYRA-${id.slice(-8).toUpperCase()}`;
    const d = await this.prisma.$transaction(async (tx) => {
      await this.ledger.ensureWallet(tx, a.organizationId, a.membershipId);
      const row = await tx.deposit.create({
        data: {
          id, organizationId: a.organizationId, membershipId: a.membershipId, amountMinor: big(input.amountMinor), currency: input.currency,
          status: 'AWAITING_PAYMENT', providerReference: reference, idempotencyKey, paymentInstructions: { method: 'bank_transfer', ...instructions, reference },
        },
      });
      await this.audit.record({ action: 'deposit.create', resourceType: 'deposit', resourceId: id, after: { amountMinor: input.amountMinor, currency: input.currency } }, tx);
      return row;
    });
    this.events.emit({ type: 'deposit.created', organizationId: a.organizationId, payload: { depositId: id, membershipId: a.membershipId } });
    return d;
  }

  async listDeposits(a: Actor, status?: string) {
    const visible = await this.policy.membershipFilter(a, 'finance.read');
    return this.prisma.deposit.findMany({ where: { organizationId: a.organizationId, ...(visible ? { membershipId: visible } : {}), ...(status ? { status: status as never } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  async getDeposit(a: Actor, id: string) {
    const d = await this.prisma.deposit.findFirst({ where: { id } });
    if (!d) throw Errors.notFound('Deposit');
    await this.policy.assertMembershipAccess(a, 'finance.read', { membershipId: d.membershipId, organizationId: d.organizationId }, 'Deposit');
    return d;
  }

  async cancelDeposit(a: Actor, id: string) {
    const d = await this.getDeposit(a, id);
    if (d.membershipId !== a.membershipId) throw Errors.forbidden('Only the requester can cancel a deposit');
    if (!['CREATED', 'AWAITING_PAYMENT'].includes(d.status)) throw Errors.custom('DEPOSIT_NOT_CANCELLABLE', 409, `A ${d.status} deposit cannot be cancelled`);
    const n = await this.prisma.deposit.updateMany({ where: { id, status: d.status }, data: { status: 'CANCELLED' } });
    if (!n.count) throw Errors.custom('VERSION_CONFLICT', 409, 'The deposit changed meanwhile');
    await this.audit.record({ action: 'deposit.cancel', resourceType: 'deposit', resourceId: id });
    return this.getDeposit(a, id);
  }

  /**
   * Finance confirms that a bank transfer arrived. Always four-eyes: the first finance manager records
   * the bank reference, a second one approves, and only then is the ledger credited.
   */
  async requestDepositConfirmation(a: Actor, id: string, bankReference: string) {
    const d = await this.prisma.deposit.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!d) throw Errors.notFound('Deposit');
    await this.policy.assertMembershipAccess(a, 'finance.approve', { membershipId: d.membershipId, organizationId: d.organizationId }, 'Deposit');
    if (d.membershipId === a.membershipId) throw Errors.forbidden('You cannot confirm your own deposit');
    if (!['AWAITING_PAYMENT', 'PROCESSING'].includes(d.status)) throw Errors.custom('DEPOSIT_NOT_CONFIRMABLE', 409, `A ${d.status} deposit cannot be confirmed`);
    return this.prisma.$transaction(async (tx) => {
      await tx.deposit.update({ where: { id }, data: { status: 'PROCESSING' } });
      return this.approvals.request(tx, a, { action: 'deposit.confirm', resourceType: 'deposit', resourceId: id, payload: { reference: bankReference, amountMinor: d.amountMinor, currency: d.currency }, requiredPermission: 'finance.approve.second' });
    });
  }

  private async completeDeposit(tx: Tx, id: string, approver: Actor, reference: string) {
    const d = await tx.deposit.findUniqueOrThrow({ where: { id } });
    if (d.status !== 'PROCESSING') throw Errors.custom('DEPOSIT_NOT_CONFIRMABLE', 409, `A ${d.status} deposit cannot be completed`);
    const w = await this.ledger.ensureWallet(tx, d.organizationId, d.membershipId);
    const r = await this.ledger.post(tx, {
      organizationId: d.organizationId, type: 'DEPOSIT', idempotencyKey: `deposit:${d.id}:complete`, description: `Deposit ${d.providerReference}`,
      membershipId: d.membershipId, depositId: d.id, reference, actorId: approver.membershipId,
      legs: [
        { account: { type: 'PLATFORM_CASH', currency: d.currency }, direction: 'D', amountMinor: d.amountMinor },
        { account: { type: 'AVAILABLE', currency: d.currency, walletId: w.id }, direction: 'C', amountMinor: d.amountMinor },
      ],
    });
    await tx.deposit.update({ where: { id }, data: { status: 'COMPLETED', completedAt: new Date(), ledgerTxId: r.transaction.id } });
    this.events.emit({ type: 'deposit.completed', organizationId: d.organizationId, payload: { depositId: id, membershipId: d.membershipId, amountMinor: d.amountMinor.toString(), currency: d.currency } });
    return { depositId: id, ledgerTxId: r.transaction.id };
  }

  async failDeposit(a: Actor, id: string, reason: string) {
    const d = await this.prisma.deposit.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!d) throw Errors.notFound('Deposit');
    await this.policy.assertMembershipAccess(a, 'finance.approve', { membershipId: d.membershipId, organizationId: d.organizationId }, 'Deposit');
    if (!['AWAITING_PAYMENT', 'PROCESSING'].includes(d.status)) throw Errors.custom('DEPOSIT_NOT_CONFIRMABLE', 409, `A ${d.status} deposit cannot be failed`);
    await this.prisma.$transaction(async (tx) => {
      await tx.deposit.update({ where: { id }, data: { status: 'FAILED', failureReason: reason } });
      await tx.approvalRequest.updateMany({ where: { resourceId: id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      await this.audit.record({ action: 'deposit.fail', resourceType: 'deposit', resourceId: id, metadata: { reason } }, tx);
    });
    return this.getDeposit(a, id);
  }

  // ───────────── withdrawals ─────────────

  async requestWithdrawal(a: Actor, input: { amountMinor: string; currency: string; paymentMethod: string; destination: Record<string, string> }, idempotencyKey: string) {
    this.rbac.require(a, 'finance.withdraw');
    this.rbac.requireRecentAuth(a); // high-risk: needs a fresh login or step-up
    const amount = big(input.amountMinor);
    const methods = await this.settings.get(a.organizationId, 'finance.withdrawal_methods');
    if (!methods.includes(input.paymentMethod)) throw Errors.validation({ paymentMethod: `Allowed methods: ${methods.join(', ')}` });
    const min = BigInt((await this.settings.get(a.organizationId, 'finance.min_withdrawal'))[input.currency] ?? 0);
    if (amount < min) throw Errors.custom('BELOW_MINIMUM', 400, `Minimum withdrawal is ${min} minor units of ${input.currency}`);
    const id = newId('withdrawal');
    const w = await this.prisma.$transaction(async (tx) => {
      const wallet = await this.ledger.ensureWallet(tx, a.organizationId, a.membershipId);
      const hold = await this.ledger.post(tx, {
        organizationId: a.organizationId, type: 'WITHDRAWAL_HOLD', idempotencyKey: `withdrawal:${id}:hold`, description: 'Funds held for withdrawal',
        membershipId: a.membershipId, withdrawalId: id, actorId: a.membershipId,
        legs: [
          { account: { type: 'AVAILABLE', currency: input.currency, walletId: wallet.id }, direction: 'D', amountMinor: amount },
          { account: { type: 'WITHDRAWAL_HOLD', currency: input.currency, walletId: wallet.id }, direction: 'C', amountMinor: amount },
        ],
      });
      const row = await tx.withdrawal.create({
        data: {
          id, organizationId: a.organizationId, membershipId: a.membershipId, amountMinor: amount, currency: input.currency, paymentMethod: input.paymentMethod,
          // Payout destination is sensitive: stored encrypted, shown masked.
          destination: { enc: encrypt(JSON.stringify(input.destination)), masked: mask(input.destination) },
          status: 'REQUESTED', holdTxId: hold.transaction.id, idempotencyKey,
        },
      });
      await this.withdrawalEvent(tx, id, null, 'REQUESTED', a.membershipId);
      await this.audit.record({ action: 'withdrawal.request', resourceType: 'withdrawal', resourceId: id, after: { amountMinor: input.amountMinor, currency: input.currency, paymentMethod: input.paymentMethod } }, tx);
      return row;
    });
    this.events.emit({ type: 'withdrawal.requested', organizationId: a.organizationId, payload: { withdrawalId: id, membershipId: a.membershipId, amountMinor: input.amountMinor, currency: input.currency } });
    return this.presentWithdrawal(w);
  }

  async listWithdrawals(a: Actor, status?: string) {
    const visible = await this.policy.membershipFilter(a, 'finance.read');
    const rows = await this.prisma.withdrawal.findMany({ where: { organizationId: a.organizationId, ...(visible ? { membershipId: visible } : {}), ...(status ? { status: { in: status.split(',') as WithdrawalStatus[] } } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map((r) => this.presentWithdrawal(r));
  }

  async getWithdrawal(a: Actor, id: string) {
    const w = await this.loadWithdrawal(a, id, 'finance.read');
    const history = await this.prisma.withdrawalEvent.findMany({ where: { withdrawalId: id }, orderBy: { createdAt: 'asc' } });
    return { ...this.presentWithdrawal(w), history };
  }

  async cancelWithdrawal(a: Actor, id: string) {
    const w = await this.loadWithdrawal(a, id, 'finance.read');
    if (w.membershipId !== a.membershipId) throw Errors.forbidden('Only the requester can cancel a withdrawal');
    if (!['REQUESTED', 'UNDER_REVIEW'].includes(w.status)) throw Errors.custom('WITHDRAWAL_NOT_CANCELLABLE', 409, `A ${w.status} withdrawal cannot be cancelled`);
    await this.releaseHold(w, 'CANCELLED', a, 'Cancelled by requester');
    return this.getWithdrawal(a, id);
  }

  async reviewWithdrawal(a: Actor, id: string) {
    const w = await this.loadWithdrawal(a, id, 'finance.approve');
    this.notOwn(a, w.membershipId);
    await this.move(id, ['REQUESTED'], 'UNDER_REVIEW', a, undefined, { assignedToId: a.membershipId });
    return this.getWithdrawal(a, id);
  }

  /** Below the threshold one approval suffices; at or above it a second person must confirm. */
  async approveWithdrawal(a: Actor, id: string) {
    const w = await this.loadWithdrawal(a, id, 'finance.approve');
    this.notOwn(a, w.membershipId);
    if (!['REQUESTED', 'UNDER_REVIEW'].includes(w.status)) throw Errors.custom('WITHDRAWAL_INVALID_TRANSITION', 409, `A ${w.status} withdrawal cannot be approved`);
    const threshold = BigInt((await this.settings.get(a.organizationId, 'finance.four_eyes_threshold'))[w.currency] ?? 0);
    if (w.amountMinor >= threshold) {
      const req = await this.prisma.$transaction(async (tx) => {
        const r = await this.approvals.request(tx, a, { action: 'withdrawal.approve', resourceType: 'withdrawal', resourceId: id, payload: { amountMinor: w.amountMinor, currency: w.currency }, requiredPermission: 'finance.approve.second' });
        await tx.withdrawal.update({ where: { id }, data: { approvalRequestId: r.id, status: 'UNDER_REVIEW', assignedToId: w.assignedToId ?? a.membershipId } });
        if (w.status !== 'UNDER_REVIEW') await this.withdrawalEvent(tx, id, w.status, 'UNDER_REVIEW', a.membershipId, 'First approval; awaiting second approver');
        return r;
      });
      return { status: 'SECOND_APPROVAL_REQUIRED', approvalRequestId: req.id };
    }
    await this.prisma.$transaction((tx) => this.markWithdrawalApproved(tx, id, a));
    return this.getWithdrawal(a, id);
  }

  private async markWithdrawalApproved(tx: Tx, id: string, approver: Actor) {
    const w = await tx.withdrawal.findUniqueOrThrow({ where: { id } });
    if (approver.membershipId === w.membershipId) throw Errors.forbidden('You cannot approve your own withdrawal');
    const n = await tx.withdrawal.updateMany({ where: { id, status: { in: ['REQUESTED', 'UNDER_REVIEW'] } }, data: { status: 'APPROVED' } });
    if (!n.count) throw Errors.custom('WITHDRAWAL_INVALID_TRANSITION', 409, 'The withdrawal is no longer awaiting approval');
    await this.withdrawalEvent(tx, id, w.status, 'APPROVED', approver.membershipId);
    await this.audit.record({ action: 'withdrawal.approve', resourceType: 'withdrawal', resourceId: id }, tx);
    return { withdrawalId: id, status: 'APPROVED' };
  }

  async rejectWithdrawal(a: Actor, id: string, reason: string) {
    const w = await this.loadWithdrawal(a, id, 'finance.approve');
    this.notOwn(a, w.membershipId);
    if (!['REQUESTED', 'UNDER_REVIEW', 'APPROVED'].includes(w.status)) throw Errors.custom('WITHDRAWAL_INVALID_TRANSITION', 409, `A ${w.status} withdrawal cannot be rejected`);
    await this.releaseHold(w, 'REJECTED', a, reason);
    return this.getWithdrawal(a, id);
  }

  async markWithdrawalProcessing(a: Actor, id: string) {
    const w = await this.loadWithdrawal(a, id, 'finance.payout');
    this.notOwn(a, w.membershipId);
    await this.move(id, ['APPROVED'], 'PROCESSING', a);
    return this.getWithdrawal(a, id);
  }

  async markWithdrawalPaid(a: Actor, id: string, providerReference: string) {
    const w = await this.loadWithdrawal(a, id, 'finance.payout');
    this.notOwn(a, w.membershipId);
    if (!['APPROVED', 'PROCESSING'].includes(w.status)) throw Errors.custom('WITHDRAWAL_INVALID_TRANSITION', 409, `A ${w.status} withdrawal cannot be marked paid`);
    await this.prisma.$transaction(async (tx) => {
      const n = await tx.withdrawal.updateMany({ where: { id, status: w.status }, data: { status: 'PAID', paidAt: new Date(), providerReference } });
      if (!n.count) throw Errors.custom('VERSION_CONFLICT', 409, 'The withdrawal changed meanwhile');
      const wallet = await this.ledger.ensureWallet(tx, w.organizationId, w.membershipId);
      const r = await this.ledger.post(tx, {
        organizationId: w.organizationId, type: 'WITHDRAWAL_PAYOUT', idempotencyKey: `withdrawal:${id}:payout`, description: 'Withdrawal paid out',
        membershipId: w.membershipId, withdrawalId: id, reference: providerReference, actorId: a.membershipId,
        legs: [
          { account: { type: 'WITHDRAWAL_HOLD', currency: w.currency, walletId: wallet.id }, direction: 'D', amountMinor: w.amountMinor },
          { account: { type: 'PLATFORM_CASH', currency: w.currency }, direction: 'C', amountMinor: w.amountMinor },
        ],
      });
      await tx.withdrawal.update({ where: { id }, data: { payoutTxId: r.transaction.id } });
      await this.withdrawalEvent(tx, id, w.status, 'PAID', a.membershipId, `Reference ${providerReference}`);
      await this.audit.record({ action: 'withdrawal.paid', resourceType: 'withdrawal', resourceId: id, metadata: { providerReference } }, tx);
    });
    this.events.emit({ type: 'withdrawal.paid', organizationId: w.organizationId, payload: { withdrawalId: id, membershipId: w.membershipId } });
    return this.getWithdrawal(a, id);
  }

  private async releaseHold(w: { id: string; organizationId: string; membershipId: string; status: WithdrawalStatus; holdTxId: string | null }, to: 'REJECTED' | 'CANCELLED', a: Actor, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const n = await tx.withdrawal.updateMany({ where: { id: w.id, status: w.status }, data: { status: to, rejectionReason: reason } });
      if (!n.count) throw Errors.custom('VERSION_CONFLICT', 409, 'The withdrawal changed meanwhile');
      if (w.holdTxId) await this.ledger.reverse(tx, w.organizationId, w.holdTxId, `withdrawal:${w.id}:release`, `Withdrawal ${to.toLowerCase()}: funds returned`, a.membershipId);
      await tx.approvalRequest.updateMany({ where: { resourceId: w.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      await this.withdrawalEvent(tx, w.id, w.status, to, a.membershipId, reason);
      await this.audit.record({ action: `withdrawal.${to.toLowerCase()}`, resourceType: 'withdrawal', resourceId: w.id, metadata: { reason } }, tx);
    });
    this.events.emit({ type: `withdrawal.${to.toLowerCase()}`, organizationId: w.organizationId, payload: { withdrawalId: w.id, membershipId: w.membershipId, reason } });
  }

  private async move(id: string, from: WithdrawalStatus[], to: WithdrawalStatus, a: Actor, reason?: string, extra: Prisma.WithdrawalUpdateManyMutationInput = {}) {
    await this.prisma.$transaction(async (tx) => {
      const cur = await tx.withdrawal.findUniqueOrThrow({ where: { id } });
      const n = await tx.withdrawal.updateMany({ where: { id, status: { in: from } }, data: { status: to, ...extra } });
      if (!n.count) throw Errors.custom('WITHDRAWAL_INVALID_TRANSITION', 409, `A ${cur.status} withdrawal cannot move to ${to}`);
      await this.withdrawalEvent(tx, id, cur.status, to, a.membershipId, reason);
      await this.audit.record({ action: `withdrawal.${to.toLowerCase()}`, resourceType: 'withdrawal', resourceId: id, before: { status: cur.status }, after: { status: to } }, tx);
    });
  }

  private async withdrawalEvent(tx: Tx, withdrawalId: string, from: WithdrawalStatus | null, to: WithdrawalStatus, actorId: string, reason?: string) {
    await tx.withdrawalEvent.create({ data: { id: newId('withdrawalEvent'), withdrawalId, fromStatus: from, toStatus: to, actorId, reason: reason ?? null } });
  }

  private async loadWithdrawal(a: Actor, id: string, permission: 'finance.read' | 'finance.approve' | 'finance.payout') {
    const w = await this.prisma.withdrawal.findUnique({ where: { id } });
    if (!w) throw Errors.notFound('Withdrawal');
    await this.policy.assertMembershipAccess(a, permission, { membershipId: w.membershipId, organizationId: w.organizationId }, 'Withdrawal');
    return w;
  }

  private presentWithdrawal(w: { id: string; membershipId: string; amountMinor: bigint; feeMinor: bigint; currency: string; paymentMethod: string; destination: unknown; status: string; assignedToId: string | null; approvalRequestId: string | null; providerReference: string | null; rejectionReason: string | null; createdAt: Date; paidAt: Date | null }) {
    return {
      id: w.id, membershipId: w.membershipId, amountMinor: w.amountMinor, feeMinor: w.feeMinor, currency: w.currency, paymentMethod: w.paymentMethod,
      destination: (w.destination as { masked?: unknown })?.masked ?? null, status: w.status, assignedToId: w.assignedToId, approvalRequestId: w.approvalRequestId,
      providerReference: w.providerReference, rejectionReason: w.rejectionReason, createdAt: w.createdAt, paidAt: w.paidAt,
    };
  }

  // ───────────── adjustments & refunds (always four-eyes) ─────────────

  async requestAdjustment(a: Actor, input: { membershipId: string; amountMinor: string; currency: string; reason: string }) {
    const m = await this.prisma.membership.findUnique({ where: { id: input.membershipId } });
    if (!m) throw Errors.notFound('User');
    await this.policy.assertMembershipAccess(a, 'finance.adjust', { membershipId: m.id, organizationId: m.organizationId }, 'User');
    this.notOwn(a, m.id);
    const amount = BigInt(input.amountMinor);
    if (amount === 0n) throw Errors.validation({ amountMinor: 'Must not be zero' });
    await this.assertCurrency(input.currency);
    const id = newId('adjustment');
    return this.prisma.$transaction(async (tx) => {
      await tx.financialAdjustment.create({ data: { id, organizationId: a.organizationId, membershipId: m.id, amountMinor: amount, currency: input.currency, accountType: 'AVAILABLE', reason: input.reason, createdById: a.membershipId } });
      const r = await this.approvals.request(tx, a, { action: 'adjustment.create', resourceType: 'financial_adjustment', resourceId: id, payload: { membershipId: m.id, amountMinor: amount, currency: input.currency, reason: input.reason }, requiredPermission: 'finance.adjust' });
      await tx.financialAdjustment.update({ where: { id }, data: { approvalRequestId: r.id } });
      return { adjustmentId: id, status: 'SECOND_APPROVAL_REQUIRED', approvalRequestId: r.id };
    });
  }

  private async executeAdjustment(tx: Tx, id: string, approver: Actor) {
    const adj = await tx.financialAdjustment.findUniqueOrThrow({ where: { id } });
    if (adj.ledgerTxId) return { adjustmentId: id, ledgerTxId: adj.ledgerTxId };
    if (approver.membershipId === adj.membershipId) throw Errors.forbidden('You cannot approve an adjustment to your own wallet');
    const wallet = await this.ledger.ensureWallet(tx, adj.organizationId, adj.membershipId);
    const credit = adj.amountMinor > 0n;
    const amt = credit ? adj.amountMinor : -adj.amountMinor;
    const r = await this.ledger.post(tx, {
      organizationId: adj.organizationId, type: 'ADJUSTMENT', idempotencyKey: `adjustment:${id}`, description: `Manual adjustment: ${adj.reason}`,
      membershipId: adj.membershipId, actorId: approver.membershipId, reference: id,
      legs: [
        { account: { type: 'ADJUSTMENTS', currency: adj.currency }, direction: credit ? 'D' : 'C', amountMinor: amt },
        { account: { type: 'AVAILABLE', currency: adj.currency, walletId: wallet.id }, direction: credit ? 'C' : 'D', amountMinor: amt },
      ],
    });
    await tx.financialAdjustment.update({ where: { id }, data: { ledgerTxId: r.transaction.id } });
    return { adjustmentId: id, ledgerTxId: r.transaction.id };
  }

  async requestRefund(a: Actor, depositId: string, input: { amountMinor: string; reason: string }) {
    const d = await this.prisma.deposit.findFirst({ where: { id: depositId, organizationId: a.organizationId } });
    if (!d) throw Errors.notFound('Deposit');
    await this.policy.assertMembershipAccess(a, 'finance.adjust', { membershipId: d.membershipId, organizationId: d.organizationId }, 'Deposit');
    if (d.status !== 'COMPLETED') throw Errors.custom('DEPOSIT_NOT_REFUNDABLE', 409, 'Only completed deposits can be refunded');
    const refunded = await this.prisma.refund.aggregate({ where: { depositId, status: { in: ['requested', 'completed'] } }, _sum: { amountMinor: true } });
    const amount = BigInt(input.amountMinor);
    if (amount <= 0n || amount + (refunded._sum.amountMinor ?? 0n) > d.amountMinor) throw Errors.custom('REFUND_EXCEEDS_DEPOSIT', 409, 'Refund exceeds the deposited amount');
    const id = newId('refund');
    return this.prisma.$transaction(async (tx) => {
      await tx.refund.create({ data: { id, organizationId: a.organizationId, depositId, amountMinor: amount, currency: d.currency, status: 'requested', reason: input.reason } });
      const r = await this.approvals.request(tx, a, { action: 'refund.create', resourceType: 'refund', resourceId: id, payload: { depositId, amountMinor: amount, currency: d.currency, reason: input.reason }, requiredPermission: 'finance.adjust' });
      return { refundId: id, status: 'SECOND_APPROVAL_REQUIRED', approvalRequestId: r.id };
    });
  }

  private async executeRefund(tx: Tx, id: string, approver: Actor) {
    const rf = await tx.refund.findUniqueOrThrow({ where: { id } });
    const d = await tx.deposit.findUniqueOrThrow({ where: { id: rf.depositId } });
    const wallet = await this.ledger.ensureWallet(tx, d.organizationId, d.membershipId);
    const r = await this.ledger.post(tx, {
      organizationId: d.organizationId, type: 'REFUND', idempotencyKey: `refund:${id}`, description: `Refund of deposit ${d.providerReference}: ${rf.reason}`,
      membershipId: d.membershipId, depositId: d.id, actorId: approver.membershipId, reference: id,
      legs: [
        { account: { type: 'AVAILABLE', currency: d.currency, walletId: wallet.id }, direction: 'D', amountMinor: rf.amountMinor },
        { account: { type: 'PLATFORM_CASH', currency: d.currency }, direction: 'C', amountMinor: rf.amountMinor },
      ],
    });
    await tx.refund.update({ where: { id }, data: { status: 'completed', ledgerTxId: r.transaction.id } });
    const total = await tx.refund.aggregate({ where: { depositId: d.id, status: 'completed' }, _sum: { amountMinor: true } });
    if ((total._sum.amountMinor ?? 0n) >= d.amountMinor) await tx.deposit.update({ where: { id: d.id }, data: { status: 'REFUNDED' } });
    return { refundId: id, ledgerTxId: r.transaction.id };
  }

  // ───────────── campaign spend & settlements ─────────────

  /** Recognise ad spend against a campaign's reserved budget (manual entry until ad-platform imports are connected). */
  async recordSpend(a: Actor, campaignId: string, input: { amountMinor: string; date: string; note?: string }, idempotencyKey: string) {
    const c = await this.prisma.campaign.findUnique({ where: { id: campaignId }, include: { budget: true } });
    if (!c || !c.budget) throw Errors.notFound('Campaign');
    await this.policy.assertMembershipAccess(a, 'finance.adjust', { membershipId: c.ownerMembershipId, organizationId: c.organizationId }, 'Campaign');
    if (!['ACTIVE', 'PAUSED', 'COMPLETED'].includes(c.status)) throw Errors.custom('CAMPAIGN_NOT_SPENDING', 409, 'Spend can only be recorded for running or completed campaigns');
    const amount = BigInt(input.amountMinor);
    if (amount > c.budget.reservedMinor) throw Errors.custom('SPEND_EXCEEDS_RESERVATION', 409, 'Spend exceeds the reserved budget', { reservedMinor: c.budget.reservedMinor.toString() });
    const result = await this.prisma.$transaction(async (tx) => {
      const wallet = await this.ledger.ensureWallet(tx, c.organizationId, c.ownerMembershipId);
      const r = await this.ledger.post(tx, {
        organizationId: c.organizationId, type: 'BUDGET_SPEND', idempotencyKey: `spend:${campaignId}:${idempotencyKey}`, description: `Ad spend ${input.date}${input.note ? ` (${input.note})` : ''}`,
        membershipId: c.ownerMembershipId, campaignId, actorId: a.membershipId, reference: input.date,
        legs: [
          { account: { type: 'RESERVED', currency: c.budget!.currency, walletId: wallet.id }, direction: 'D', amountMinor: amount },
          { account: { type: 'ADVERTISING_SPEND', currency: c.budget!.currency }, direction: 'C', amountMinor: amount },
        ],
      });
      if (!r.replayed) {
        const n = await tx.campaignBudget.updateMany({ where: { campaignId, reservedMinor: { gte: amount } }, data: { reservedMinor: { decrement: amount }, spentMinor: { increment: amount } } });
        if (!n.count) throw Errors.custom('SPEND_EXCEEDS_RESERVATION', 409, 'Spend exceeds the reserved budget');
        await tx.trackingEvent.create({ data: { id: newId('trackingEvent'), organizationId: c.organizationId, campaignId, kind: 'spend_import', payload: { amountMinor: amount.toString(), currency: c.budget!.currency, source: 'manual', note: input.note ?? null }, occurredAt: new Date(input.date) } });
        await this.stats.bump(tx, { organizationId: c.organizationId, date: new Date(input.date), campaignId, offerId: c.offerId, ownerMembershipId: c.ownerMembershipId, trafficSourceId: c.trafficSourceId, currency: c.budget!.currency }, { spendMinor: amount });
        await this.audit.record({ action: 'campaign.spend_recorded', resourceType: 'campaign', resourceId: campaignId, metadata: { amountMinor: amount.toString(), date: input.date } }, tx);
      }
      return r;
    });
    const b = await this.prisma.campaignBudget.findUniqueOrThrow({ where: { campaignId } });
    const remaining = b.totalBudgetMinor - b.spentMinor;
    if (remaining * 10_000n <= b.totalBudgetMinor * BigInt(b.lowBudgetAlertBp)) {
      this.events.emit({ type: 'campaign.low_budget', organizationId: c.organizationId, payload: { campaignId, remainingMinor: remaining.toString(), currency: b.currency, ownerMembershipId: c.ownerMembershipId } });
    }
    return { ledgerTxId: result.transaction.id, replayed: result.replayed, budget: { reservedMinor: b.reservedMinor, spentMinor: b.spentMinor, remainingMinor: remaining } };
  }

  /** Move approved earnings to the available balance (spec 7.3 settlements). */
  async settle(a: Actor, input: { membershipId: string; currency: string; periodStart: string; periodEnd: string }) {
    const m = await this.prisma.membership.findUnique({ where: { id: input.membershipId } });
    if (!m) throw Errors.notFound('User');
    await this.policy.assertMembershipAccess(a, 'finance.settle', { membershipId: m.id, organizationId: m.organizationId }, 'User');
    this.notOwn(a, m.id);
    return this.prisma.$transaction(async (tx) => {
      const wallet = await this.ledger.ensureWallet(tx, m.organizationId, m.id);
      const acc = await tx.ledgerAccount.findFirst({ where: { walletId: wallet.id, type: 'APPROVED_EARNINGS', currency: input.currency } });
      const amount = acc?.balanceMinor ?? 0n;
      if (amount <= 0n) throw Errors.custom('NOTHING_TO_SETTLE', 409, 'There are no approved earnings to settle');
      const id = newId('settlement');
      const r = await this.ledger.post(tx, {
        organizationId: m.organizationId, type: 'SETTLEMENT', idempotencyKey: `settlement:${m.id}:${input.currency}:${input.periodStart}:${input.periodEnd}`,
        description: `Settlement ${input.periodStart}–${input.periodEnd}`, membershipId: m.id, actorId: a.membershipId, reference: id,
        legs: [
          { account: { type: 'APPROVED_EARNINGS', currency: input.currency, walletId: wallet.id }, direction: 'D', amountMinor: amount },
          { account: { type: 'AVAILABLE', currency: input.currency, walletId: wallet.id }, direction: 'C', amountMinor: amount },
        ],
      });
      if (r.replayed) throw Errors.custom('ALREADY_SETTLED', 409, 'This period was already settled');
      const s = await tx.settlement.create({ data: { id, organizationId: m.organizationId, membershipId: m.id, periodStart: new Date(input.periodStart), periodEnd: new Date(input.periodEnd), amountMinor: amount, currency: input.currency, status: 'posted', ledgerTxId: r.transaction.id, createdById: a.membershipId } });
      await this.audit.record({ action: 'finance.settlement', resourceType: 'settlement', resourceId: id, after: { amountMinor: amount.toString(), currency: input.currency } }, tx);
      return s;
    });
  }

  async settlements(a: Actor) {
    const visible = await this.policy.membershipFilter(a, 'finance.read');
    return this.prisma.settlement.findMany({ where: { organizationId: a.organizationId, ...(visible ? { membershipId: visible } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  private notOwn(a: Actor, membershipId: string) {
    if (a.membershipId === membershipId) throw Errors.forbidden('You cannot process financial operations on your own account');
  }

  private async assertCurrency(code: string) {
    if (!(await this.prisma.currency.findFirst({ where: { code, isEnabled: true } }))) throw Errors.validation({ currency: 'Currency is not enabled' });
  }
}

function mask(d: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.length <= 4 ? '••••' : `${'•'.repeat(Math.min(8, v.length - 4))}${v.slice(-4)}`]));
}
