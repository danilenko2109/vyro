import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { DomainEvents, type DomainEvent } from '../../common/events.js';
import { newId } from '../../common/ids.js';
import { formatMinor } from './format.js';
import type { NotificationCategory } from '../../generated/prisma/enums.js';

export interface NotifyInput { membershipId: string; category: NotificationCategory; type: string; title: string; body: string; link?: string; data?: Record<string, unknown>; priority?: number }

/** Notification type → human label, for the preferences screen. */
export const NOTIFICATION_TYPES: Record<string, { label: string; category: NotificationCategory }> = {
  'campaign.status': { label: 'Campaign status changes', category: 'CAMPAIGN' },
  'campaign.review': { label: 'Campaigns waiting for my review', category: 'CAMPAIGN' },
  'campaign.low_budget': { label: 'Low campaign budget', category: 'CAMPAIGN' },
  'finance.deposit': { label: 'Deposits', category: 'FINANCE' },
  'finance.withdrawal': { label: 'Withdrawals', category: 'FINANCE' },
  'conversion.status': { label: 'Conversion approvals and reversals', category: 'CONVERSION' },
  'offer.access': { label: 'Offer access decisions', category: 'CAMPAIGN' },
  'support.reply': { label: 'Replies to my support tickets', category: 'SUPPORT' },
  'support.ticket': { label: 'New messages in tickets I handle', category: 'SUPPORT' },
  'task.assigned': { label: 'Tasks assigned to me and reminders', category: 'TEAM' },
};

const CAMPAIGN_TITLES: Record<string, string> = {
  APPROVED: 'Campaign approved', REJECTED: 'Campaign rejected', DRAFT: 'Changes requested on your campaign', SCHEDULED: 'Campaign scheduled', ACTIVE: 'Campaign is live',
  PAUSED: 'Campaign paused', SUSPENDED: 'Campaign suspended', COMPLETED: 'Campaign completed', CANCELLED: 'Campaign cancelled',
};

