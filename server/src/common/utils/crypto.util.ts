import {
  argon2,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const argon2Async = promisify(argon2);

const ARGON2_MEMORY_KIB = 65536; // 64 MiB
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;
const ARGON2_SALT_LENGTH = 16;

function toUnpaddedBase64(buf: Buffer): string {
  return buf.toString('base64').replace(/=+$/g, '');
}

function fromUnpaddedBase64(b64: string): Buffer {
  const padLen = (4 - (b64.length % 4)) % 4;
  return Buffer.from(b64 + '='.repeat(padLen), 'base64');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(ARGON2_SALT_LENGTH);
  const derived = await argon2Async('argon2id', {
    message: password,
    nonce: salt,
    memory: ARGON2_MEMORY_KIB,
    passes: ARGON2_PASSES,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LENGTH,
  });

  return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${toUnpaddedBase64(salt)}$${toUnpaddedBase64(derived)}`;
}

export async function verifyPassword(
  password: string,
  encodedHash: string,
): Promise<boolean> {
  const parts = encodedHash.split('$');
  if (parts.length !== 6 || parts[1] !== 'argon2id') {
    return false;
  }

  const versionPart = parts[2];
  const paramsPart = parts[3];
  const saltB64 = parts[4];
  const hashB64 = parts[5];

  if (versionPart !== 'v=19' || !paramsPart || !saltB64 || !hashB64) {
    return false;
  }

  const paramMap = new Map<string, number>();
  for (const pair of paramsPart.split(',')) {
    const [key, value] = pair.split('=');
    const num = Number(value);
    if (!key || !Number.isInteger(num) || num <= 0) {
      return false;
    }
    paramMap.set(key, num);
  }

  const memory = paramMap.get('m');
  const passes = paramMap.get('t');
  const parallelism = paramMap.get('p');

  if (!memory || !passes || !parallelism) {
    return false;
  }

  const salt = fromUnpaddedBase64(saltB64);
  const expectedHash = fromUnpaddedBase64(hashB64);

  if (salt.length === 0 || expectedHash.length === 0) {
    return false;
  }

  const derived = await argon2Async('argon2id', {
    message: password,
    nonce: salt,
    memory,
    passes,
    parallelism,
    tagLength: expectedHash.length,
  });

  if (derived.length !== expectedHash.length) {
    return false;
  }

  return timingSafeEqual(derived, expectedHash);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function generateOpaqueToken(byteLength = 48): string {
  return randomBytes(byteLength).toString('base64url');
}

export function generateUuid(): string {
  return randomUUID();
}

let dummyHashPromise: Promise<string> | null = null;

export async function verifyDummyPassword(password: string): Promise<void> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('constant-time-dummy-password-guard');
  }
  const dummyHash = await dummyHashPromise;
  await verifyPassword(password, dummyHash);
}
