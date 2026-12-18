import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  buildSwrKey,
  clearPrivateQueryCache,
  getCachedImageUrl,
  invalidateSwrPrefix,
  isSwrFresh,
  markQueriesStale,
  readSwrCache,
  revalidateSwr,
  setAuthorizedCacheScope,
  setCachedImageUrl,
  writeSwrCache,
} from '../src/lib/query-cache.ts';

beforeEach(() => {
  setAuthorizedCacheScope('');
  setAuthorizedCacheScope('tenant-a:viewer');
});

test('no private cache without authorization, even for an earlier key', () => {
  const key = buildSwrKey('reviews');
  writeSwrCache(key, 'secret');
  setAuthorizedCacheScope('');
  assert.equal(buildSwrKey('reviews'), null);
  assert.equal(readSwrCache(key), null);
});

test('stable filter ordering and distinct businesses, locations and pages', () => {
  const key = buildSwrKey('reviews', ['a', { location: 'north', page: 1 }]);
  writeSwrCache(key, ['north']);
  assert.deepEqual(
    readSwrCache(buildSwrKey('reviews', ['a', { page: 1, location: 'north' }]))
      ?.data,
    ['north'],
  );
  for (const [business, location, page] of [
    ['b', 'north', 1],
    ['a', 'south', 1],
    ['a', 'north', 2],
  ]) {
    assert.equal(
      readSwrCache(buildSwrKey('reviews', [business, { location, page }])),
      null,
    );
  }
});

test('fresh reads skip transport, overlapping forced reloads share one read and keep the snapshot', async () => {
  const key = buildSwrKey('reviews');
  writeSwrCache(key, 1);
  let calls = 0;
  const next = Promise.withResolvers<number>();
  const fetcher = () => {
    calls++;
    return next.promise;
  };
  assert.equal(await revalidateSwr(key, fetcher), 1);
  assert.equal(calls, 0);
  const first = revalidateSwr(key, fetcher, { force: true });
  const second = revalidateSwr(key, fetcher, { force: true });
  const third = revalidateSwr(key, fetcher, { staleTimeMs: 0 });
  assert.equal(calls, 1);
  assert.equal(readSwrCache(key)?.data, 1);
  next.resolve(2);
  assert.deepEqual(await Promise.all([first, second, third]), [2, 2, 2]);
  assert.equal(readSwrCache(key)?.data, 2);
});

test('a failed revalidation retains the last success and permits retry', async () => {
  const key = buildSwrKey('dashboard');
  writeSwrCache(key, 1);
  await assert.rejects(
    revalidateSwr(
      key,
      async () => {
        throw Error('offline');
      },
      { staleTimeMs: 0 },
    ),
  );
  assert.equal(readSwrCache(key)?.data, 1);
  assert.equal(await revalidateSwr(key, async () => 2, { staleTimeMs: 0 }), 2);
});

test('an old response cannot restore the cache after logout, role change, or A → B → A', async () => {
  const key = buildSwrKey('locations');
  const old = Promise.withResolvers<string>();
  const pending = revalidateSwr(key, () => old.promise);
  setAuthorizedCacheScope('tenant-b:owner');
  setAuthorizedCacheScope('tenant-a:viewer');
  const current = buildSwrKey('locations');
  assert.notEqual(key, current);
  writeSwrCache(current, 'new');
  old.resolve('old');
  await pending;
  writeSwrCache(key, 'old manual write');
  assert.equal(readSwrCache(key), null);
  assert.equal(readSwrCache(current)?.data, 'new');
  setAuthorizedCacheScope('tenant-a:viewer');
  assert.equal(readSwrCache(current)?.data, 'new');
  setAuthorizedCacheScope('tenant-a:restricted');
  assert.equal(readSwrCache(current), null);
  clearPrivateQueryCache();
  await assert.rejects(revalidateSwr(current, async () => 'old'));
});

test('invalidation supersedes an in-flight read without disturbing unrelated filters', async () => {
  const key = buildSwrKey('biz-analytics');
  const other = buildSwrKey('reviews', [{ search: 'analytics' }]);
  const old = Promise.withResolvers<string>();
  const pending = revalidateSwr(key, () => old.promise);
  const unrelated = revalidateSwr(other, async () => 'review');
  invalidateSwrPrefix('analytics');
  await revalidateSwr(key, async () => 'new');
  old.resolve('old');
  await Promise.all([unrelated, pending]);
  assert.equal(readSwrCache(other)?.data, 'review');
  assert.equal(readSwrCache(key)?.data, 'new');
});

test('writes make previous snapshots stale and detach reads started before a mutation', async () => {
  const key = buildSwrKey('queue');
  writeSwrCache(key, 'old');
  const old = Promise.withResolvers<string>();
  const pending = revalidateSwr(key, () => old.promise, { force: true });
  markQueriesStale();
  assert.equal(readSwrCache(key)?.data, 'old');
  assert.equal(isSwrFresh(readSwrCache(key)), false);
  await revalidateSwr(key, async () => 'updated');
  old.resolve('out of date');
  await pending;
  assert.equal(readSwrCache(key)?.data, 'updated');
});

test('thumbnail keys include business and location, and late image writes are ignored', () => {
  const first = buildSwrKey('studio-images', ['a', 'north']);
  setCachedImageUrl(first, 'id', 'first-url');
  assert.equal(getCachedImageUrl(first, 'id'), 'first-url');
  assert.equal(
    getCachedImageUrl(buildSwrKey('studio-images', ['a', 'south']), 'id'),
    null,
  );
  assert.equal(
    getCachedImageUrl(buildSwrKey('studio-images', ['b', 'north']), 'id'),
    null,
  );
  clearPrivateQueryCache();
  setCachedImageUrl(first, 'id', 'late');
  assert.equal(getCachedImageUrl(first, 'id'), null);
});

test('bounded LRU retains recently used entries', () => {
  for (let i = 0; i < 250; i++) writeSwrCache(buildSwrKey('filter', [i]), i);
  readSwrCache(buildSwrKey('filter', [0]));
  writeSwrCache(buildSwrKey('filter', [250]), 250);
  assert.equal(readSwrCache(buildSwrKey('filter', [0]))?.data, 0);
  assert.equal(readSwrCache(buildSwrKey('filter', [1])), null);
});
