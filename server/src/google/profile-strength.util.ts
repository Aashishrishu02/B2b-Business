export type LocationVerificationStatus = 'VERIFIED' | 'UNVERIFIED' | 'UNKNOWN';

export interface ProfileStrengthBreakdownItem {
  key: string;
  label: string;
  weight: number;
  completed: boolean;
}

export interface LocationProfileStrength {
  score: number;
  label: 'Strong' | 'Good' | 'Fair' | 'Needs Attention';
  completedCount: number;
  totalChecks: number;
  missingItems: string[];
  breakdown: ProfileStrengthBreakdownItem[];
}

export function resolveLocationVerificationStatus(
  metadata: unknown,
  accountVerificationState?: string | null,
): LocationVerificationStatus {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const record = metadata as Record<string, unknown>;
    if (typeof record.hasVoiceOfMerchant === 'boolean') {
      return record.hasVoiceOfMerchant ? 'VERIFIED' : 'UNVERIFIED';
    }
    if (record.hasPendingVerification === true) {
      return 'UNVERIFIED';
    }
    if (typeof record.verificationState === 'string') {
      const upper = record.verificationState.toUpperCase();
      if (upper === 'VERIFIED') return 'VERIFIED';
      if (upper === 'UNVERIFIED') return 'UNVERIFIED';
    }
  }
  if (accountVerificationState) {
    const upper = accountVerificationState.toUpperCase();
    if (upper === 'VERIFIED') return 'VERIFIED';
    if (upper === 'UNVERIFIED') return 'UNVERIFIED';
  }
  return 'UNKNOWN';
}

function hasNonEmptyJsonObject(val: unknown): boolean {
  if (!val || typeof val !== 'object') return false;
  if (Array.isArray(val)) return val.length > 0;
  return Object.keys(val as Record<string, unknown>).length > 0;
}

export function computeLocationProfileStrength(
  location: {
    name?: string | null;
    primaryCategory?: string | null;
    description?: string | null;
    address?: string | null;
    serviceArea?: unknown;
    phoneNumber?: string | null;
    websiteUri?: string | null;
    regularHours?: unknown;
    metadata?: unknown;
    googleAccount?: { verificationState?: string | null } | null;
  },
  mediaCount = 0,
): LocationProfileStrength {
  const verificationStatus = resolveLocationVerificationStatus(
    location.metadata,
    location.googleAccount?.verificationState,
  );

  const checks: ProfileStrengthBreakdownItem[] = [
    {
      key: 'category',
      label: 'Primary category',
      weight: 15,
      completed: Boolean(location.name?.trim() && location.primaryCategory?.trim()),
    },
    {
      key: 'description',
      label: 'Business description',
      weight: 15,
      completed: Boolean(location.description?.trim() && location.description.trim().length >= 20),
    },
    {
      key: 'address',
      label: 'Address or service area',
      weight: 15,
      completed: Boolean(location.address?.trim() || hasNonEmptyJsonObject(location.serviceArea)),
    },
    {
      key: 'phone',
      label: 'Phone number',
      weight: 10,
      completed: Boolean(location.phoneNumber?.trim()),
    },
    {
      key: 'website',
      label: 'Website URL',
      weight: 10,
      completed: Boolean(location.websiteUri?.trim()),
    },
    {
      key: 'hours',
      label: 'Regular business hours',
      weight: 15,
      completed: hasNonEmptyJsonObject(location.regularHours),
    },
    {
      key: 'media',
      label: 'Photos / media',
      weight: 10,
      completed: mediaCount > 0,
    },
    {
      key: 'verification',
      label: 'GBP verification',
      weight: 10,
      completed: verificationStatus === 'VERIFIED',
    },
  ];

  const score = checks.reduce((sum, item) => sum + (item.completed ? item.weight : 0), 0);
  const completedCount = checks.filter((c) => c.completed).length;
  const missingItems = checks.filter((c) => !c.completed).map((c) => c.label);

  let label: LocationProfileStrength['label'] = 'Needs Attention';
  if (score >= 85) label = 'Strong';
  else if (score >= 65) label = 'Good';
  else if (score >= 40) label = 'Fair';

  return {
    score,
    label,
    completedCount,
    totalChecks: checks.length,
    missingItems,
    breakdown: checks,
  };
}
