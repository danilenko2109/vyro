import { Injectable } from '@nestjs/common';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';
import { Errors } from './errors.js';

/**
 * Object storage for creatives and attachments.
 *  - S3-compatible storage when S3_* variables are set (production).
 *  - Local disk under STORAGE_DIR in development/test only; refused in production.
 */
@Injectable()
export class StorageService {
  private s3?: S3Client;

  get mode(): 's3' | 'local' | 'not_configured' {
    const e = env();
    if (e.S3_BUCKET && e.S3_ACCESS_KEY && e.S3_SECRET_KEY) return 's3';
    return e.NODE_ENV === 'production' ? 'not_configured' : 'local';
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const e = env();
    switch (this.mode) {
      case 's3':
        await this.client().send(new PutObjectCommand({ Bucket: e.S3_BUCKET, Key: key, Body: body, ContentType: contentType }));
        return;
      case 'local': {
        const p = this.localPath(key);
        await mkdir(dirname(p), { recursive: true });
        await writeFile(p, body);
        return;
      }
      default:
        throw Errors.custom('INTEGRATION_NOT_CONFIGURED', 503, 'File storage is not configured');
    }
  }

  /** Short-lived URL (S3) or a buffer (local) for previews. */
  async read(key: string): Promise<{ url?: string; body?: Buffer }> {
    if (this.mode === 's3') {
      return { url: await getSignedUrl(this.client(), new GetObjectCommand({ Bucket: env().S3_BUCKET, Key: key }), { expiresIn: 300 }) };
    }
    if (this.mode === 'local') return { body: await readFile(this.localPath(key)) };
    throw Errors.custom('INTEGRATION_NOT_CONFIGURED', 503, 'File storage is not configured');
  }

  private localPath(key: string) {
    const root = resolve(env().STORAGE_DIR);
    const p = resolve(join(root, key));
    if (!p.startsWith(root + '/')) throw Errors.forbidden('Invalid storage key');
    return p;
  }

  private client() {
    const e = env();
    this.s3 ??= new S3Client({
      region: e.S3_REGION,
      endpoint: e.S3_ENDPOINT || undefined,
      forcePathStyle: !!e.S3_ENDPOINT,
      credentials: { accessKeyId: e.S3_ACCESS_KEY!, secretAccessKey: e.S3_SECRET_KEY! },
    });
    return this.s3;
  }
}
