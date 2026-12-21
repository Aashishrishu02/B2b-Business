import { Injectable, BadRequestException } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

export interface StorageDescriptor {
  provider: 'local' | 'cloudinary' | 's3';
  persistent: boolean;
  ephemeralWarning: string | null;
}

export interface StoredAssetResult {
  storageKey: string;
  provider: 'local' | 'cloudinary' | 's3';
  persistent: boolean;
  publicUrl?: string;
  publicId?: string;
}

export abstract class AssetStorage {
  abstract put(key: string, data: Buffer): Promise<void>;
  abstract get(key: string): Promise<Buffer>;
}

function hmacSha256(key: Buffer | string, msg: string): Buffer {
  return createHmac('sha256', key).update(msg).digest();
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function sha1Hex(str: string): string {
  return createHash('sha1').update(str).digest('hex');
}

@Injectable()
export class LocalAssetStorage extends AssetStorage {
  private root = join(process.cwd(), 'uploads', 'studio');

  getDescriptor(): StorageDescriptor {
    const providerEnv = (process.env.MEDIA_STORAGE_PROVIDER ?? '').trim().toLowerCase();
    const hasCloudinary = Boolean(
      process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
        process.env.CLOUDINARY_API_KEY?.trim() &&
        process.env.CLOUDINARY_API_SECRET?.trim(),
    );
    if (providerEnv === 'cloudinary' || (providerEnv === '' && hasCloudinary)) {
      if (!hasCloudinary) {
        return {
          provider: 'local',
          persistent: false,
          ephemeralWarning:
            'MEDIA_STORAGE_PROVIDER=cloudinary is set, but CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET are incomplete.',
        };
      }
      return { provider: 'cloudinary', persistent: true, ephemeralWarning: null };
    }

    const hasS3 = Boolean(
      process.env.S3_BUCKET?.trim() &&
        process.env.S3_ACCESS_KEY_ID?.trim() &&
        process.env.S3_SECRET_ACCESS_KEY?.trim() &&
        process.env.S3_ENDPOINT?.trim(),
    );
    if (providerEnv === 's3' || providerEnv === 'r2' || (providerEnv === '' && hasS3)) {
      return { provider: 's3', persistent: hasS3, ephemeralWarning: null };
    }

    const isRender = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID);
    return {
      provider: 'local',
      persistent: !isRender,
      ephemeralWarning: isRender
        ? 'Render ephemeral filesystem is currently storing uploaded studio files; configure Cloudinary, Cloudflare R2, or Amazon S3 for persistent storage across deploys.'
        : 'Local filesystem storage is active (uploads/studio). Configure Cloudinary, Cloudflare R2, or Amazon S3 for persistent cloud object storage in deployed environments.',
    };
  }

  async put(key: string, data: Buffer): Promise<void> {
    await this.putObject(key, data);
  }

  async putObject(
    key: string,
    data: Buffer,
    opts?: {
      mimeType?: string;
      filename?: string;
      organizationId?: string;
      locationId?: string;
    },
  ): Promise<StoredAssetResult> {
    const desc = this.getDescriptor();
    if (desc.provider === 'cloudinary') {
      const cloudName = process.env.CLOUDINARY_CLOUD_NAME!.trim();
      const apiKey = process.env.CLOUDINARY_API_KEY!.trim();
      const apiSecret = process.env.CLOUDINARY_API_SECRET!.trim();
      const timestamp = Math.floor(Date.now() / 1000);
      const scopePrefix =
        opts?.organizationId && opts?.locationId
          ? `meridian-studio/${opts.organizationId}/${opts.locationId}`
          : 'meridian-studio';
      const publicId = `${scopePrefix}/${key}`;
      const toSign = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
      const signature = sha1Hex(toSign);
      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array(data)], {
          type: opts?.mimeType || 'application/octet-stream',
        }),
        opts?.filename || `${key}.bin`,
      );
      form.append('api_key', apiKey);
      form.append('timestamp', String(timestamp));
      form.append('public_id', publicId);
      form.append('signature', signature);
      const isVideo = Boolean(opts?.mimeType?.startsWith('video/'));
      const resourceType = isVideo ? 'video' : 'image';
      const resp = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/upload`,
        { method: 'POST', body: form },
      );
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        throw new BadRequestException(
          `Cloudinary upload failed (${resp.status}): ${text.slice(0, 200)}`,
        );
      }
      const json = (await resp.json()) as { secure_url?: string; public_id?: string };
      return {
        storageKey: key,
        provider: 'cloudinary',
        persistent: true,
        publicUrl: json.secure_url,
        publicId: json.public_id || publicId,
      };
    }

    if (desc.provider === 's3') {
      const endpoint = process.env.S3_ENDPOINT!.replace(/\/+$/, '');
      const bucket = process.env.S3_BUCKET!;
      const region = process.env.S3_REGION || 'auto';
      const accessKey = process.env.S3_ACCESS_KEY_ID!;
      const secretKey = process.env.S3_SECRET_ACCESS_KEY!;
      const url = new URL(`${endpoint}/${bucket}/studio/${key}`);
      const payloadHash = sha256Hex(data);
      const now = new Date();
      const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
      const dateStamp = amzDate.slice(0, 8);
      const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
      const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
      const canonicalRequest = `PUT\n${url.pathname}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
      const scope = `${dateStamp}/${region}/s3/aws4_request`;
      const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalRequest)}`;
      const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
      const kRegion = hmacSha256(kDate, region);
      const kService = hmacSha256(kRegion, 's3');
      const kSigning = hmacSha256(kService, 'aws4_request');
      const sig = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
      const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${sig}`;

      const resp = await fetch(url.toString(), {
        method: 'PUT',
        headers: {
          'Content-Type': opts?.mimeType || 'application/octet-stream',
          'x-amz-date': amzDate,
          'x-amz-content-sha256': payloadHash,
          Authorization: authorization,
        },
        body: new Uint8Array(data),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        throw new BadRequestException(
          `Object storage upload failed (${resp.status}): ${text.slice(0, 200)}`,
        );
      }
      const publicBase = (process.env.S3_PUBLIC_BASE_URL || '').replace(/\/+$/, '');
      return {
        storageKey: key,
        provider: 's3',
        persistent: true,
        publicUrl: publicBase ? `${publicBase}/studio/${key}` : undefined,
      };
    }

    await mkdir(this.root, { recursive: true });
    await writeFile(join(this.root, key), data);
    return {
      storageKey: key,
      provider: 'local',
      persistent: desc.persistent,
    };
  }

  async get(key: string): Promise<Buffer> {
    if (!/^[a-f0-9-]+$/.test(key)) throw new BadRequestException();
    return readFile(join(this.root, key));
  }

  async getObject(key: string, publicUrl?: string | null): Promise<Buffer> {
    if (!/^[a-f0-9-]+$/.test(key)) throw new BadRequestException();
    try {
      return await readFile(join(this.root, key));
    } catch (err) {
      if (publicUrl && /^https:\/\//i.test(publicUrl)) {
        const resp = await fetch(publicUrl);
        if (resp.ok) {
          return Buffer.from(await resp.arrayBuffer());
        }
      }
      throw err;
    }
  }

  async deleteObject(
    key: string,
    metadata?: { storageProvider?: string; publicId?: string; publicUrl?: string; mimeType?: string } | null,
  ): Promise<void> {
    if (!/^[a-f0-9-]+$/.test(key)) throw new BadRequestException();
    const provider = metadata?.storageProvider;
    const isCloudinary =
      provider === 'cloudinary' ||
      (metadata?.publicUrl && metadata.publicUrl.includes('res.cloudinary.com'));

    if (isCloudinary) {
      const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
      const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
      const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
      if (cloudName && apiKey && apiSecret) {
        const publicId = metadata?.publicId || `meridian-studio/${key}`;
        const timestamp = Math.floor(Date.now() / 1000);
        const signature = sha1Hex(
          `invalidate=true&public_id=${publicId}&timestamp=${timestamp}${apiSecret}`,
        );
        const form = new FormData();
        form.append('invalidate', 'true');
        form.append('public_id', publicId);
        form.append('api_key', apiKey);
        form.append('timestamp', String(timestamp));
        form.append('signature', signature);
        const isVideo = Boolean(
          metadata?.mimeType?.startsWith('video/') ||
            metadata?.publicUrl?.includes('/video/upload/'),
        );
        const resourceType = isVideo ? 'video' : 'image';
        const resp = await fetch(
          `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/destroy`,
          { method: 'POST', body: form },
        );
        if (!resp.ok) {
          const text = await resp.text().catch(() => '');
          throw new BadRequestException(
            `Cloudinary delete failed (${resp.status}): ${text.slice(0, 200)}`,
          );
        }
      }
      return;
    }

    await rm(join(this.root, key), { force: true }).catch(() => undefined);
  }
}
