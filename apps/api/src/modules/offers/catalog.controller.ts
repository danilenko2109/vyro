import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors, Body } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { OfferCreate, OfferListQuery, OfferUpdate, httpsUrl } from '@vyra/shared';
import { ZBody, ZQuery } from '../../common/http.js';
import { Idempotent } from '../../common/idempotency.js';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentActor, RequirePermission } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { OffersService } from './offers.service.js';
import { CreativesService } from './creatives.service.js';

const Reason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const OptReason = z.object({ reason: z.string().trim().min(3).max(1000).optional() }).strict();
const AccessReq = z.object({ message: z.string().trim().max(2000).optional() }).strict();
const Party = z.object({ name: z.string().trim().min(2).max(140), website: httpsUrl.nullable().optional(), contactEmail: z.string().email().nullable().optional(), notes: z.string().max(5000).nullable().optional(), isActive: z.boolean().optional() }).strict();
const Category = z.object({ name: z.string().trim().min(2).max(80), slug: z.string().regex(/^[a-z0-9-]{2,60}$/), parentId: z.string().max(64).nullable().optional(), sortOrder: z.number().int().optional() }).strict();
const TrafficSourceDto = z.object({ key: z.string().regex(/^[a-z0-9_]{2,40}$/), name: z.string().trim().min(2).max(80), isEnabled: z.boolean().default(true), sortOrder: z.number().int().default(0) }).strict();
const CreativeMeta = z.object({ name: z.string().trim().max(140).optional(), description: z.string().max(2000).optional(), offerId: z.string().max(64).optional(), destinationUrl: httpsUrl.optional() }).strict();

@ApiTags('offers')
@Controller('offers')
export class OffersController {
  constructor(private readonly offers: OffersService) {}

  @Get() @RequirePermission('offers.read')
  list(@CurrentActor() a: Actor, @ZQuery(OfferListQuery) q: z.infer<typeof OfferListQuery>) { return this.offers.list(a, q); }

  @Get('compare') @RequirePermission('offers.read')
  compare(@CurrentActor() a: Actor, @Query('ids') ids = '') {
    const list = ids.split(',').filter(Boolean);
    if (list.length < 2 || list.length > 4) throw Errors.validation({ ids: 'Compare 2 to 4 offers' });
    return this.offers.compare(a, list);
  }

  @Get(':id') @RequirePermission('offers.read')
  get(@CurrentActor() a: Actor, @Param('id') id: string) { return this.offers.get(a, id); }

  @Post() @Idempotent() @RequirePermission('offers.create')
  create(@CurrentActor() a: Actor, @ZBody(OfferCreate) b: z.infer<typeof OfferCreate>) { return this.offers.create(a, b); }

  @Patch(':id') @RequirePermission('offers.update')
  update(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(OfferUpdate) b: z.infer<typeof OfferUpdate>) { return this.offers.update(a, id, b); }

  @Post(':id/activate') @HttpCode(200) @RequirePermission('offers.update')
  activate(@CurrentActor() a: Actor, @Param('id') id: string) { return this.offers.setStatus(a, id, 'ACTIVE'); }

  @Post(':id/pause') @HttpCode(200) @RequirePermission('offers.update')
  pause(@CurrentActor() a: Actor, @Param('id') id: string) { return this.offers.setStatus(a, id, 'PAUSED'); }

  @Post(':id/archive') @HttpCode(200) @RequirePermission('offers.update')
  archive(@CurrentActor() a: Actor, @Param('id') id: string) { return this.offers.setStatus(a, id, 'ARCHIVED'); }

  @Put(':id/favorite') @RequirePermission('offers.read')
  fav(@CurrentActor() a: Actor, @Param('id') id: string) { return this.offers.setFavorite(a, id, true); }

  @Delete(':id/favorite') @HttpCode(200) @RequirePermission('offers.read')
  unfav(@CurrentActor() a: Actor, @Param('id') id: string) { return this.offers.setFavorite(a, id, false); }

