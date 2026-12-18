import type { ProviderError } from './provider-error.js';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RankingProviderType } from '../../generated/prisma/enums.js';
import { DataForSeoRankingAdapter } from './dataforseo-ranking.adapter.js';
import { DeterministicMockRankingProvider } from './mock-ranking.provider.js';
import type {
  RankingProviderPort,
  RankingProviderStatus,
} from './ranking-provider.interface.js';
import { SerpApiRankingAdapter } from './serpapi-ranking.adapter.js';

@Injectable()
export class RankingProviderRegistry {
  private readonly mockProvider = new DeterministicMockRankingProvider();

  constructor(
    private readonly configService: ConfigService,
    private readonly dataForSeo: DataForSeoRankingAdapter,
    private readonly serpApi: SerpApiRankingAdapter,
  ) {}

  private blocked?: { error: ProviderError; until: number };

  pause(error: ProviderError) {
    const delay =
      error.reason === 'INVALID_CREDENTIALS'
        ? Infinity
        : error.reason === 'QUOTA_EXCEEDED'
          ? 60 * 60_000
          : 15 * 60_000;
    this.blocked = { error, until: Date.now() + delay };
  }

  resolveProvider(): ReturnType<RankingProviderRegistry['configuredProvider']> {
    const result = this.configuredProvider();
    if (this.blocked && this.blocked.until > Date.now()) {
      return {
        adapter: null,
        status: {
          ...result.status,
          mode: 'PAUSED',
          reason: this.blocked.error.message,
        },
      };
    }
    return result;
  }

  private configuredProvider(): {
    adapter: RankingProviderPort | null;
    status: RankingProviderStatus;
  } {
    const preferred = (this.configService.get<string>('RANKING_PROVIDER') ?? '')
      .trim()
      .toLowerCase();

    const supportedProviders: RankingProviderStatus['supportedProviders'] = [
      {
        provider: RankingProviderType.DATAFORSEO,
        label: 'DataForSEO (Google Organic & Maps SERP v3)',
        configured: this.dataForSeo.isConfigured(),
        docsReference: 'https://docs.dataforseo.com/v3/serp/google/overview/',
      },
      {
        provider: RankingProviderType.SERPAPI,
        label: 'SerpApi (Google Search & Local Pack API)',
        configured: this.serpApi.isConfigured(),
        docsReference: 'https://serpapi.com/search-api',
      },
    ];

    if (preferred === 'mock' && process.env.NODE_ENV === 'test') {
      return {
        adapter: this.mockProvider,
        status: {
          configured: true,
          provider: RankingProviderType.MOCK,
          mode: 'MOCK_TEST',
          reason: 'Deterministic test mock provider active (NODE_ENV=test).',
          supportedProviders,
        },
      };
    }

    if (
      (preferred === 'dataforseo' || !preferred) &&
      this.dataForSeo.isConfigured()
    ) {
      return {
        adapter: this.dataForSeo,
        status: {
          configured: true,
          provider: RankingProviderType.DATAFORSEO,
          mode: 'LIVE',
          reason: 'Configured with DataForSEO SERP API credentials.',
          supportedProviders,
        },
      };
    }

    if (
      (preferred === 'serpapi' || !preferred) &&
      this.serpApi.isConfigured()
    ) {
      return {
        adapter: this.serpApi,
        status: {
          configured: true,
          provider: RankingProviderType.SERPAPI,
          mode: 'LIVE',
          reason: 'Configured with SerpApi credentials.',
          supportedProviders,
        },
      };
    }

    return {
      adapter: null,
      status: {
        configured: false,
        provider: RankingProviderType.NONE,
        mode: 'UNCONFIGURED',
        reason:
          'No live rank-tracking provider credentials configured. Configure DATAFORSEO_LOGIN/PASSWORD or SERPAPI_API_KEY to enable automated rank checks. Direct Google scraping is disabled.',
        supportedProviders,
      },
    };
  }
}
