import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

export class TenantAccessDeniedException extends ForbiddenException {
  constructor(message = 'You do not have access to this organization') {
    super(message);
  }
}

export class DeliveryProviderNotConfiguredException extends ServiceUnavailableException {
  constructor(
    channel: 'email' | 'sms' = 'email',
    message?: string,
  ) {
    super(
      message ??
        `Delivery provider for ${channel} is not configured. Please configure a real delivery provider before sending ${channel} messages.`,
    );
  }
}

export class InvalidTokenException extends UnauthorizedException {
  constructor(message = 'Invalid or expired token') {
    super(message);
  }
}

export class TokenReuseDetectedException extends UnauthorizedException {
  constructor(
    message = 'Refresh token reuse detected. All sessions in this family have been revoked.',
  ) {
    super(message);
  }
}

export class QuotaExceededException extends ForbiddenException {
  constructor(metricType: string, limit: number) {
    super(`Organization quota exceeded for ${metricType} (limit: ${limit})`);
  }
}
