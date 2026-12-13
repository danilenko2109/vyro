import { Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { currencyCode, positiveMinorAmount, reason } from '@vyra/shared';
import { ZBody, ZQuery } from '../../common/http.js';
import { Idempotent } from '../../common/idempotency.js';
import { SettingsService } from '../../common/settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentActor, RequirePermission } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { FinanceService } from './finance.service.js';
import { ApprovalsService } from './approvals.service.js';
import { ReconciliationService } from './reconciliation.service.js';

const DepositDto = z.object({ amountMinor: positiveMinorAmount, currency: currencyCode, method: z.literal('bank_transfer') }).strict();
const ConfirmDto = z.object({ bankReference: z.string().trim().min(3).max(120) }).strict();
const ReasonDto = z.object({ reason }).strict();
const OptReasonDto = z.object({ reason: reason.optional() }).strict();
const WithdrawalDto = z.object({ amountMinor: positiveMinorAmount, currency: currencyCode, paymentMethod: z.string().max(40), destination: z.record(z.string().max(40), z.string().trim().min(1).max(200)).refine((d) => Object.keys(d).length > 0 && Object.keys(d).length <= 10, 'Destination is required') }).strict();
const PaidDto = z.object({ providerReference: z.string().trim().min(3).max(120) }).strict();
const AdjustmentDto = z.object({ membershipId: z.string().max(64), amountMinor: z.string().regex(/^-?\d{1,18}$/), currency: currencyCode, reason }).strict();
const RefundDto = z.object({ amountMinor: positiveMinorAmount, reason }).strict();
const SpendDto = z.object({ amountMinor: positiveMinorAmount, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().max(500).optional() }).strict();
const SettleDto = z.object({ membershipId: z.string().max(64), currency: currencyCode, periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
const LedgerQ = z.object({ membershipId: z.string().max(64).optional(), campaignId: z.string().max(64).optional(), type: z.string().max(40).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(), limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().max(200).optional() }).strict();
const ReconDto = z.object({
  kind: z.enum(['ledger_integrity', 'campaign_reservations', 'payment_provider']),
  periodStart: z.string().optional(), periodEnd: z.string().optional(),
  statement: z.array(z.object({ reference: z.string().max(120), amountMinor: positiveMinorAmount, currency: currencyCode, direction: z.enum(['in', 'out']) }).strict()).max(10_000).optional(),
}).strict();
const ReconItemDto = z.object({ status: z.enum(['INVESTIGATING', 'RESOLVED', 'ACCEPTED']), resolution: z.string().max(2000).optional() }).strict();
const BankDto = z.object({ beneficiary: z.string().min(2).max(140), iban: z.string().min(8).max(40), bic: z.string().max(20).optional(), bankName: z.string().max(140).optional(), referenceHint: z.string().max(200).optional() }).strict();

@ApiTags('finance')
@Controller()
export class FinanceController {
  constructor(
    private readonly finance: FinanceService,
    private readonly approvals: ApprovalsService,
    private readonly recon: ReconciliationService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  @Get('wallets/me') @RequirePermission('finance.read')
  myWallet(@CurrentActor() a: Actor) { return this.finance.wallet(a, a.membershipId); }

  @Get('wallets/:membershipId') @RequirePermission('finance.read')
  wallet(@CurrentActor() a: Actor, @Param('membershipId') id: string) { return this.finance.wallet(a, id); }

  @Get('finance/ledger') @RequirePermission('finance.read')
  ledger(@CurrentActor() a: Actor, @ZQuery(LedgerQ) q: z.infer<typeof LedgerQ>) { return this.finance.ledgerList(a, q); }

  @Get('finance/summary') @RequirePermission('finance.read')
  summary(@CurrentActor() a: Actor) { return this.finance.summary(a); }

  // deposits
  @Post('deposits') @Idempotent() @RequirePermission('finance.deposit')
  createDeposit(@CurrentActor() a: Actor, @ZBody(DepositDto) b: z.infer<typeof DepositDto>, @Headers('idempotency-key') key: string) { return this.finance.createDeposit(a, b, key); }

  @Get('deposits') @RequirePermission('finance.read')
  deposits(@CurrentActor() a: Actor, @Query('status') status?: string) { return this.finance.listDeposits(a, status); }

  @Get('deposits/:id') @RequirePermission('finance.read')
  deposit(@CurrentActor() a: Actor, @Param('id') id: string) { return this.finance.getDeposit(a, id); }

  @Post('deposits/:id/cancel') @HttpCode(200) @RequirePermission('finance.deposit')
  cancelDeposit(@CurrentActor() a: Actor, @Param('id') id: string) { return this.finance.cancelDeposit(a, id); }

  @Post('deposits/:id/confirm-manual') @HttpCode(202) @RequirePermission('finance.approve')
  confirmDeposit(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(ConfirmDto) b: z.infer<typeof ConfirmDto>) { return this.finance.requestDepositConfirmation(a, id, b.bankReference); }

  @Post('deposits/:id/fail') @HttpCode(200) @RequirePermission('finance.approve')
  failDeposit(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(ReasonDto) b: z.infer<typeof ReasonDto>) { return this.finance.failDeposit(a, id, b.reason); }

  @Post('deposits/:id/refunds') @HttpCode(202) @Idempotent() @RequirePermission('finance.adjust')
  refund(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(RefundDto) b: z.infer<typeof RefundDto>) { return this.finance.requestRefund(a, id, b); }

  // withdrawals
  @Post('withdrawals') @Idempotent() @RequirePermission('finance.withdraw')
  requestWithdrawal(@CurrentActor() a: Actor, @ZBody(WithdrawalDto) b: z.infer<typeof WithdrawalDto>, @Headers('idempotency-key') key: string) { return this.finance.requestWithdrawal(a, b, key); }

  @Get('withdrawals') @RequirePermission('finance.read')
  withdrawals(@CurrentActor() a: Actor, @Query('status') status?: string) { return this.finance.listWithdrawals(a, status); }

  @Get('withdrawals/:id') @RequirePermission('finance.read')
  withdrawal(@CurrentActor() a: Actor, @Param('id') id: string) { return this.finance.getWithdrawal(a, id); }

  @Post('withdrawals/:id/cancel') @HttpCode(200) @RequirePermission('finance.withdraw')
  cancelWithdrawal(@CurrentActor() a: Actor, @Param('id') id: string) { return this.finance.cancelWithdrawal(a, id); }

  @Post('withdrawals/:id/review') @HttpCode(200) @RequirePermission('finance.approve')
  review(@CurrentActor() a: Actor, @Param('id') id: string) { return this.finance.reviewWithdrawal(a, id); }

  @Post('withdrawals/:id/approve') @HttpCode(200) @RequirePermission('finance.approve')
  approve(@CurrentActor() a: Actor, @Param('id') id: string) { return this.finance.approveWithdrawal(a, id); }

  @Post('withdrawals/:id/reject') @HttpCode(200) @RequirePermission('finance.approve')
  reject(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(ReasonDto) b: z.infer<typeof ReasonDto>) { return this.finance.rejectWithdrawal(a, id, b.reason); }

  @Post('withdrawals/:id/processing') @HttpCode(200) @RequirePermission('finance.payout')
  processing(@CurrentActor() a: Actor, @Param('id') id: string) { return this.finance.markWithdrawalProcessing(a, id); }

  @Post('withdrawals/:id/paid') @HttpCode(200) @RequirePermission('finance.payout')
  paid(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(PaidDto) b: z.infer<typeof PaidDto>) { return this.finance.markWithdrawalPaid(a, id, b.providerReference); }

  // adjustments, spend, settlements
  @Post('finance/adjustments') @HttpCode(202) @Idempotent() @RequirePermission('finance.adjust')
  adjust(@CurrentActor() a: Actor, @ZBody(AdjustmentDto) b: z.infer<typeof AdjustmentDto>) { return this.finance.requestAdjustment(a, b); }

  @Post('campaigns/:id/spend') @Idempotent() @RequirePermission('finance.adjust')
  spend(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(SpendDto) b: z.infer<typeof SpendDto>, @Headers('idempotency-key') key: string) { return this.finance.recordSpend(a, id, b, key); }

  @Post('finance/settlements') @Idempotent() @RequirePermission('finance.settle')
  settle(@CurrentActor() a: Actor, @ZBody(SettleDto) b: z.infer<typeof SettleDto>) { return this.finance.settle(a, b); }

  @Get('finance/settlements') @RequirePermission('finance.read')
  settlements(@CurrentActor() a: Actor) { return this.finance.settlements(a); }

  // four-eyes approvals
  @Get('approvals')
  approvalsList(@CurrentActor() a: Actor, @Query('status') status?: string) { return this.approvals.list(a, status && ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'].includes(status) ? status : 'PENDING'); }

  @Post('approvals/:id/approve') @HttpCode(200)
  approveRequest(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(OptReasonDto) b: z.infer<typeof OptReasonDto>) { return this.approvals.decide(a, id, 'APPROVED', b.reason); }

  @Post('approvals/:id/reject') @HttpCode(200)
  rejectRequest(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(ReasonDto) b: z.infer<typeof ReasonDto>) { return this.approvals.decide(a, id, 'REJECTED', b.reason); }

  // reconciliation
  @Get('finance/reconciliations') @RequirePermission('finance.reconcile')
  recons(@CurrentActor() a: Actor) { return this.recon.list(a); }

  @Post('finance/reconciliations') @RequirePermission('finance.reconcile')
  runRecon(@CurrentActor() a: Actor, @ZBody(ReconDto) b: z.infer<typeof ReconDto>) { return this.recon.run(a, a.organizationId, b.kind, b); }

  @Patch('finance/reconciliations/:id/items/:itemId') @RequirePermission('finance.reconcile')
  resolveItem(@CurrentActor() a: Actor, @Param('id') id: string, @Param('itemId') itemId: string, @ZBody(ReconItemDto) b: z.infer<typeof ReconItemDto>) { return this.recon.resolveItem(a, id, itemId, b); }

  // configuration of manual deposit details (organization-level)
  @Put('finance/settings/bank-instructions') @RequirePermission('settings.manage')
  async bank(@CurrentActor() a: Actor, @ZBody(BankDto) b: z.infer<typeof BankDto>) {
    await this.settings.set(a.organizationId, 'finance.bank_instructions', b, a.membershipId);
    await this.audit.record({ action: 'settings.bank_instructions', resourceType: 'setting', resourceId: 'finance.bank_instructions', after: { beneficiary: b.beneficiary, iban: `…${b.iban.slice(-4)}` } });
    return { saved: true };
  }
}
