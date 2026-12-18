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
export class DataForSeoRankingAdapter implements RankingProviderPort {
  readonly providerType = RankingProviderType.DATAFORSEO;

  constructor(private readonly configService: ConfigService) {}

  private credentials() {
    const login = this.configService.get<string>('DATAFORSEO_LOGIN');
    const password = this.configService.get<string>('DATAFORSEO_PASSWORD');
    return { login: login?.trim() ?? '', password: password?.trim() ?? '' };
  }

  isConfigured(): boolean {
    const { login, password } = this.credentials();
    return !isPlaceholderSecret(login) && !isPlaceholderSecret(password);
  }

  async checkKeywordRank(
    req: RankingSearchRequest,
  ): Promise<RankingSearchResult> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException({
        message: 'DataForSEO credentials are not configured.',
        code: 'RANKING_PROVIDER_NOT_CONFIGURED',
      });
    }

    const { login, password } = this.credentials();
    const basic = Buffer.from(`${login}:${password}`).toString('base64');
    const isMobile = req.deviceType === RankingDeviceType.MOBILE;

    // Official DataForSEO v3 Google Organic SERP Live endpoint
    const payload = [
      {
        keyword: req.keyword,
        se_domain: req.googleRegion || 'google.com',
        language_code: req.languageCode || 'en',
        ...(typeof req.latitude === 'number' &&
        typeof req.longitude === 'number'
          ? {
              location_coordinate: `${req.latitude.toFixed(6)},${req.longitude.toFixed(6)},500`,
            }
          : { location_name: req.searchLocation }),
        device: isMobile ? 'mobile' : 'desktop',
        os: isMobile ? 'android' : 'windows',
        depth: 100,
      },
    ];

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(
        'https://api.dataforseo.com/v3/serp/google/organic/live/advanced',
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basic}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        },
      );
      clearTimeout(timeout);

      if (!response.ok) {
        throw providerFailure(response.status);
      }

      const json = (await response.json()) as {
        status_code?: number;
        tasks?: Array<{
          status_code?: number;
          status_message?: string;
          result?: Array<{
            check_url?: string;
            items?: Array<{
              type?: string;
              rank_absolute?: number;
              rank_group?: number;
              domain?: string;
              url?: string;
              items?: Array<{
                url?: string;
                domain?: string;
                rank_absolute?: number;
              }>;
            }>;
          }>;
        }>;
      };

      const task = json.tasks?.[0];
      const firstResult = task?.result?.[0];
      // A successful HTTP response can still carry a failed paid task.
      const status = task?.status_code ?? json.status_code;
      if (status !== 20000 || !firstResult) throw providerFailure(status ?? 0);
      const items = firstResult.items ?? [];

      let organicPos: number | null = null;
      let matchedUrl: string | null = null;
      let localPackPos: number | null = null;

      for (const item of items) {
        if (
          organicPos === null &&
          item.type === 'organic' &&
          matchesTargetDomain(item.url ?? item.domain, req.targetDomain)
        ) {
          organicPos = item.rank_absolute ?? item.rank_group ?? null;
          matchedUrl = item.url ?? null;
        }
        if (localPackPos === null && item.type === 'local_pack') {
          const subIdx = (item.items ?? []).findIndex((sub) =>
            matchesTargetDomain(sub.url ?? sub.domain, req.targetDomain),
          );
          if (subIdx >= 0) {
            localPackPos = subIdx + 1;
          }
        }
      }

      return {
        found: organicPos !== null || localPackPos !== null,
        position: organicPos,
        localPackPosition: localPackPos,
        matchedUrl,
        checkUrl: firstResult?.check_url ?? null,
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
