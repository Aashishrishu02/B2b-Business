# Google OAuth Token Encryption & Key Rotation Procedure

## Overview

`TokenEncryptionService` encrypts all Google OAuth access tokens, refresh tokens, and account tokens at rest using AES-256-GCM (`v1:<iv>:<authTag>:<ciphertext>`) with a 256-bit key derived via HKDF-SHA256.

## Environment Rules

- `GOOGLE_TOKEN_ENCRYPTION_KEY` (required in `NODE_ENV=production`, minimum 32 characters): Primary encryption key material. In production, startup fails closed if this variable is missing or matches `JWT_ACCESS_SECRET` or `JWT_REFRESH_SECRET`.
- `GOOGLE_TOKEN_ENCRYPTION_LEGACY_KEY` (optional, minimum 32 characters): Secondary decryption-only key used exclusively when migrating off an older key or rotating keys without invalidating existing `GoogleConnection` / `GoogleAccount` ciphertexts.
- Local `development` and `test` environments retain the HKDF fallback from `JWT_ACCESS_SECRET` only when `GOOGLE_TOKEN_ENCRYPTION_KEY` is omitted, while logging a startup warning.

## Safe Migration From Legacy Fallback (or Key Rotation)

Never overwrite `GOOGLE_TOKEN_ENCRYPTION_KEY` in place while existing ciphertexts were encrypted under another key without a fallback configured. Doing so causes AES-GCM authentication tag verification to fail on token refresh.

1. Generate a new dedicated random key (`>= 32` characters, distinct from `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`):
   ```bash
   openssl rand -base64 36
   ```
2. Set environment variables for zero-downtime migration / rotation:
   - Set `GOOGLE_TOKEN_ENCRYPTION_LEGACY_KEY` to the previous key material (if migrating off the pre-hardening fallback, that is the existing `JWT_ACCESS_SECRET` value; if rotating keys, it is the prior `GOOGLE_TOKEN_ENCRYPTION_KEY`).
   - Set `GOOGLE_TOKEN_ENCRYPTION_KEY` to the newly generated key.
3. Deploy the backend:
   - New OAuth connections and refreshed tokens encrypt immediately using `GOOGLE_TOKEN_ENCRYPTION_KEY`.
   - Existing connections decrypt with `GOOGLE_TOKEN_ENCRYPTION_KEY` first and transparently fall back to `GOOGLE_TOKEN_ENCRYPTION_LEGACY_KEY`.
4. Re-encrypt remaining stored `GoogleConnection` and `GoogleAccount` rows (`accessTokenEncrypted` and `refreshTokenEncrypted`) in an isolated maintenance job or script, verify decryption under the primary key alone, and then remove `GOOGLE_TOKEN_ENCRYPTION_LEGACY_KEY`.
