import { ProviderError, providerFailure } from './provider-error.js';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  RankingDeviceType,
  RankingProviderType,
} from '../../generated/prisma/enums.js';
import {
  isPlaceholderSecret,
  matchesTargetDomain,
  type RankingProviderPort,
  type RankingSearchRequest,
  type RankingSearchResult,
} from './ranking-provider.interface.js';

@Injectable()
export class SerpApiRankingAdapter implements RankingProviderPort {
  readonly providerType = RankingProviderType.SERPAPI;

  constructor(private readonly configService: ConfigService) {}

  private apiKey(): string {
    return this.configService.get<string>('SERPAPI_API_KEY')?.trim() ?? '';
  }

  isConfigured(): boolean {
    return !isPlaceholderSecret(this.apiKey());
  }

  async checkKeywordRank(
    req: RankingSearchRequest,
  ): Promise<RankingSearchResult> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException({
        message: 'SerpApi API key is not configured.',
        code: 'RANKING_PROVIDER_NOT_CONFIGURED',
      });
    }

    // Official SerpApi Google Search endpoint parameters
    const qs = new URLSearchParams({
      engine: 'google',
      q: req.keyword,
      google_domain: req.googleRegion || 'google.com',
      hl: req.languageCode || 'en',
      gl: req.countryCode || 'us',
      device:
        req.deviceType === RankingDeviceType.MOBILE ? 'mobile' : 'desktop',
      num: '100',
      api_key: this.apiKey(),
    });
    if (req.searchLocation.trim()) {
      qs.set('location', req.searchLocation.trim());
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(
        `https://serpapi.com/search.json?${qs.toString()}`,
        {
          method: 'GET',
          signal: controller.signal,
        },
      );
      clearTimeout(timeout);

      if (!response.ok) {
        throw providerFailure(response.status);
      }

      const json = (await response.json()) as {
        error?: string;
        search_metadata?: { google_url?: string; status?: string };
        organic_results?: Array<{ position?: number; link?: string }>;
        local_results?: {
          places?: Array<{
            position?: number;
            links?: { website?: string };
            website?: string;
          }>;
        };
      };

      if (json.error || json.search_metadata?.status !== 'Success') {
        throw providerFailure(0, json.error);
      }
      const organicMatch = (json.organic_results ?? []).find((r) =>
        matchesTargetDomain(r.link, req.targetDomain),
      );
      const localMatch = (json.local_results?.places ?? []).find((p) =>
        matchesTargetDomain(p.links?.website ?? p.website, req.targetDomain),
      );

      return {
        found: Boolean(organicMatch || localMatch),
        position: organicMatch?.position ?? null,
        localPackPosition: localMatch?.position ?? null,
        matchedUrl: organicMatch?.link ?? null,
        checkUrl: json.search_metadata?.google_url ?? null,
        providerName: this.providerType,
        isMockData: false,
      };
    } catch (err) {
      clearTimeout(timeout);
      throw err instanceof ProviderError
        ? err
        : new ProviderError('UNAVAILABLE');
    }
  }
}
