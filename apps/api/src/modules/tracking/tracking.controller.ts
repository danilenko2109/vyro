import { All, Controller, Get, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ZBody, ZQuery, decodeCursor, encodeCursor, page } from '../../common/http.js';
import { CurrentActor, Public, RequirePermission } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { ClicksService } from './clicks.service.js';
import { LinksService } from './links.service.js';
import { PostbacksService } from './postbacks.service.js';
import { ConversionsService } from './conversions.service.js';
import { IntegrationsService } from './integrations.service.js';
import { StatsService } from './stats.service.js';

const subs = z.partialRecord(z.enum(['sub1', 'sub2', 'sub3', 'sub4', 'sub5']), z.string().max(200));
const LinkDto = z.object({ label: z.string().trim().max(120).optional(), defaultSubs: subs.optional() }).strict();
const ListQ = z.object({ campaignId: z.string().max(64).optional(), limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().max(200).optional() }).strict();
const ConvQ = ListQ.extend({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'REVERSED', 'PAID']).optional() }).strict();
const ReasonDto = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const OptReasonDto = z.object({ reason: z.string().trim().max(1000).optional() }).strict();
const ip = z.string().regex(/^[0-9a-fA-F:.]{3,45}$/);
const IntegrationDto = z.object({ name: z.string().trim().min(2).max(120), networkId: z.string().max(64).optional(), defaultEvent: z.string().max(60).optional(), attributionWindowHours: z.number().int().min(1).max(2160).optional(), ipAllowlist: z.array(ip).max(50).optional() }).strict();
const IntegrationPatch = IntegrationDto.omit({ networkId: true }).partial().extend({ disabled: z.boolean().optional() }).strict();
const PbQ = z.object({ integrationId: z.string().max(64).optional(), status: z.enum(['RECEIVED', 'PROCESSED', 'DUPLICATE', 'REJECTED', 'FAILED']).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }).strict();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const StatsQ = z.object({ from: isoDate, to: isoDate, groupBy: z.enum(['date', 'campaign', 'offer', 'country', 'device', 'trafficSource']).default('date'), campaignId: z.string().max(64).optional() }).strict()
  .refine((q) => q.from <= q.to && (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 366, 'Range must be ascending and at most 366 days');

/** Public redirect: /t/{token} (outside the /api/v1 prefix). */
@ApiTags('tracking')
@Controller()
export class RedirectController {
  constructor(private readonly clicks: ClicksService) {}

  @Public() @Get('t/:token') @ApiExcludeEndpoint()
  async redirect(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    const location = await this.clicks.handleRedirect(token, req.query as Record<string, unknown>, { ip: req.ip, userAgent: req.get('user-agent'), headers: req.headers });
    res.setHeader('Cache-Control', 'no-store');
    if (!location) {
      res.status(404).type('text/plain').send('This link is not active.');
      return;
    }
    res.redirect(302, location);
  }
}

/** Public S2S postback endpoint: /postback/{key}. */
@ApiTags('tracking')
@Controller()
export class PostbackController {
  constructor(private readonly postbacks: PostbacksService) {}

  @Public() @All('postback/:key')
  receive(@Param('key') key: string, @Req() req: Request) {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    return this.postbacks.receive(key, { ...(req.query as Record<string, unknown>), ...body }, req.ip);
  }
}

@ApiTags('tracking')
@Controller()
export class TrackingController {
  constructor(
    private readonly links: LinksService,
    private readonly clicks: ClicksService,
    private readonly conversions: ConversionsService,
    private readonly integrations: IntegrationsService,
    private readonly stats: StatsService,
  ) {}

  @Post('campaigns/:id/tracking-links') @RequirePermission('tracking.manage')
  createLink(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(LinkDto) b: z.infer<typeof LinkDto>) { return this.links.create(a, id, b); }

  @Get('campaigns/:id/tracking-links') @RequirePermission('tracking.read')
  listLinks(@CurrentActor() a: Actor, @Param('id') id: string) { return this.links.list(a, id); }

  @Post('tracking-links/:id/revoke') @RequirePermission('tracking.manage')
  revoke(@CurrentActor() a: Actor, @Param('id') id: string) { return this.links.revoke(a, id); }

  @Get('clicks') @RequirePermission('tracking.read')
  async clickList(@CurrentActor() a: Actor, @ZQuery(ListQ) q: z.infer<typeof ListQ>) { const r = await this.clicks.list(a, { ...q, cursor: decodeCursor(q.cursor) ?? undefined }); return page(r.items, r.next ? encodeCursor(r.next) : null, q.limit); }

  @Get('conversions') @RequirePermission('conversions.read')
  async conversionList(@CurrentActor() a: Actor, @ZQuery(ConvQ) q: z.infer<typeof ConvQ>) { const r = await this.conversions.list(a, { ...q, cursor: decodeCursor(q.cursor) ?? undefined }); return page(r.items, r.next ? encodeCursor(r.next) : null, q.limit); }

  @Get('conversions/:id') @RequirePermission('conversions.read')
  conversion(@CurrentActor() a: Actor, @Param('id') id: string) { return this.conversions.get(a, id); }

  @Post('conversions/:id/approve') @RequirePermission('conversions.review')
  approve(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(OptReasonDto) b: z.infer<typeof OptReasonDto>) { return this.conversions.review(a, id, 'APPROVED', b.reason); }

  @Post('conversions/:id/reject') @RequirePermission('conversions.review')
  reject(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(ReasonDto) b: z.infer<typeof ReasonDto>) { return this.conversions.review(a, id, 'REJECTED', b.reason); }

  @Post('conversions/:id/reverse') @RequirePermission('conversions.review')
  reverse(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(ReasonDto) b: z.infer<typeof ReasonDto>) { return this.conversions.review(a, id, 'REVERSED', b.reason); }

  @Get('stats/daily') @RequirePermission('analytics.read')
  daily(@CurrentActor() a: Actor, @ZQuery(StatsQ) q: z.infer<typeof StatsQ>) { return this.stats.report(a, q); }

  @Get('integrations') @RequirePermission('integrations.read')
  integrationList(@CurrentActor() a: Actor) { return this.integrations.list(a); }

  @Post('integrations/postback') @RequirePermission('integrations.manage')
  createIntegration(@CurrentActor() a: Actor, @ZBody(IntegrationDto) b: z.infer<typeof IntegrationDto>) { return this.integrations.createPostbackIntegration(a, b); }

  @Get('integrations/:id') @RequirePermission('integrations.read')
  integration(@CurrentActor() a: Actor, @Param('id') id: string) { return this.integrations.get(a, id); }

  @Patch('integrations/:id') @RequirePermission('integrations.manage')
  updateIntegration(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(IntegrationPatch) b: z.infer<typeof IntegrationPatch>) { return this.integrations.updateConfig(a, id, b); }

  @Post('integrations/:id/postback-secret') @RequirePermission('integrations.manage')
  secret(@CurrentActor() a: Actor, @Param('id') id: string) { return this.integrations.rotatePostbackSecret(a, id); }

  @Get('postbacks') @RequirePermission('integrations.read')
  postbackLog(@CurrentActor() a: Actor, @ZQuery(PbQ) q: z.infer<typeof PbQ>) { return this.integrations.postbackLog(a, q); }
}
