import { BadRequestException } from '@nestjs/common';
import { ReportScheduleFrequency } from '../generated/prisma/enums.js';

export function assertValidTimezone(tz?: string): string {
  const value = tz?.trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return value;
  } catch {
    throw new BadRequestException(`Invalid IANA timezone: ${value}`);
  }
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = dtf.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour === '24' ? '0' : map.hour),
    Number(map.minute),
    Number(map.second),
  );
  return asUtc - date.getTime();
}

function makeZonedUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const naiveUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0));
  const offset1 = getTimeZoneOffsetMs(naiveUtc, timeZone);
  const candidate = new Date(naiveUtc.getTime() - offset1);
  const offset2 = getTimeZoneOffsetMs(candidate, timeZone);
  if (offset2 !== offset1) {
    return new Date(naiveUtc.getTime() - offset2);
  }
  return candidate;
}

export function computeNextScheduledRunAt(params: {
  frequency: ReportScheduleFrequency;
  timezone: string;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  hour?: number;
  minute?: number;
  runOnceAt?: Date | null;
  fromDate?: Date;
}): Date | null {
  const { frequency, timezone } = params;
  const from = params.fromDate ?? new Date();
  const hour = params.hour ?? 8;
  const minute = params.minute ?? 0;

  if (frequency === ReportScheduleFrequency.NONE) {
    return null;
  }

  if (frequency === ReportScheduleFrequency.ONCE) {
    if (!params.runOnceAt) {
      return new Date(from.getTime() + 60_000);
    }
    return params.runOnceAt > from ? params.runOnceAt : null;
  }

  const nowParts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  })
    .formatToParts(from)
    .reduce<Record<string, number>>((acc, p) => {
      if (p.type === 'year' || p.type === 'month' || p.type === 'day') {
        acc[p.type] = Number(p.value);
      }
      return acc;
    }, {});

  if (frequency === ReportScheduleFrequency.WEEKLY) {
    const targetDow =
      typeof params.dayOfWeek === 'number' &&
      params.dayOfWeek >= 0 &&
      params.dayOfWeek <= 6
        ? params.dayOfWeek
        : 1; // Monday default

    for (let offsetDays = 0; offsetDays <= 14; offsetDays++) {
      const probe = new Date(
        Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + offsetDays),
      );
      if (probe.getUTCDay() !== targetDow) continue;
      const candidate = makeZonedUtcDate(
        probe.getUTCFullYear(),
        probe.getUTCMonth() + 1,
        probe.getUTCDate(),
        hour,
        minute,
        timezone,
      );
      if (candidate > from) return candidate;
    }
    return new Date(from.getTime() + 7 * 86_400_000);
  }

  if (frequency === ReportScheduleFrequency.MONTHLY) {
    const targetDom =
      typeof params.dayOfMonth === 'number' &&
      params.dayOfMonth >= 1 &&
      params.dayOfMonth <= 28
        ? params.dayOfMonth
        : 1;

    for (let mOffset = 0; mOffset <= 2; mOffset++) {
      const probe = new Date(
        Date.UTC(nowParts.year, nowParts.month - 1 + mOffset, targetDom),
      );
      const candidate = makeZonedUtcDate(
        probe.getUTCFullYear(),
        probe.getUTCMonth() + 1,
        targetDom,
        hour,
        minute,
        timezone,
      );
      if (candidate > from) return candidate;
    }
    return new Date(from.getTime() + 30 * 86_400_000);
  }

  return null;
}
