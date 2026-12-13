import { Controller, Get, Headers, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CampaignCreate, CampaignListQuery, CampaignPatch, CampaignTransitionBody } from '@vyra/shared';
import { ZBody, ZQuery } from '../../common/http.js';
import { Idempotent } from '../../common/idempotency.js';
import { Errors } from '../../common/errors.js';
import { CurrentActor, RequirePermission } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { CampaignsService } from './campaigns.service.js';

const Comment = z.object({ body: z.string().trim().min(1).max(5000), isInternal: z.boolean().default(true) }).strict();

@ApiTags('campaigns')
@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get() @RequirePermission('campaigns.read')
  list(@CurrentActor() a: Actor, @ZQuery(CampaignListQuery) q: z.infer<typeof CampaignListQuery>) { return this.campaigns.list(a, q); }

  @Post() @Idempotent() @RequirePermission('campaigns.create')
  create(@CurrentActor() a: Actor, @ZBody(CampaignCreate) b: z.infer<typeof CampaignCreate>) { return this.campaigns.create(a, b); }

  @Get(':id') @RequirePermission('campaigns.read')
  get(@CurrentActor() a: Actor, @Param('id') id: string) { return this.campaigns.get(a, id); }

  /** `If-Match: <version>` gives optimistic concurrency between buyers and staff editing at once. */
  @Patch(':id') @RequirePermission('campaigns.read')
  patch(@CurrentActor() a: Actor, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @ZBody(CampaignPatch) b: z.infer<typeof CampaignPatch>) {
    const v = ifMatch === undefined ? undefined : Number(ifMatch.replace(/"/g, ''));
    if (v !== undefined && !Number.isInteger(v)) throw Errors.validation({ 'If-Match': 'Must be the campaign version number' });
    return this.campaigns.patch(a, id, v, b);
  }

  @Post(':id/validate') @HttpCode(200) @RequirePermission('campaigns.read')
  validate(@CurrentActor() a: Actor, @Param('id') id: string) { return this.campaigns.validate(a, id); }

  /** All status changes go through here; activation/cancellation move money and need an Idempotency-Key. */
  @Post(':id/transitions') @HttpCode(200) @Idempotent() @RequirePermission('campaigns.read')
  transition(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(CampaignTransitionBody) b: z.infer<typeof CampaignTransitionBody>) {
    return this.campaigns.transition(a, id, b.action, b.reason);
  }

  @Get(':id/history') @RequirePermission('campaigns.read')
  history(@CurrentActor() a: Actor, @Param('id') id: string) { return this.campaigns.history(a, id); }

  @Get(':id/comments') @RequirePermission('campaigns.read')
  comments(@CurrentActor() a: Actor, @Param('id') id: string) { return this.campaigns.comments(a, id); }

  @Post(':id/comments') @RequirePermission('campaigns.comment')
  addComment(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Comment) b: z.infer<typeof Comment>) { return this.campaigns.addComment(a, id, b.body, b.isInternal); }
}
