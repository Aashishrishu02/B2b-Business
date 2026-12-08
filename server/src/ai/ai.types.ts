import type { Sentiment } from '../generated/prisma/enums.js';

export const BRAND_TONES = [
  'PROFESSIONAL',
  'WARM',
  'CONCISE',
  'EMPATHETIC',
  'APOLOGETIC',
] as const;

export type BrandTone = (typeof BRAND_TONES)[number];

export const AI_URGENCY_LEVELS = [
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
] as const;

export type AiUrgencyLevel = (typeof AI_URGENCY_LEVELS)[number];

export const AI_RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH'] as const;

export type AiRiskLevel = (typeof AI_RISK_LEVELS)[number];

export type AiReviewJobMode =
  | 'ANALYZE'
  | 'GENERATE_DRAFT'
  | 'REGENERATE_DRAFT';

export interface ReviewAiAnalysisResult {
  sentiment: Sentiment;
  topics: string[];
  language: string;
  customerIntent: string;
  urgency: AiUrgencyLevel;
  escalationIndicators: string[];
  riskLevel: AiRiskLevel;
  safetyWarnings: string[];
  model: string;
  analyzedAt: string;
  draftGeneratedAt?: string | null;
  brandTone?: BrandTone;
}

export interface ReviewAiGenerationOutput extends ReviewAiAnalysisResult {
  replyDraft: string;
}

export interface AiJobStatusRecord {
  id: string;
  bullmqJobId?: string | null;
  organizationId: string;
  reviewId: string;
  locationId: string;
  mode: AiReviewJobMode;
  status: 'QUEUED' | 'RUNNING' | 'RETRYING' | 'COMPLETED' | 'FAILED';
  attempt: number;
  maxAttempts: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
}

export interface AiReviewJobPayload {
  jobRequestId: string;
  organizationId: string;
  reviewId: string;
  locationId: string;
  actorUserId: string;
  mode: AiReviewJobMode;
  tone?: BrandTone;
  brandVoice?: string;
  regenerateReason?: string;
}
