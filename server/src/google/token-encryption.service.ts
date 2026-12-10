import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const VERSION_PREFIX = 'v1';

function deriveTokenKey(secretMaterial: string): Buffer {
  const ikm = Buffer.from(secretMaterial, 'utf8');
  return Buffer.from(
    hkdfSync(
      'sha256',
      ikm,
      Buffer.from('b2b-gbp-oauth-salt', 'utf8'),
      Buffer.from('google-oauth-token-encryption-v1', 'utf8'),
      32,
    ),
  );
}

@Injectable()
export class TokenEncryptionService {
  private readonly logger = new Logger(TokenEncryptionService.name);
  private readonly key: Buffer;
  private readonly fallbackKeys: Buffer[];

  constructor(configService: ConfigService) {
    const nodeEnv =
      configService.get<string>('nodeEnv') ?? process.env.NODE_ENV ?? 'development';
    const dedicatedKey = configService.get<string>('google.tokenEncryptionKey');
    const legacyKey = configService.get<string>('google.tokenEncryptionLegacyKey');
    const fallbackSecret = configService.getOrThrow<string>('jwt.accessSecret');

    if (nodeEnv === 'production') {
      if (!dedicatedKey || dedicatedKey.length < 32) {
        throw new Error(
          'GOOGLE_TOKEN_ENCRYPTION_KEY is required in production and must be at least 32 characters long',
        );
      }
      if (dedicatedKey === fallbackSecret) {
        throw new Error(
          'GOOGLE_TOKEN_ENCRYPTION_KEY in production must be distinct from JWT_ACCESS_SECRET',
        );
      }
    } else if (!dedicatedKey) {
      this.logger.warn(
        'GOOGLE_TOKEN_ENCRYPTION_KEY is not set; deriving token encryption key via HKDF from JWT_ACCESS_SECRET (non-production fallback). Configure a dedicated GOOGLE_TOKEN_ENCRYPTION_KEY before production.',
      );
    }

    const primaryMaterial = dedicatedKey || fallbackSecret;
    this.key = deriveTokenKey(primaryMaterial);
    this.fallbackKeys = [];
    if (legacyKey && legacyKey !== primaryMaterial) {
      this.fallbackKeys.push(deriveTokenKey(legacyKey));
    }
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, this.key, iv, {
      authTagLength: AUTH_TAG_LENGTH,
    });
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    return [
      VERSION_PREFIX,
      iv.toString('base64url'),
      tag.toString('base64url'),
      encrypted.toString('base64url'),
    ].join(':');
  }

  decrypt(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
      throw new Error('Unsupported encrypted token format');
    }

    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');

    try {
      return this.decryptWithKey(this.key, iv, tag, ciphertext);
    } catch (primaryErr) {
      for (const fallbackKey of this.fallbackKeys) {
        try {
          return this.decryptWithKey(fallbackKey, iv, tag, ciphertext);
        } catch {
          // Try remaining fallback keys cleanly
        }
      }
      throw primaryErr;
    }
  }

  private decryptWithKey(
    key: Buffer,
    iv: Buffer,
    tag: Buffer,
    ciphertext: Buffer,
  ): string {
    const decipher = createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH,
    });
    decipher.setAuthTag(tag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }
}
