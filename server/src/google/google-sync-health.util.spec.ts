import { describe, expect, it } from 'vitest';
import {
  annotateSyncJobs,
  deriveConnectionSyncHealth,
  type SyncHealthConnectionInput,
  type SyncHealthJobInput,
} from './google-sync-health.util.js';

describe('Google Sync Health & Historical Failure Supersession', () => {
  const baseConn: SyncHealthConnectionInput = {
    id: 'conn-1',
    organizationId: 'org-1',
    status: 'ACTIVE',
    lastError: null,
    lastSyncedAt: null,
  };

  it('transitions from FAILED to SYNCED when a newer COMPLETED sync supersedes the historical failure', () => {
    const failedJob: SyncHealthJobInput = {
      id: 'job-failed-old',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'FULL_SYNC',
      status: 'FAILED',
      errorMessage: "Value 'DISABLED' not found in enum 'ReplyMode'",
      startedAt: '2026-12-14T00:06:15.000Z',
      completedAt: '2026-12-14T00:07:52.000Z',
      createdAt: '2026-12-14T00:06:14.000Z',
    };
    const completedJob: SyncHealthJobInput = {
      id: 'job-ok-new',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'FULL_SYNC',
      status: 'COMPLETED',
      errorMessage: null,
      startedAt: '2026-12-14T00:51:48.000Z',
      completedAt: '2026-12-14T00:59:22.000Z',
      createdAt: '2026-12-14T00:51:47.000Z',
    };

    const health = deriveConnectionSyncHealth(
      { ...baseConn, lastError: 'Stale historical error' },
      [failedJob, completedJob],
      Date.parse('2026-12-14T10:00:00.000Z'),
    );

    expect(health.syncHealth).toBe('SYNCED');
    expect(health.syncHealthLabel).toBe('Connected / Synced Successfully');
    expect(health.activeError).toBeNull();
    expect(health.lastSyncedAt?.toISOString()).toBe('2026-12-14T00:59:22.000Z');

    const annotated = annotateSyncJobs([baseConn], [completedJob, failedJob]);
    const histFailed = annotated.find((j) => j.id === 'job-failed-old');
    expect(histFailed?.superseded).toBe(true);
    expect(histFailed?.supersededByJobId).toBe('job-ok-new');
    expect(histFailed?.errorMessage).toContain("Value 'DISABLED'");
  });

  it('ignores stale abandoned RUNNING jobs older than 15 minutes and reports latest COMPLETED status', () => {
    const staleRunning: SyncHealthJobInput = {
      id: 'job-stale-running',
      organizationId: 'org-1',
      googleConnectionId: null,
      jobType: 'FULL_SYNC',
      status: 'RUNNING',
      errorMessage: null,
      startedAt: '2026-12-14T04:24:42.000Z',
      completedAt: null,
      createdAt: '2026-12-14T04:24:41.000Z',
    };
    const completedJob: SyncHealthJobInput = {
      id: 'job-ok',
      organizationId: 'org-1',
      googleConnectionId: null,
      jobType: 'FULL_SYNC',
      status: 'COMPLETED',
      errorMessage: null,
      startedAt: '2026-12-14T00:51:48.000Z',
      completedAt: '2026-12-14T00:59:22.000Z',
      createdAt: '2026-12-14T00:51:47.000Z',
    };

    const health = deriveConnectionSyncHealth(
      baseConn,
      [staleRunning, completedJob],
      Date.parse('2026-12-14T10:00:00.000Z'),
    );

    expect(health.syncHealth).toBe('SYNCED');
    expect(health.activeError).toBeNull();
  });

  it('shows active unresolved FAILED error when no newer successful sync exists', () => {
    const completedOlder: SyncHealthJobInput = {
      id: 'job-ok-old',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'FULL_SYNC',
      status: 'COMPLETED',
      errorMessage: null,
      startedAt: '2026-12-13T22:10:07.000Z',
      completedAt: '2026-12-13T22:14:57.000Z',
      createdAt: '2026-12-13T22:10:06.000Z',
    };
    const failedNewest: SyncHealthJobInput = {
      id: 'job-failed-new',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'FULL_SYNC',
      status: 'FAILED',
      errorMessage: 'Google Business Profile API rate limit exceeded.',
      startedAt: '2026-12-14T09:50:00.000Z',
      completedAt: '2026-12-14T09:51:00.000Z',
      createdAt: '2026-12-14T09:50:00.000Z',
    };

    const health = deriveConnectionSyncHealth(baseConn, [
      failedNewest,
      completedOlder,
    ]);

    expect(health.syncHealth).toBe('FAILED');
    expect(health.syncHealthLabel).toBe('Failed');
    expect(health.activeError).toBe(
      'Google Business Profile API rate limit exceeded.',
    );

    const annotated = annotateSyncJobs([baseConn], [failedNewest, completedOlder]);
    expect(annotated[0].superseded).toBe(false);
    expect(annotated[0].supersededByJobId).toBeNull();
  });

  it('preserves SYNCING, DISCONNECTED, and PERMISSION_REQUIRED states accurately', () => {
    const now = Date.parse('2026-12-14T10:00:00.000Z');
    const activeJob: SyncHealthJobInput = {
      id: 'job-running-now',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'FULL_SYNC',
      status: 'RUNNING',
      errorMessage: null,
      startedAt: '2026-12-14T09:59:30.000Z',
      completedAt: null,
      createdAt: '2026-12-14T09:59:29.000Z',
    };

    expect(
      deriveConnectionSyncHealth(baseConn, [activeJob], now).syncHealth,
    ).toBe('SYNCING');
    expect(
      deriveConnectionSyncHealth(
        { ...baseConn, status: 'DISCONNECTED' },
        [activeJob],
        now,
      ).syncHealth,
    ).toBe('DISCONNECTED');
    expect(
      deriveConnectionSyncHealth(
        { ...baseConn, status: 'REAUTH_REQUIRED', lastError: 'Token revoked' },
        [activeJob],
        now,
      ),
    ).toMatchObject({
      syncHealth: 'PERMISSION_REQUIRED',
      syncHealthLabel: 'Permission Required',
      activeError: 'Token revoked',
    });
  });

  it('does not allow PARTIAL sync to clear unresolved scope failures until the failing scope recovers', () => {
    const failedReviews: SyncHealthJobInput = {
      id: 'job-reviews-failed',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'REVIEWS_SYNC',
      status: 'FAILED',
      errorMessage: 'Reviews API returned 403',
      startedAt: '2026-12-14T08:00:00.000Z',
      completedAt: '2026-12-14T08:01:00.000Z',
      createdAt: '2026-12-14T08:00:00.000Z',
    };
    const partialFullSync: SyncHealthJobInput = {
      id: 'job-partial',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'FULL_SYNC',
      status: 'PARTIAL',
      errorMessage: 'Partial sync — failed scope(s) [MEDIA]: Media quota exceeded',
      startedAt: '2026-12-14T09:00:00.000Z',
      completedAt: '2026-12-14T09:05:00.000Z',
      createdAt: '2026-12-14T09:00:00.000Z',
      metadata: {
        scopeSummary: {
          succeededScopes: ['ACCOUNTS', 'LOCATIONS', 'POSTS', 'ANALYTICS'],
          failedScopes: ['MEDIA'],
          scopeErrors: { MEDIA: 'Media quota exceeded' },
        },
      },
    };

    const healthAfterPartial = deriveConnectionSyncHealth(
      { ...baseConn, lastSyncedAt: '2026-12-14T09:05:00.000Z' },
      [partialFullSync, failedReviews],
      Date.parse('2026-12-14T10:00:00.000Z'),
    );

    expect(healthAfterPartial.syncHealth).toBe('PARTIAL');
    expect(healthAfterPartial.syncHealthLabel).toBe('Connected / Partially Synced');
    expect(healthAfterPartial.unresolvedScopes).toEqual(['MEDIA', 'REVIEWS']);
    expect(healthAfterPartial.activeError).toContain('Media quota exceeded');
    expect(healthAfterPartial.activeError).toContain('Reviews API returned 403');

    // Historical REVIEWS_SYNC failure is NOT superseded by a PARTIAL sync that did not recover REVIEWS
    const annotated = annotateSyncJobs([baseConn], [partialFullSync, failedReviews]);
    expect(annotated.find((j) => j.id === 'job-reviews-failed')?.superseded).toBe(false);
    expect(annotated.find((j) => j.id === 'job-partial')?.superseded).toBe(false);

    // Recovering REVIEWS alone keeps MEDIA unresolved
    const reviewsRecovered: SyncHealthJobInput = {
      id: 'job-reviews-ok',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'REVIEWS_SYNC',
      status: 'COMPLETED',
      errorMessage: null,
      startedAt: '2026-12-14T09:30:00.000Z',
      completedAt: '2026-12-14T09:32:00.000Z',
      createdAt: '2026-12-14T09:30:00.000Z',
    };
    const stillPartial = deriveConnectionSyncHealth(
      baseConn,
      [reviewsRecovered, partialFullSync, failedReviews],
      Date.parse('2026-12-14T10:00:00.000Z'),
    );
    expect(stillPartial.syncHealth).toBe('PARTIAL');
    expect(stillPartial.unresolvedScopes).toEqual(['MEDIA']);

    // Recovering MEDIA completes recovery -> SYNCED
    const mediaRecovered: SyncHealthJobInput = {
      id: 'job-media-ok',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'MEDIA_SYNC',
      status: 'COMPLETED',
      errorMessage: null,
      startedAt: '2026-12-14T09:40:00.000Z',
      completedAt: '2026-12-14T09:42:00.000Z',
      createdAt: '2026-12-14T09:40:00.000Z',
    };
    const fullyRecovered = deriveConnectionSyncHealth(
      baseConn,
      [mediaRecovered, reviewsRecovered, partialFullSync, failedReviews],
      Date.parse('2026-12-14T10:00:00.000Z'),
    );
    expect(fullyRecovered.syncHealth).toBe('SYNCED');
    expect(fullyRecovered.activeError).toBeNull();
    expect(fullyRecovered.unresolvedScopes).toEqual([]);

    const finalAnnotated = annotateSyncJobs(
      [baseConn],
      [mediaRecovered, reviewsRecovered, partialFullSync, failedReviews],
    );
    expect(finalAnnotated.find((j) => j.id === 'job-reviews-failed')?.superseded).toBe(true);
    expect(finalAnnotated.find((j) => j.id === 'job-partial')?.superseded).toBe(true);
  });

  it('never reports disconnected or revoked connections healthy even with older COMPLETED syncs', () => {
    const oldSuccess: SyncHealthJobInput = {
      id: 'job-old-ok',
      organizationId: 'org-1',
      googleConnectionId: 'conn-1',
      jobType: 'FULL_SYNC',
      status: 'COMPLETED',
      errorMessage: null,
      startedAt: '2026-12-14T05:00:00.000Z',
      completedAt: '2026-12-14T05:10:00.000Z',
      createdAt: '2026-12-14T05:00:00.000Z',
    };

    expect(
      deriveConnectionSyncHealth(
        { ...baseConn, status: 'DISCONNECTED', lastSyncedAt: '2026-12-14T05:10:00.000Z' },
        [oldSuccess],
      ).syncHealth,
    ).toBe('DISCONNECTED');

    expect(
      deriveConnectionSyncHealth(
        { ...baseConn, status: 'REVOKED', lastSyncedAt: '2026-12-14T05:10:00.000Z' },
        [oldSuccess],
      ).syncHealth,
    ).toBe('PERMISSION_REQUIRED');

    expect(
      deriveConnectionSyncHealth(
        { ...baseConn, status: 'EXPIRED', lastSyncedAt: '2026-12-14T05:10:00.000Z' },
        [oldSuccess],
      ).syncHealth,
    ).toBe('PERMISSION_REQUIRED');
  });
});
