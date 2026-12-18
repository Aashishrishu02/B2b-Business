import { createHash } from 'node:crypto';
import { RankingProviderType } from '../../generated/prisma/enums.js';
import {
  normalizeDomainHost,
  type RankingProviderPort,
  type RankingSearchRequest,
  type RankingSearchResult,
} from './ranking-provider.interface.js';

/**
 * Deterministic test-only ranking provider.
 * Never enabled in live deployments unless explicitly injected or `NODE_ENV=test` with `RANKING_PROVIDER=mock`.
 */
export class DeterministicMockRankingProvider implements RankingProviderPort {
  readonly providerType = RankingProviderType.MOCK;

  isConfigured(): boolean {
    return process.env.NODE_ENV === 'test';
  }

  async checkKeywordRank(
    req: RankingSearchRequest,
  ): Promise<RankingSearchResult> {
    const host = normalizeDomainHost(req.targetDomain);
    const digest = createHash('sha256')
      .update(`${host}|${req.keyword.toLowerCase()}|${req.deviceType}|${req.searchLocation.toLowerCase()}`)
      .digest();
    const pos = (digest[0] % 25) + 1;
    const packPos = (digest[1] % 5) < 3 ? (digest[1] % 3) + 1 : null;

    return {
      found: true,
      position: pos,
      localPackPosition: packPos,
      matchedUrl: `https://${host}/`,
      checkUrl: null,
      providerName: RankingProviderType.MOCK,
      isMockData: true,
      rawStatusNote: 'Deterministic test-only ranking snapshot',
    };
  }
}
