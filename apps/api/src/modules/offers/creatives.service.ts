import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import { PrismaService } from '../../common/prisma.service.js';
import { StorageService } from '../../common/storage.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { AuditService } from '../audit/audit.service.js';
import { PolicyService } from '../rbac/policy.service.js';
import { RbacService } from '../rbac/rbac.service.js';
import type { Actor } from '../rbac/actor.js';

/** Allowed creative formats, detected from file bytes (the client-declared type is ignored). */
const ALLOWED: Record<string, number> = {
  'image/png': 5 * 1024 * 1024,
  'image/jpeg': 5 * 1024 * 1024,
  'image/gif': 5 * 1024 * 1024,
  'image/webp': 5 * 1024 * 1024,
  'video/mp4': 50 * 1024 * 1024,
};

@Injectable()
export class CreativesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
    private readonly rbac: RbacService,
  ) {}

  /** Buyers upload campaign creatives (owned by them); staff upload offer creatives (offerId set). */
  async upload(a: Actor, file: { buffer: Buffer; originalname: string; size: number }, meta: { name?: string; description?: string; offerId?: string; destinationUrl?: string }) {
    if (!file?.buffer?.length) throw Errors.validation({ file: 'A file is required' });
    const detected = await fileTypeFromBuffer(file.buffer);
    if (!detected || !(detected.mime in ALLOWED)) throw Errors.custom('UNSUPPORTED_FILE_TYPE', 415, 'Allowed formats: PNG, JPEG, GIF, WebP, MP4');
    if (file.size > ALLOWED[detected.mime]!) throw Errors.custom('FILE_TOO_LARGE', 413, `Maximum size for ${detected.mime} is ${ALLOWED[detected.mime]! / 1024 / 1024} MB`);

    let ownerMembershipId: string | null = a.membershipId;
    if (meta.offerId) {
      this.rbac.require(a, 'offers.update');
      if (!(await this.prisma.offer.findFirst({ where: { id: meta.offerId, organizationId: a.organizationId } }))) throw Errors.notFound('Offer');
      ownerMembershipId = null;
    } else {
      this.rbac.require(a, 'campaigns.create');
    }
    const dims = detected.mime.startsWith('image/') ? imageSize(file.buffer, detected.mime) : undefined;
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const id = newId('creative');
    const storageKey = `${a.organizationId}/creatives/${id}.${detected.ext}`;
    await this.storage.put(storageKey, file.buffer, detected.mime);
    const c = await this.prisma.creative.create({
      data: {
        id, organizationId: a.organizationId, offerId: meta.offerId ?? null, ownerMembershipId, name: (meta.name ?? file.originalname).slice(0, 140),
        description: meta.description?.slice(0, 2000), storageKey, mimeType: detected.mime, sizeBytes: file.size, width: dims?.width, height: dims?.height,
        sha256, destinationUrl: meta.destinationUrl ?? null,
        // Staff-uploaded offer creatives are approved by the uploader's authority; buyer creatives go to review.
        status: meta.offerId ? 'APPROVED' : 'PENDING_REVIEW',
        reviewedById: meta.offerId ? a.membershipId : null,
      },
    });
    await this.audit.record({ action: 'creative.upload', resourceType: 'creative', resourceId: id, after: { name: c.name, mimeType: c.mimeType, sizeBytes: c.sizeBytes, sha256 } });
    return this.present(c);
  }

  async list(a: Actor, q: { status?: string; mine?: boolean; offerId?: string }) {
    const visible = q.mine ? { in: [a.membershipId] } : a.grants.has('creatives.review') ? await this.policy.membershipFilter(a, 'creatives.review') : { in: [a.membershipId] };
    const rows = await this.prisma.creative.findMany({
      where: {
        organizationId: a.organizationId,
        ...(q.offerId ? { offerId: q.offerId, ownerMembershipId: null } : { ownerMembershipId: visible ?? { not: null } }),
        ...(q.status ? { status: q.status as never } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((c) => this.present(c));
  }

  async preview(a: Actor, id: string) {
    const c = await this.loadVisible(a, id);
    return { creative: this.present(c), ...(await this.storage.read(c.storageKey)) };
  }

  async review(a: Actor, id: string, decision: 'APPROVED' | 'REJECTED', reason?: string) {
    const c = await this.prisma.creative.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!c || !c.ownerMembershipId) throw Errors.notFound('Creative');
    await this.policy.assertMembershipAccess(a, 'creatives.review', { membershipId: c.ownerMembershipId, organizationId: c.organizationId }, 'Creative');
    if (c.ownerMembershipId === a.membershipId) throw Errors.forbidden('You cannot review your own creative');
    if (decision === 'REJECTED' && !reason) throw Errors.reasonRequired();
    if (c.status !== 'PENDING_REVIEW') throw Errors.custom('CREATIVE_ALREADY_REVIEWED', 409, 'This creative has already been reviewed');
    const u = await this.prisma.creative.update({ where: { id }, data: { status: decision, reviewedById: a.membershipId, reviewReason: reason ?? null } });
    await this.audit.record({ action: `creative.${decision.toLowerCase()}`, resourceType: 'creative', resourceId: id, before: { status: c.status }, after: { status: decision }, metadata: { reason } });
    return this.present(u);
  }

  private async loadVisible(a: Actor, id: string) {
    const c = await this.prisma.creative.findFirst({ where: { id, organizationId: a.organizationId } });
    if (!c) throw Errors.notFound('Creative');
    if (c.ownerMembershipId) {
      const perm = a.grants.has('creatives.review') ? 'creatives.review' : 'campaigns.read';
      await this.policy.assertMembershipAccess(a, perm, { membershipId: c.ownerMembershipId, organizationId: c.organizationId }, 'Creative');
    } else {
      this.rbac.require(a, 'offers.read');
    }
    return c;
  }

  private present(c: { id: string; name: string; description: string | null; mimeType: string; sizeBytes: number; width: number | null; height: number | null; status: string; reviewReason: string | null; offerId: string | null; ownerMembershipId: string | null; destinationUrl: string | null; createdAt: Date }) {
    return { id: c.id, name: c.name, description: c.description, mimeType: c.mimeType, sizeBytes: c.sizeBytes, width: c.width, height: c.height, status: c.status, reviewReason: c.reviewReason, offerId: c.offerId, ownerMembershipId: c.ownerMembershipId, destinationUrl: c.destinationUrl, createdAt: c.createdAt };
  }
}

/** Minimal dimension reader for PNG/GIF/JPEG/WebP headers (no native deps). */
function imageSize(b: Buffer, mime: string): { width: number; height: number } | undefined {
  try {
    if (mime === 'image/png') return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (mime === 'image/gif') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (mime === 'image/webp' && b.toString('ascii', 12, 16) === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (mime === 'image/jpeg') {
      let i = 2;
      while (i < b.length) {
        if (b[i] !== 0xff) return undefined;
        const marker = b[i + 1]!;
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xc3) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
        i += 2 + len;
      }
    }
  } catch { /* fall through */ }
  return undefined;
}
