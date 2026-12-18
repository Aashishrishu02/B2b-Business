import { expect, it, vi } from 'vitest';
import { publicMessage, SchedulerReadiness } from './module-errors.js';

it('keeps validation feedback and removes internal diagnostics', () => {
  for (const text of [
    'Invalid prisma.review.findMany invocation',
    'relation public.RankingProject does not exist',
    'organizationId=private',
    'Bearer private',
    'API_KEY=private',
    'error\n at run (/src/app.ts:1)',
  ])
    expect(publicMessage(text, 'Unavailable')).toBe('Unavailable');
  expect(publicMessage('Select a property.', 'Unavailable')).toBe(
    'Select a property.',
  );
});

it('backs off on missing schema and resumes after the cooldown', () => {
  vi.useFakeTimers();
  try {
    const guard = new SchedulerReadiness();
    expect(guard.failure({ code: 'P2021' })).toMatch(/migrations/);
    expect(guard.ready()).toBe(false);
    vi.advanceTimersByTime(900000);
    expect(guard.ready()).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it('maps missing tables to a safe actionable response without IDs or queries', async () => {
  const { AllExceptionsFilter } =
    await import('../filters/all-exceptions.filter.js');
  const { Prisma } = await import('../../generated/prisma/client.js');
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const failure = new Prisma.PrismaClientKnownRequestError('private SQL', {
    code: 'P2021',
    clientVersion: 'test',
    meta: { table: 'public.ReportDefinition' },
  });
  const request = {
    method: 'GET',
    url: '/platform/reports/99999999-9999-4999-8999-999999999999?key=private',
  };
  new AllExceptionsFilter().catch(failure, {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ status }),
    }),
  } as import('@nestjs/common').ArgumentsHost);
  expect(status).toHaveBeenCalledWith(503);
  expect(json.mock.calls[0][0].code).toBe('SCHEMA_NOT_READY');
  expect(JSON.stringify(json.mock.calls)).not.toMatch(
    /private|99999999|ReportDefinition/,
  );
});