  @Post(':id/access-requests') @RequirePermission('offers.read')
  requestAccess(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(AccessReq) b: z.infer<typeof AccessReq>) { return this.offers.requestAccess(a, id, b.message); }
}

@ApiTags('offers')
@Controller('offer-access-requests')
export class OfferAccessController {
  constructor(private readonly offers: OffersService) {}

  @Get() @RequirePermission('offers.access.review')
  list(@CurrentActor() a: Actor, @Query('status') status?: string) { return this.offers.listAccessRequests(a, status && ['PENDING', 'APPROVED', 'REJECTED', 'REVOKED'].includes(status) ? status : 'PENDING'); }

  @Post(':id/approve') @HttpCode(200) @RequirePermission('offers.access.review')
  approve(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(OptReason) b: z.infer<typeof OptReason>) { return this.offers.decideAccess(a, id, 'APPROVED', b.reason); }

  @Post(':id/reject') @HttpCode(200) @RequirePermission('offers.access.review')
  reject(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Reason) b: z.infer<typeof Reason>) { return this.offers.decideAccess(a, id, 'REJECTED', b.reason); }

  @Post(':id/revoke') @HttpCode(200) @RequirePermission('offers.access.review')
  revoke(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Reason) b: z.infer<typeof Reason>) { return this.offers.decideAccess(a, id, 'REVOKED', b.reason); }
}

/** Advertisers, affiliate networks, categories and traffic sources: org-scoped reference data. */
@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Countries and currencies for pickers. Any signed-in member. */
  @Get('reference')
  async reference() {
    const [countries, currencies] = await Promise.all([
      this.prisma.country.findMany({ where: { isEnabled: true }, orderBy: { name: 'asc' }, select: { code: true, name: true, isRestricted: true } }),
      this.prisma.currency.findMany({ where: { isEnabled: true }, orderBy: { code: 'asc' }, select: { code: true, name: true, minorUnit: true } }),
    ]);
    return { countries, currencies };
  }

  @Get('advertisers') @RequirePermission('networks.read')
  advertisers(@CurrentActor() a: Actor) { return this.prisma.advertiser.findMany({ where: { organizationId: a.organizationId }, orderBy: { name: 'asc' } }); }

  @Post('advertisers') @RequirePermission('networks.manage')
  async createAdvertiser(@CurrentActor() a: Actor, @ZBody(Party) b: z.infer<typeof Party>) {
    const r = await this.prisma.advertiser.create({ data: { id: newId('advertiser'), organizationId: a.organizationId, ...b } });
    await this.audit.record({ action: 'advertiser.create', resourceType: 'advertiser', resourceId: r.id, after: b });
    return r;
  }

  @Patch('advertisers/:id') @RequirePermission('networks.manage')
  async updateAdvertiser(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Party.partial()) b: Partial<z.infer<typeof Party>>) {
    const before = await this.prisma.advertiser.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!before) throw Errors.notFound('Advertiser');
    const r = await this.prisma.advertiser.update({ where: { id }, data: b });
    await this.audit.record({ action: 'advertiser.update', resourceType: 'advertiser', resourceId: id, before, after: b });
    return r;
  }

  @Get('networks') @RequirePermission('networks.read')
  networks(@CurrentActor() a: Actor) {
    return this.prisma.affiliateNetwork.findMany({ where: { organizationId: a.organizationId }, include: { integration: { select: { id: true, provider: true, status: true, lastSuccessAt: true } } }, orderBy: { name: 'asc' } });
  }

  @Post('networks') @RequirePermission('networks.manage')
  async createNetwork(@CurrentActor() a: Actor, @ZBody(Party.pick({ name: true, website: true, isActive: true })) b: { name: string; website?: string | null; isActive?: boolean }) {
    const r = await this.prisma.affiliateNetwork.create({ data: { id: newId('network'), organizationId: a.organizationId, ...b } });
    await this.audit.record({ action: 'network.create', resourceType: 'affiliate_network', resourceId: r.id, after: b });
    return r;
  }

  @Patch('networks/:id') @RequirePermission('networks.manage')
  async updateNetwork(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Party.pick({ name: true, website: true, isActive: true }).partial()) b: { name?: string; website?: string | null; isActive?: boolean }) {
    const before = await this.prisma.affiliateNetwork.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!before) throw Errors.notFound('Affiliate network');
    const r = await this.prisma.affiliateNetwork.update({ where: { id }, data: b });
    await this.audit.record({ action: 'network.update', resourceType: 'affiliate_network', resourceId: id, before, after: b });
    return r;
  }

  @Get('offer-categories') @RequirePermission('offers.read')
  categories(@CurrentActor() a: Actor) { return this.prisma.offerCategory.findMany({ where: { organizationId: a.organizationId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }); }

  @Post('offer-categories') @RequirePermission('settings.manage')
  async createCategory(@CurrentActor() a: Actor, @ZBody(Category) b: z.infer<typeof Category>) {
    const r = await this.prisma.offerCategory.create({ data: { id: newId('category'), organizationId: a.organizationId, ...b } });
    await this.audit.record({ action: 'category.create', resourceType: 'offer_category', resourceId: r.id, after: b });
    return r;
  }

  @Get('traffic-sources') @RequirePermission('offers.read')
  sources(@CurrentActor() a: Actor, @Query('all') all?: string) {
    return this.prisma.trafficSource.findMany({ where: { organizationId: a.organizationId, ...(all === 'true' && a.grants.has('settings.manage') ? {} : { isEnabled: true }) }, orderBy: { sortOrder: 'asc' } });
  }

  @Post('traffic-sources') @RequirePermission('settings.manage')
  async createSource(@CurrentActor() a: Actor, @ZBody(TrafficSourceDto) b: z.infer<typeof TrafficSourceDto>) {
    const r = await this.prisma.trafficSource.create({ data: { id: newId('trafficSource'), organizationId: a.organizationId, ...b } });
    await this.audit.record({ action: 'traffic_source.create', resourceType: 'traffic_source', resourceId: r.id, after: b });
    return r;
  }

  @Patch('traffic-sources/:id') @RequirePermission('settings.manage')
  async updateSource(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(TrafficSourceDto.partial()) b: Partial<z.infer<typeof TrafficSourceDto>>) {
    const before = await this.prisma.trafficSource.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!before) throw Errors.notFound('Traffic source');
    const r = await this.prisma.trafficSource.update({ where: { id }, data: b });
    await this.audit.record({ action: 'traffic_source.update', resourceType: 'traffic_source', resourceId: id, before, after: b });
    return r;
  }
}

