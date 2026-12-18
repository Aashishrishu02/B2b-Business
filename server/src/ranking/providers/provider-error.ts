import { ServiceUnavailableException } from '@nestjs/common';

const messages = {
  INVALID_CREDENTIALS:
    'Ranking credentials were rejected. Ask an administrator to check provider access.',
  QUOTA_EXCEEDED:
    'Ranking provider quota exhausted. Check the account limit before retrying.',
  UNAVAILABLE: 'Ranking provider unavailable. Try again later.',
};

export class ProviderError extends ServiceUnavailableException {
  constructor(readonly reason: keyof typeof messages) {
    super({ code: 'RANKING_PROVIDER_' + reason, message: messages[reason] });
  }
}

export function providerFailure(status: number, detail = '') {
  if (
    [401, 403, 40100, 40101, 40102, 40103, 40104].includes(status) ||
    /invalid.*key|unauthorized|authentication failed/i.test(detail)
  )
    return new ProviderError('INVALID_CREDENTIALS');
  if (
    [402, 429, 40200, 40202, 40203, 40205, 40206].includes(status) ||
    /quota|run out of searches|rate limit|out of searches/i.test(detail)
  )
    return new ProviderError('QUOTA_EXCEEDED');
  return new ProviderError('UNAVAILABLE');
}

export function storedProviderFailure(
  message: string | null,
  fallback: string,
) {
  return !message
    ? null
    : Object.values(messages).includes(message)
      ? message
      : fallback;
}
