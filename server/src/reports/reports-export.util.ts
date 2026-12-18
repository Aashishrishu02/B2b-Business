import { reportPdf } from '../analytics/analytics.module.js';
import type { ReportSnapshotPayload } from './reports.types.js';

function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '').replace(/\r?\n/g, ' ');
  // Neutralize CSV formula injection in spreadsheet clients
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function flattenReportToRows(payload: ReportSnapshotPayload): string[][] {
  const rows: string[][] = [
    ['Report Type', payload.reportType],
    ['Business', payload.businessName],
    ['Location Scope', payload.locationName ?? 'All Authorized Locations'],
    [
      'Date Range',
      `${payload.dateRange.startDate} to ${payload.dateRange.endDate} (${payload.dateRange.preset})`,
    ],
    ['Generated At', payload.generatedAt],
    ['Report Completeness', payload.isPartial ? 'PARTIAL (some integrations unavailable)' : 'COMPLETE'],
  ];

  if (payload.partialSources.length > 0) {
    rows.push(['Unavailable Integrations', payload.partialSources.join(', ')]);
  }
  for (const note of payload.availabilityNotes) {
    rows.push(['Data Notice', note]);
  }

  if (payload.gbp) {
    rows.push(['--- GBP PERFORMANCE ---', '']);
    if (!payload.gbp.available) {
      rows.push(['GBP Status', payload.gbp.unavailableReason || 'Unavailable']);
    } else {
      rows.push(['Total Impressions', String(payload.gbp.totalImpressions)]);
      rows.push([
        'Google Search Impressions',
        `${payload.gbp.discoveryBreakdown.searchImpressions} (${payload.gbp.discoveryBreakdown.searchSharePercent}%)`,
      ]);
      rows.push([
        'Google Maps Impressions',
        `${payload.gbp.discoveryBreakdown.mapsImpressions} (${payload.gbp.discoveryBreakdown.mapsSharePercent}%)`,
      ]);
      rows.push([
        'Desktop Impressions',
        `${payload.gbp.deviceBreakdown.desktopImpressions} (${payload.gbp.deviceBreakdown.desktopSharePercent}%)`,
      ]);
      rows.push([
        'Mobile Impressions',
        `${payload.gbp.deviceBreakdown.mobileImpressions} (${payload.gbp.deviceBreakdown.mobileSharePercent}%)`,
      ]);
      rows.push(['Website Clicks', String(payload.gbp.actions.websiteClicks)]);
      rows.push(['Call Clicks', String(payload.gbp.actions.callClicks)]);
      rows.push([
        'Direction Requests',
        String(payload.gbp.actions.directionRequests),
      ]);
      rows.push(['Bookings', String(payload.gbp.actions.bookings)]);

      if (payload.gbp.searchKeywords.length > 0) {
        rows.push(['--- GBP SEARCH KEYWORDS ---', 'Impressions']);
        for (const kw of payload.gbp.searchKeywords) {
          rows.push([
            `${kw.searchKeyword} (${kw.monthYear} · ${kw.locationName})`,
            kw.isThresholded ? `<${kw.impressions}` : String(kw.impressions),
          ]);
        }
      }
    }
  }

  if (payload.reviews) {
    rows.push(['--- REVIEWS ---', '']);
    rows.push(['Total Reviews in Period', String(payload.reviews.totalReviews)]);
    rows.push([
      'Average Rating',
      payload.reviews.averageRating !== null
        ? String(payload.reviews.averageRating)
        : 'Unavailable',
    ]);
    rows.push([
      'Reply Coverage',
      `${payload.reviews.repliedCount} (${payload.reviews.replyRatePercent}%)`,
    ]);
    rows.push([
      'Pending Approval',
      String(payload.reviews.pendingApprovalCount),
    ]);
  }

  if (payload.websiteAnalytics) {
    rows.push(['--- WEBSITE ANALYTICS (GA4) ---', '']);
    if (!payload.websiteAnalytics.available) {
      rows.push([
        'GA4 Status',
        payload.websiteAnalytics.unavailableReason || 'Unavailable',
      ]);
    } else {
      rows.push([
        'GA4 Property',
        payload.websiteAnalytics.propertyName ?? 'Mapped Property',
      ]);
      rows.push([
        'Total Users',
        String(payload.websiteAnalytics.totalUsers ?? 0),
      ]);
      rows.push(['New Users', String(payload.websiteAnalytics.newUsers ?? 0)]);
      rows.push(['Sessions', String(payload.websiteAnalytics.sessions ?? 0)]);
      rows.push([
        'Engagement Rate',
        `${((payload.websiteAnalytics.engagementRate ?? 0) * 100).toFixed(1)}%`,
      ]);
      rows.push([
        'Revenue',
        `${payload.websiteAnalytics.currencyCode ?? 'USD'} ${payload.websiteAnalytics.totalRevenue ?? 0}`,
      ]);
    }
  }

  if (payload.searchConsole) {
    rows.push(['--- GOOGLE SEARCH CONSOLE ---', '']);
    if (!payload.searchConsole.available) {
      rows.push([
        'Search Console Status',
        payload.searchConsole.unavailableReason || 'Unavailable',
      ]);
    } else {
      rows.push([
        'Search Console Site',
        payload.searchConsole.siteUrl ?? 'Mapped Site',
      ]);
      rows.push(['Total Clicks', String(payload.searchConsole.clicks ?? 0)]);
      rows.push([
        'Total Impressions',
        String(payload.searchConsole.impressions ?? 0),
      ]);
      rows.push([
        'Average CTR',
        `${((payload.searchConsole.ctr ?? 0) * 100).toFixed(2)}%`,
      ]);
      rows.push([
        'Average Position',
        payload.searchConsole.position !== null
          ? String(payload.searchConsole.position)
          : 'Unavailable',
      ]);
    }
  }

  return rows;
}

export function buildReportCsvBuffer(payload: ReportSnapshotPayload): Buffer {
  const rows = flattenReportToRows(payload);
  const header = ['Metric', 'Value'].map(sanitizeCsvCell).join(',');
  const lines = rows.map((row) => row.map(sanitizeCsvCell).join(','));
  return Buffer.from([header, ...lines].join('\r\n'), 'utf8');
}

export function buildReportPdfBuffer(payload: ReportSnapshotPayload): Buffer {
  const rows = flattenReportToRows(payload);
  const pdfString = reportPdf(rows);
  return Buffer.from(pdfString, 'utf8');
}
