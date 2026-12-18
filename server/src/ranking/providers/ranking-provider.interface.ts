import type {
  RankingDeviceType,
  RankingProviderType,
} from '../../generated/prisma/enums.js';

export interface RankingSearchRequest {
  keyword: string;
  targetDomain: string;
  googleRegion: string;
  languageCode: string;
  countryCode: string;
  deviceType: RankingDeviceType;
  searchLocation: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface RankingSearchResult {
  found: boolean;
  position: number | null;
  localPackPosition: number | null;
  matchedUrl: string | null;
  checkUrl: string | null;
  providerName: RankingProviderType;
  isMockData: boolean;
  rawStatusNote?: string;
}

export interface RankingProviderStatus {
  configured: boolean;
  provider: RankingProviderType;
  mode: 'LIVE' | 'PAUSED' | 'UNCONFIGURED' | 'MOCK_TEST';
  reason: string;
  supportedProviders: Array<{
    provider: RankingProviderType;
    label: string;
    configured: boolean;
    docsReference: string;
  }>;
}

export interface RankingProviderPort {
  readonly providerType: RankingProviderType;
  isConfigured(): boolean;
  checkKeywordRank(req: RankingSearchRequest): Promise<RankingSearchResult>;
}

export function normalizeDomainHost(input: string): string {
  const cleaned = input.trim().toLowerCase();
  try {
    const withScheme = cleaned.includes('://') ? cleaned : `https://${cleaned}`;
    return new URL(withScheme).hostname.replace(/^www\./, '');
  } catch {
    return cleaned.replace(/^www\./, '').split('/')[0] ?? cleaned;
  }
}

export function matchesTargetDomain(
  candidateUrl: string | undefined | null,
  targetDomain: string,
): boolean {
  if (!candidateUrl) return false;
  const targetHost = normalizeDomainHost(targetDomain);
  const candidateHost = normalizeDomainHost(candidateUrl);
  if (!targetHost || !candidateHost) return false;
  return (
    candidateHost === targetHost || candidateHost.endsWith(`.${targetHost}`)
  );
}

export function isPlaceholderSecret(val?: string): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  const upper = trimmed.toUpperCase();
  return (
    upper.startsWith('YOUR_') ||
    upper.includes('PLACEHOLDER') ||
    upper.includes('CHANGEME')
  );
}
