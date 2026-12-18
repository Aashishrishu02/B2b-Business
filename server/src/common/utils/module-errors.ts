export const schemaNotice =
  'This feature needs a database update. Ask an administrator to check pending migrations.';
export const reportFailure =
  'Report generation failed. Check access and integrations, then retry.';
export const rankingFailure =
  'Rank check failed. Check provider settings and try again.';

export function diagnostic(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err ? err.code : null;
  if (typeof code === 'string' && /^P\d{4}$/.test(code)) return code;
  return err instanceof Error && /^[A-Za-z]+(Error|Exception)$/.test(err.name)
    ? err.name
    : 'Error';
}

export function missingSchema(err: unknown) {
  return ['P2021', 'P2022'].includes(diagnostic(err));
}

// Older snapshots and stored failures may contain untrusted upstream diagnostics.
export function publicMessage(value: string, fallback: string): string {
  return /prisma|\b(?:select .+ from|insert into|update .+ set|public\.|relation .*does not exist|P\d{4}\b)|\n\s*at |\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b|organization[_ ]?id|bearer\s|(?:password|secret|api[_-]?key|token)\s*["']?\s*[:=]|\w+:\/\/[^ ]+@/is.test(
    value,
  )
    ? fallback
    : value;
}

export class SchedulerReadiness {
  private retryAt = 0;
  ready() {
    return Date.now() >= this.retryAt;
  }
  failure(err: unknown) {
    if (missingSchema(err)) {
      this.retryAt = Date.now() + 15 * 60_000;
      return (
        diagnostic(err) +
        ' — check Prisma migrations. Scheduler paused for 15 minutes.'
      );
    }
    return diagnostic(err);
  }
}
