import type { RedisService } from '../queue/redis.service.js';

export const ANALYTICS_CACHE_VERSION_KEY = 'analytics:cache:version';

export function getAnalyticsRedisClient(redis?: RedisService) {
  try {
    const client = redis?.getClient?.();
    if (!client || client.status !== 'ready') return null;
    return client;
  } catch {
    return null;
  }
}

export async function getAnalyticsCacheVersion(
  redis?: RedisService,
): Promise<string> {
  const client = getAnalyticsRedisClient(redis);
  if (!client) return '1';
  try {
    return (await client.get(ANALYTICS_CACHE_VERSION_KEY)) || '1';
  } catch {
    return '1';
  }
}

export async function invalidateAnalyticsCache(
  redis?: RedisService,
): Promise<void> {
  const client = getAnalyticsRedisClient(redis);
  if (!client) return;
  const readCacheEpochKey = `${process.env.READ_CACHE_NAMESPACE || 'b2b:read:v1'}:epoch`;
  await Promise.all([
    client.incr(ANALYTICS_CACHE_VERSION_KEY).catch(() => undefined),
    client.incr(readCacheEpochKey).catch(() => undefined),
  ]);
}