/**
 * In-app notifications built from domain events. Every notification is stored (history), honours the
 * user's preferences, and records a delivery per channel; Telegram delivery is added with the bot.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly log = new Logger('Notifications');
  constructor(private readonly prisma: PrismaService, private readonly events: DomainEvents) {}

  onModuleInit() {
    this.events.on('*', (e) => this.fromEvent(e));
  }

  async notify(n: NotifyInput) {
    const m = await this.prisma.membership.findUnique({ where: { id: n.membershipId }, select: { userId: true, organizationId: true } });
    if (!m) return null;
    const pref = await this.prisma.notificationPreference.findUnique({ where: { userId_type_channel: { userId: m.userId, type: n.type, channel: 'IN_APP' } } });
    if (pref && !pref.enabled) return null;
    const id = newId('notification');
    return this.prisma.notification.create({
      data: {
        id, organizationId: m.organizationId, userId: m.userId, category: n.category, type: n.type, priority: n.priority ?? 0, title: n.title, body: n.body, link: n.link ?? null, data: (n.data ?? {}) as never,
        deliveries: { create: [{ id: newId('notificationDelivery'), channel: 'IN_APP', status: 'SENT', attempts: 1, sentAt: new Date() }] },
      },
    });
  }

  private async fromEvent(e: DomainEvent) {
    const p = e.payload as Record<string, string | undefined>;
    switch (e.type) {
      case 'campaign.status_changed': {
        const c = await this.prisma.campaign.findUnique({ where: { id: p.campaignId! }, select: { name: true, ownerMembershipId: true } });
        if (!c) return;
        if (p.to === 'PENDING_REVIEW') {
          const managers = await this.prisma.managerAssignment.findMany({ where: { customerMembershipId: c.ownerMembershipId, organizationId: e.organizationId, endedAt: null }, select: { managerMembershipId: true } });
          for (const m of managers) await this.notify({ membershipId: m.managerMembershipId, category: 'CAMPAIGN', type: 'campaign.review', title: 'Campaign waiting for review', body: `“${c.name}” was submitted for review.`, link: `/work/campaigns/${p.campaignId}` });
          return;
        }
        const title = CAMPAIGN_TITLES[p.to ?? ''];
        if (!title || p.actorMembershipId === c.ownerMembershipId) return;
        await this.notify({ membershipId: c.ownerMembershipId, category: 'CAMPAIGN', type: 'campaign.status', title, body: `“${c.name}”${p.reason ? `: ${p.reason}` : ''}`, link: `/app/campaigns/${p.campaignId}`, priority: p.to === 'REJECTED' || p.to === 'SUSPENDED' ? 1 : 0 });
        return;
      }
      case 'campaign.low_budget': {
        const c = await this.prisma.campaign.findUnique({ where: { id: p.campaignId! }, select: { name: true } });
        await this.notify({ membershipId: p.ownerMembershipId!, category: 'CAMPAIGN', type: 'campaign.low_budget', title: 'Campaign budget running low', body: `“${c?.name ?? 'Campaign'}” has ${formatMinor(p.remainingMinor!, p.currency!)} left.`, link: `/app/campaigns/${p.campaignId}`, priority: 1 });
        return;
      }
      case 'deposit.completed':
        await this.notify({ membershipId: p.membershipId!, category: 'FINANCE', type: 'finance.deposit', title: 'Deposit received', body: `${formatMinor(p.amountMinor!, p.currency!)} was added to your available balance.`, link: '/app/finance' });
        return;
      case 'withdrawal.paid':
        await this.notify({ membershipId: p.membershipId!, category: 'FINANCE', type: 'finance.withdrawal', title: 'Withdrawal paid', body: 'Your withdrawal was sent. Bank transfers can take 1–3 business days to arrive.', link: '/app/finance' });
        return;
      case 'withdrawal.rejected':
        await this.notify({ membershipId: p.membershipId!, category: 'FINANCE', type: 'finance.withdrawal', title: 'Withdrawal rejected', body: `The amount was returned to your balance.${p.reason ? ` Reason: ${p.reason}` : ''}`, link: '/app/finance', priority: 1 });
        return;
      case 'conversion.status_changed': {
        if (!p.ownerMembershipId || !['APPROVED', 'REVERSED', 'REJECTED'].includes(p.to ?? '')) return;
        const c = await this.prisma.conversion.findUnique({ where: { id: p.conversionId! }, select: { payoutMinor: true, currency: true } });
        if (!c) return;
        const amount = formatMinor(c.payoutMinor.toString(), c.currency);
        const text = { APPROVED: ['Conversion approved', `${amount} moved to approved earnings.`], REJECTED: ['Conversion rejected', `${amount} pending earning was cancelled.`], REVERSED: ['Conversion reversed', `${amount} was clawed back.`] }[p.to as 'APPROVED']!;
        await this.notify({ membershipId: p.ownerMembershipId, category: 'CONVERSION', type: 'conversion.status', title: text[0]!, body: text[1]!, link: '/app/conversions' });
        return;
      }
      case 'task.assigned':
      case 'task.reminder':
        await this.notify({ membershipId: p.assigneeId!, category: 'TEAM', type: 'task.assigned', title: e.type === 'task.reminder' ? 'Task reminder' : 'New task assigned to you', body: p.title ?? '', link: '/work/tasks', priority: e.type === 'task.reminder' ? 1 : 0 });
        return;
      case 'offer.access_decided': {
        const o = await this.prisma.offer.findUnique({ where: { id: p.offerId! }, select: { name: true } });
        const title = { APPROVED: 'Offer access granted', REJECTED: 'Offer access request declined', REVOKED: 'Offer access revoked' }[p.decision as 'APPROVED'];
        if (!title) return;
        await this.notify({ membershipId: p.membershipId!, category: 'CAMPAIGN', type: 'offer.access', title, body: `“${o?.name ?? 'Offer'}”${p.decision === 'APPROVED' ? ' is now available for your campaigns.' : ''}`, link: `/app/offers/${p.offerId}`, priority: p.decision === 'REVOKED' ? 1 : 0 });
        return;
      }
      default:
    }
  }
}
