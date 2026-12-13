import { Controller, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZBody, ZQuery, decodeCursor, encodeCursor, page } from '../../common/http.js';
import { CurrentActor, RequirePermission } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { OperationsService } from './operations.service.js';

const Iso = z.string().datetime({ offset: true });
const TaskStatus = z.enum(['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED']);
const TaskQ = z.object({ status: TaskStatus.optional(), assigneeId: z.string().max(64).optional(), due: z.enum(['overdue', 'today']).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().max(200).optional() }).strict();
const CreateTask = z.object({
  title: z.string().trim().min(2).max(200), description: z.string().trim().max(5000).optional(), assigneeId: z.string().max(64).optional(),
  dueAt: Iso.optional(), remindAt: Iso.optional(), relatedType: z.enum(['membership', 'campaign', 'ticket', 'withdrawal', 'deposit', 'risk_case']).optional(), relatedId: z.string().max(64).optional(),
}).strict();
const PatchTask = z.object({ title: z.string().trim().min(2).max(200).optional(), description: z.string().trim().max(5000).nullable().optional(), status: TaskStatus.optional(), dueAt: Iso.nullable().optional(), remindAt: Iso.nullable().optional(), assigneeId: z.string().max(64).optional() }).strict();
const CreateTag = z.object({ name: z.string().trim().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }).strict();
const SetTags = z.object({ tagIds: z.array(z.string().max(64)).max(20) }).strict();
const SignalQ = z.object({ detector: z.string().max(40).optional(), severity: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(), open: z.enum(['true', 'false']).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().max(200).optional() }).strict();
const CaseQ = z.object({ status: z.enum(['OPEN', 'UNDER_REVIEW', 'CONFIRMED', 'DISMISSED']).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().max(200).optional() }).strict();
const OpenCase = z.object({ signalIds: z.array(z.string().max(64)).min(1).max(50) }).strict();
const Note = z.object({ body: z.string().trim().min(1).max(5000) }).strict();
const Decide = z.object({ decision: z.enum(['CONFIRMED', 'DISMISSED']), reason: z.string().trim().min(3).max(2000) }).strict();

@ApiTags('work')
@Controller()
export class OperationsController {
  constructor(private readonly ops: OperationsService) {}

  @Get('work/summary')
  summary(@CurrentActor() a: Actor) { return this.ops.summary(a); }

  @Get('work/team') @RequirePermission('team.read')
  team(@CurrentActor() a: Actor) { return this.ops.teamWorkload(a); }

  @Get('tasks') @RequirePermission('tasks.manage')
  async tasks(@CurrentActor() a: Actor, @ZQuery(TaskQ) q: z.infer<typeof TaskQ>) {
    const r = await this.ops.listTasks(a, { ...q, cursor: decodeCursor(q.cursor) });
    return page(r.items, r.next ? encodeCursor(r.next) : null, q.limit);
  }

  @Post('tasks') @RequirePermission('tasks.manage')
  createTask(@CurrentActor() a: Actor, @ZBody(CreateTask) b: z.infer<typeof CreateTask>) { return this.ops.createTask(a, b); }

  @Patch('tasks/:id') @RequirePermission('tasks.manage')
  updateTask(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(PatchTask) b: z.infer<typeof PatchTask>) { return this.ops.updateTask(a, id, b); }

  @Get('tags') @RequirePermission('users.read')
  tags(@CurrentActor() a: Actor) { return this.ops.listTags(a); }

  @Post('tags') @RequirePermission('users.update')
  createTag(@CurrentActor() a: Actor, @ZBody(CreateTag) b: z.infer<typeof CreateTag>) { return this.ops.createTag(a, b); }

  @Put('users/:id/tags') @RequirePermission('users.update')
  setTags(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(SetTags) b: z.infer<typeof SetTags>) { return this.ops.setUserTags(a, id, b.tagIds); }

  @Get('risk/signals') @RequirePermission('fraud.read')
  async signals(@CurrentActor() a: Actor, @ZQuery(SignalQ) q: z.infer<typeof SignalQ>) {
    const r = await this.ops.listSignals(a, { ...q, open: q.open === 'true', cursor: decodeCursor(q.cursor) });
    return page(r.items, r.next ? encodeCursor(r.next) : null, q.limit);
  }

  @Get('risk/cases') @RequirePermission('fraud.read')
  async cases(@CurrentActor() a: Actor, @ZQuery(CaseQ) q: z.infer<typeof CaseQ>) {
    const r = await this.ops.listCases(a, { ...q, cursor: decodeCursor(q.cursor) });
    return page(r.items, r.next ? encodeCursor(r.next) : null, q.limit);
  }

  @Post('risk/cases') @RequirePermission('fraud.review')
  openCase(@CurrentActor() a: Actor, @ZBody(OpenCase) b: z.infer<typeof OpenCase>) { return this.ops.openCase(a, b); }

  @Get('risk/cases/:id') @RequirePermission('fraud.read')
  getCase(@CurrentActor() a: Actor, @Param('id') id: string) { return this.ops.getCase(a, id); }

  @Post('risk/cases/:id/notes') @RequirePermission('fraud.review')
  note(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Note) b: z.infer<typeof Note>) { return this.ops.addCaseNote(a, id, b.body); }

  @Post('risk/cases/:id/decide') @HttpCode(200) @RequirePermission('fraud.review')
  decide(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Decide) b: z.infer<typeof Decide>) { return this.ops.decideCase(a, id, b.decision, b.reason); }
}
