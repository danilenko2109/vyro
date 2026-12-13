import { Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZBody, ZQuery, decodeCursor, encodeCursor, page } from '../../common/http.js';
import { CurrentActor, RequirePermission } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { SupportService, TICKET_CATEGORIES } from './support.service.js';

const Status = z.enum(['OPEN', 'IN_PROGRESS', 'WAITING_FOR_USER', 'WAITING_FOR_INTERNAL', 'RESOLVED', 'CLOSED']);
const Priority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
const Create = z.object({
  subject: z.string().trim().min(4).max(160), category: z.enum(TICKET_CATEGORIES), priority: Priority.optional(),
  body: z.string().trim().min(1).max(10000),
  relatedType: z.enum(['campaign', 'withdrawal', 'deposit', 'conversion', 'offer']).optional(), relatedId: z.string().max(64).optional(),
}).strict();
const ListQ = z.object({
  status: Status.optional(), mine: z.enum(['true', 'false']).optional(), assignedToMe: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30), cursor: z.string().max(200).optional(),
}).strict();
const Reply = z.object({ body: z.string().trim().min(1).max(10000), internal: z.boolean().optional() }).strict();
const Manage = z.object({ status: Status.optional(), priority: Priority.optional(), assigneeId: z.string().max(64).nullable().optional() }).strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

@ApiTags('support')
@Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post('tickets') @RequirePermission('support.create')
  create(@CurrentActor() a: Actor, @ZBody(Create) b: z.infer<typeof Create>) { return this.support.create(a, b); }

  @Get('tickets') @RequirePermission('support.read')
  async list(@CurrentActor() a: Actor, @ZQuery(ListQ) q: z.infer<typeof ListQ>) {
    const r = await this.support.list(a, { status: q.status, mine: q.mine === 'true', assignedToMe: q.assignedToMe === 'true', limit: q.limit, cursor: decodeCursor(q.cursor) });
    return page(r.items, r.next ? encodeCursor(r.next) : null, q.limit);
  }

  @Get('agents') @RequirePermission('support.assign')
  agents(@CurrentActor() a: Actor) { return this.support.agents(a); }

  @Get('tickets/:id') @RequirePermission('support.read')
  get(@CurrentActor() a: Actor, @Param('id') id: string) { return this.support.get(a, id); }

  @Post('tickets/:id/messages') @RequirePermission('support.read')
  reply(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Reply) b: z.infer<typeof Reply>) { return this.support.reply(a, id, b); }

  @Patch('tickets/:id') @RequirePermission('support.assign')
  manage(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Manage) b: z.infer<typeof Manage>) { return this.support.manage(a, id, b); }

  @Post('tickets/:id/resolve') @HttpCode(200) @RequirePermission('support.create')
  resolve(@CurrentActor() a: Actor, @Param('id') id: string) { return this.support.resolveOwn(a, id); }
}
