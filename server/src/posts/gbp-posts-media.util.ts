import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { Auth } from 'googleapis';
import { GoogleConnectionStatus, OrganizationStatus } from '../generated/prisma/enums.js';
import type { GoogleOAuthService } from '../google/google-oauth.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { zone } from './studio-clock.js';

export interface AuthorizedGbpLocationContext {
  auth: Auth.OAuth2Client;
  organization: { id: string; name: string; status: OrganizationStatus };
  location: {
    id: string;
    organizationId: string;
    name: string;
    googleLocationId: string;
    googleResourceName: string;
  };
  googleAccount: {
    id: string;
    organizationId: string;
    accountResourceName: string;
    googleEmail: string | null;
  };
  connection: {
    id: string;
    organizationId: string;
    status: GoogleConnectionStatus;
    googleEmail: string | null;
  };
}

const LANGUAGE_MAP: Record<string, string> = {
  english: 'en',
  hindi: 'hi',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  portuguese: 'pt',
  italian: 'it',
  japanese: 'ja',
  arabic: 'ar',
};

export function normalizeGoogleLanguageCode(lang?: string | null): string {
  const raw = (lang ?? '').trim();
  if (!raw) return 'en';
  const mapped = LANGUAGE_MAP[raw.toLowerCase()];
  if (mapped) return mapped;
  if (/^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(raw)) return raw;
  return 'en';
}

export function mapMeridianTopicTypeToGoogle(
  topicType?: string | null,
): 'STANDARD' | 'EVENT' | 'OFFER' {
  const normalized = (topicType ?? 'UPDATE').trim().toUpperCase();
  if (normalized === 'EVENT') return 'EVENT';
  if (normalized === 'OFFER') return 'OFFER';
  return 'STANDARD';
}

export function toGoogleScheduleDateTime(iso: string, timeZone: string) {
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) {
    throw new BadRequestException('Invalid event/offer schedule date');
  }
  const tz = zone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(parsed);
  const num = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    date: {
      year: num('year'),
      month: num('month'),
      day: num('day'),
    },
    time: {
      hours: num('hour'),
      minutes: num('minute'),
      seconds: num('second'),
    },
  };
}

export function isGooglePublicHttpsUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function buildGoogleLocalPostPayload(
  post: {
    topicType?: string | null;
    summary?: string | null;
    languageCode?: string | null;
    studioData?: Record<string, any> | null;
  },
  resolvedImageUrl?: string | null,
): Record<string, unknown> {
  const d = (post.studioData ?? {}) as Record<string, any>;
  const topicType = mapMeridianTopicTypeToGoogle(post.topicType || d.type);
  const summary = String(post.summary ?? d.caption ?? '').trim();
  if (!summary || summary.length > 1500) {
    throw new BadRequestException(
      'Google post summary must contain 1–1500 characters',
    );
  }

  const payload: Record<string, unknown> = {
    languageCode: normalizeGoogleLanguageCode(post.languageCode || d.language),
    topicType,
    summary,
  };

  const cta = String(d.cta ?? 'NONE').trim().toUpperCase();
  if (cta && cta !== 'NONE') {
    if (cta === 'CALL') {
      payload.callToAction = { actionType: 'CALL' };
    } else if (
      ['BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP'].includes(cta)
    ) {
      if (!d.ctaUrl || !/^https?:\/\//i.test(String(d.ctaUrl))) {
        throw new BadRequestException(`CTA ${cta} requires a valid http(s) URL`);
      }
      payload.callToAction = { actionType: cta, url: String(d.ctaUrl).trim() };
    }
  }

  if (topicType === 'EVENT' || topicType === 'OFFER') {
    if (!d.title || !d.startsAt || !d.endsAt) {
      throw new BadRequestException(
        `${topicType} posts require title, start date, and end date`,
      );
    }
    const tz = zone(d.timezone);
    const start = toGoogleScheduleDateTime(String(d.startsAt), tz);
    const end = toGoogleScheduleDateTime(String(d.endsAt), tz);
    payload.event = {
      title: String(d.title).trim(),
      schedule: {
        startDate: start.date,
        startTime: start.time,
        endDate: end.date,
        endTime: end.time,
      },
    };
  }

  if (topicType === 'OFFER') {
    const offer: Record<string, string> = {};
    const coupon = d.coupon ?? d.couponCode;
    const redemptionUrl = d.redemptionUrl ?? d.redeemOnlineUrl;
    const terms = d.terms ?? d.termsConditions;
    if (coupon) offer.couponCode = String(coupon).trim();
    if (redemptionUrl) {
      const trimmed = String(redemptionUrl).trim();
      if (!/^https?:\/\//i.test(trimmed)) {
        throw new BadRequestException('Offer redemption URL must start with http:// or https://');
      }
      offer.redeemOnlineUrl = trimmed;
    }
    if (terms) offer.termsConditions = String(terms).trim();
    if (Object.keys(offer).length > 0) {
      payload.offer = offer;
    }
  }

  if (resolvedImageUrl) {
    payload.media = [
      {
        mediaFormat: 'PHOTO',
        sourceUrl: resolvedImageUrl,
      },
    ];
  }

  return payload;
}

export async function resolveAuthorizedGbpLocationContext(
  prisma: PrismaService,
  oauthService: GoogleOAuthService,
  organizationId: string,
  locationId: string,
): Promise<AuthorizedGbpLocationContext> {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, status: true },
  });
  if (!organization || organization.status !== OrganizationStatus.ACTIVE) {
    throw new ForbiddenException(
      'Publishing is only permitted for ACTIVE businesses',
    );
  }

  const location = await prisma.location.findFirst({
    where: { id: locationId, organizationId, isActive: true },
    include: {
      googleAccount: {
        include: {
          googleConnection: true,
        },
      },
    },
  });
  if (!location) {
    throw new ForbiddenException(
      'Location is inactive or does not belong to the authorized business',
    );
  }
  const account = location.googleAccount;
  const conn = account?.googleConnection;
  if (
    !account ||
    account.organizationId !== organizationId ||
    !conn ||
    conn.organizationId !== organizationId ||
    conn.status !== GoogleConnectionStatus.ACTIVE
  ) {
    throw new ConflictException(
      'Active business-isolated Google Business Profile connection required before publishing',
    );
  }

  const auth = await oauthService.getAuthorizedClient(organizationId, conn.id);
  return {
    auth,
    organization,
    location: {
      id: location.id,
      organizationId: location.organizationId,
      name: location.name,
      googleLocationId: location.googleLocationId,
      googleResourceName: location.googleResourceName,
    },
    googleAccount: {
      id: account.id,
      organizationId: account.organizationId,
      accountResourceName: account.accountResourceName,
      googleEmail: account.googleEmail,
    },
    connection: {
      id: conn.id,
      organizationId: conn.organizationId,
      status: conn.status,
      googleEmail: conn.googleEmail,
    },
  };
}

export function sanitizeGoogleApiResponse(
  raw: Record<string, any> | null | undefined,
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const allowedKeys = [
    'name',
    'topicType',
    'state',
    'languageCode',
    'summary',
    'searchUrl',
    'createTime',
    'updateTime',
    'mediaFormat',
    'locationAssociation',
    'googleUrl',
    'thumbnailUrl',
    'description',
    'dimensions',
  ];
  const out: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (raw[key] !== undefined) out[key] = raw[key];
  }
  return out;
}
