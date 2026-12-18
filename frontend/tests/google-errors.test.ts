import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAnalyticsAccessError } from '../src/api/google-errors.ts';

test('integration failures are separate from application JWT and RBAC failures', () => {
  assert.ok(
    isAnalyticsAccessError(
      '/platform/ga4/business/report',
      401,
      'REAUTH_REQUIRED',
    ),
  );
  assert.ok(
    isAnalyticsAccessError(
      '/search-console/overview',
      403,
      'GSC_SCOPE_MISSING',
    ),
  );
  assert.ok(
    !isAnalyticsAccessError('/platform/ga4/business/report', 401, undefined),
  );
  assert.ok(
    !isAnalyticsAccessError('/search-console/overview', 403, 'FORBIDDEN'),
  );
  assert.ok(!isAnalyticsAccessError('/platform/me', 401, 'REAUTH_REQUIRED'));
});
