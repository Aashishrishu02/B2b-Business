import { describe, expect, it, vi } from 'vitest';
import { NotificationCenterService, notificationActionRoute } from './notification-center.service.js';
import type { RequestWithContext } from '../common/types/auth.types.js';
import { PERMISSION_KEYS as P } from '../common/constants/permissions.constants.js';

function makePlatformRequest(adminId = '11111111-1111-1111-1111-111111111111'): RequestWithContext {
  return {
    platformAdmin: {
      id: adminId,
      role: 'SUPER_ADMIN',
      email: 'admin@example.com',
      name: 'Admin',
      status: 'ACTIVE',
      mustChangePassword: false,
    },
  } as unknown as RequestWithContext;
}

function makeDeps() {
  const notifications = [
    {
      id: 'aaaa1111-1111-1111-1111-111111111111',
      title: 'Sync completed',
      body: 'Open workspace',
      category: 'GOOGLE',
      severity: 'SUCCESS',
      readAt: null,
      archivedAt: null,
      createdAt: new Date('2026-12-14T10:00:00.000Z'),
      organizationId: null,
      locationId: null,
    },
  ];
  const findMany = vi.fn().mockResolvedValue(notifications);
  const count = vi.fn().mockResolvedValue(1);
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });

  const db = {
    notification: { findMany, count, updateMany },
  } as any;

  const permissions = {
    assertPlatformAccess: vi.fn().mockResolvedValue({
      effectivePermissions: [P.NOTIFICATIONS_VIEW, P.NOTIFICATIONS_SYSTEM, P.NOTIFICATIONS_BUSINESS],
    }),
    resolvePlatformAccessScope: vi.fn().mockResolvedValue({
      unrestrictedBusinesses: true,
      assignedBusinessIds: null,
      effectivePermissions: [P.NOTIFICATIONS_VIEW, P.NOTIFICATIONS_SYSTEM, P.NOTIFICATIONS_BUSINESS],
      overrides: [],
    }),
  } as any;

  const policy = {} as any;
  const store = new Map<string, string>();
  const redis = {
    getClient: () => ({
      status: 'ready',
      get: vi.fn(async (k: string) => store.get(k) ?? null),
      set: vi.fn(async (k: string, v: string) => {
        store.set(k, v);
        return 'OK';
      }),
      incr: vi.fn(async (k: string) => {
        const next = Number(store.get(k) ?? '0') + 1;
        store.set(k, String(next));
        return next;
      }),
    }),
  } as any;

  return { db, permissions, policy, redis, store, findMany, count, updateMany };
}

describe('NotificationCenterService stability and caching', () => {
  it('retries once on transient database connection errors and preserves results', async () => {
    const { db, permissions, policy, findMany } = makeDeps();
    findMany
      .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'))
      .mockResolvedValueOnce([
        {
          id: 'n-1',
          title: 'Recovered poll',
          category: 'GOOGLE',
          severity: 'INFO',
          readAt: null,
          createdAt: new Date(),
        },
      ]);

    const svc = new NotificationCenterService(db, permissions, policy);
    const res = await svc.list(makePlatformRequest(), { limit: '5' });

    expect(findMany).toHaveBeenCalledTimes(2);
    expect(res.items).toHaveLength(1);
    expect((res.items[0] as any).title).toBe('Recovered poll');
  });

  it('does not swallow genuine non-transient errors', async () => {
    const { db, permissions, policy, findMany } = makeDeps();
    findMany.mockRejectedValue(new Error('Invalid SQL column expression'));

    const svc = new NotificationCenterService(db, permissions, policy);
    await expect(svc.list(makePlatformRequest(), { limit: '5' })).rejects.toThrow(
      'Invalid SQL column expression',
    );
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent identical list requests and serves cached polls until owner epoch bumps', async () => {
    const { db, permissions, policy, redis, findMany } = makeDeps();
    let resolveQuery!: (v: unknown) => void;
    findMany.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveQuery = resolve;
        }),
    );

    const svc = new NotificationCenterService(db, permissions, policy, redis);
    const req = makePlatformRequest();

    const p1 = svc.list(req, { limit: '5' });
    const p2 = svc.list(req, { limit: '5' });
    // Flush microtasks up to findMany call
    await new Promise((r) => setTimeout(r, 10));
    resolveQuery([
      {
        id: 'n-2',
        title: 'Deduped notice',
        category: 'GOOGLE',
        severity: 'INFO',
        readAt: null,
        createdAt: new Date(),
      },
    ]);

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual(r2);
    expect(findMany).toHaveBeenCalledTimes(1);

    // Subsequent poll hits per-owner Redis cache
    await svc.list(req, { limit: '5' });
    expect(findMany).toHaveBeenCalledTimes(1);

    // Marking read bumps owner epoch and forces fresh DB query
    await svc.readAll(req);
    await svc.list(req, { limit: '5' });
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});


describe('notificationActionRoute', () => {
  // Every destination must be a route the recipient's workspace renders, guarded by
  // the same permission the frontend route requires.
  const tenantRoutes = new Set(['reviews', 'ai-assistant', 'automation-overview', 'posts', 'media', 'locations', 'settings', 'reports', 'analytics']);
  const platformOnlyRoutes = new Set(['google-accounts', 'users']);

  it('opens report notifications in the Reports module', () => {
    expect(notificationActionRoute('REPORTS', false)).toEqual(['reports', P.REPORTS_VIEW]);
    expect(notificationActionRoute('REPORTS', true)).toEqual(['reports', P.REPORTS_VIEW]);
  });

  it('never sends business users to platform-only routes', () => {
    for (const category of ['REVIEWS', 'AI', 'AUTOMATION', 'POSTS', 'MEDIA', 'GOOGLE', 'TEAM', 'SECURITY', 'REPORTS', 'ANALYTICS', 'SYSTEM', 'UNKNOWN']) {
      const [path] = notificationActionRoute(category, false);
      expect(platformOnlyRoutes.has(path)).toBe(false);
      expect(tenantRoutes.has(path)).toBe(true);
    }
    expect(notificationActionRoute('GOOGLE', false)).toEqual(['locations', P.LOCATIONS_MANAGE_CONNECTIONS]);
    expect(notificationActionRoute('TEAM', false)).toEqual(['settings', P.SETTINGS_VIEW]);
  });

  it('keeps platform-only destinations for platform admins', () => {
    expect(notificationActionRoute('GOOGLE', true)).toEqual(['google-accounts', P.LOCATIONS_MANAGE_CONNECTIONS]);
    expect(notificationActionRoute('TEAM', true)).toEqual(['users', P.TEAM_VIEW]);
    expect(notificationActionRoute('UNKNOWN', true)).toEqual(['settings', P.SETTINGS_VIEW]);
  });
});
