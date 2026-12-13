import { Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZBody, ZQuery, decodeCursor, encodeCursor, page } from '../../common/http.js';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { CurrentActor } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { NOTIFICATION_TYPES } from './notifications.service.js';

const ListQ = z.object({
  unread: z.enum(['true', 'false']).optional(), category: z.enum(['ACCOUNT', 'CAMPAIGN', 'FINANCE', 'CONVERSION', 'SUPPORT', 'TEAM', 'SYSTEM']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30), cursor: z.string().max(200).optional(),
}).strict();
const Prefs = z.object({
  preferences: z.array(z.object({ type: z.string().max(60), channel: z.literal('IN_APP'), enabled: z.boolean() }).strict()).min(1).max(50),
}).strict();

/** The signed-in user's own notifications in the active organization. No permission beyond being signed in. */
@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  private mine(a: Actor) { return { userId: a.userId, organizationId: a.organizationId }; }

  @Get()
  async list(@CurrentActor() a: Actor, @ZQuery(ListQ) q: z.infer<typeof ListQ>) {
    const cursor = decodeCursor(q.cursor);
    const rows = await this.prisma.notification.findMany({
      where: { ...this.mine(a), ...(q.unread === 'true' ? { readAt: null } : {}), ...(q.category ? { category: q.category } : {}), ...(cursor ? { id: { lt: cursor } } : {}) },
      orderBy: { id: 'desc' }, take: q.limit + 1,
      select: { id: true, category: true, type: true, priority: true, title: true, body: true, link: true, readAt: true, createdAt: true },
    });
    const items = rows.slice(0, q.limit);
    return page(items, rows.length > q.limit ? encodeCursor(items[items.length - 1]!.id) : null, q.limit);
  }

  @Get('unread-count')
  async unread(@CurrentActor() a: Actor) {
    return { count: await this.prisma.notification.count({ where: { ...this.mine(a), readAt: null } }) };
  }

  @Post('read-all') @HttpCode(200)
  async readAll(@CurrentActor() a: Actor) {
    const r = await this.prisma.notification.updateMany({ where: { ...this.mine(a), readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  }

  @Post(':id/read') @HttpCode(200)
  async read(@CurrentActor() a: Actor, @Param('id') id: string) {
    const r = await this.prisma.notification.updateMany({ where: { id, ...this.mine(a) }, data: { readAt: new Date() } });
    if (!r.count) throw Errors.notFound('Notification');
    return { id, read: true };
  }

  @Get('preferences')
  async prefs(@CurrentActor() a: Actor) {
    const rows = await this.prisma.notificationPreference.findMany({ where: { userId: a.userId } });
    const off = new Set(rows.filter((r) => !r.enabled).map((r) => `${r.type}|${r.channel}`));
    return Object.entries(NOTIFICATION_TYPES).map(([type, d]) => ({
      type, label: d.label, category: d.category,
      channels: [{ channel: 'IN_APP', enabled: !off.has(`${type}|IN_APP`), available: true }],
    }));
  }

  @Put('preferences')
  async setPrefs(@CurrentActor() a: Actor, @ZBody(Prefs) b: z.infer<typeof Prefs>) {
    const unknown = b.preferences.filter((p) => !NOTIFICATION_TYPES[p.type]).map((p) => p.type);
    if (unknown.length) throw Errors.validation({ preferences: `Unknown notification types: ${unknown.join(', ')}` });
    await this.prisma.$transaction(b.preferences.map((p) => this.prisma.notificationPreference.upsert({
      where: { userId_type_channel: { userId: a.userId, type: p.type, channel: p.channel } },
      create: { userId: a.userId, type: p.type, channel: p.channel, enabled: p.enabled }, update: { enabled: p.enabled },
    })));
    return this.prefs(a);
  }
}