@ApiTags('creatives')
@Controller('creatives')
export class CreativesController {
  constructor(private readonly creatives: CreativesService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1024 * 1024, files: 1 } }))
  upload(@CurrentActor() a: Actor, @UploadedFile() file: Express.Multer.File, @Body() body: unknown) {
    return this.creatives.upload(a, file, CreativeMeta.parse(body ?? {}));
  }

  @Get()
  list(@CurrentActor() a: Actor, @Query('status') status?: string, @Query('mine') mine?: string, @Query('offerId') offerId?: string) {
    return this.creatives.list(a, { status: status && ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'ARCHIVED'].includes(status) ? status : undefined, mine: mine === 'true', offerId });
  }

  /** Streams the file (local storage) or redirects to a 5-minute signed URL (S3). */
  @Get(':id/preview')
  async preview(@CurrentActor() a: Actor, @Param('id') id: string, @Res() res: Response) {
    const p = await this.creatives.preview(a, id);
    if (p.url) return res.redirect(302, p.url);
    res.setHeader('Content-Type', p.creative.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(p.body);
  }

  @Post(':id/approve') @HttpCode(200) @RequirePermission('creatives.review')
  approve(@CurrentActor() a: Actor, @Param('id') id: string) { return this.creatives.review(a, id, 'APPROVED'); }

  @Post(':id/reject') @HttpCode(200) @RequirePermission('creatives.review')
  reject(@CurrentActor() a: Actor, @Param('id') id: string, @ZBody(Reason) b: z.infer<typeof Reason>) { return this.creatives.review(a, id, 'REJECTED', b.reason); }
}
