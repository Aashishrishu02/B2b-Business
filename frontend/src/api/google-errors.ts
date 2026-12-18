// Only explicit provider failures belong to the integration panel. A missing
// Meridian permission or an expired app token still follows the session path.
export function isAnalyticsAccessError(
  url: string,
  status: number | undefined,
  code: unknown,
) {
  if (!/^\/(?:platform\/)?(?:ga4|search-console)(?:\/|$)/.test(url))
    return false;
  if (status === 401) return code === 'REAUTH_REQUIRED';
  return (
    status === 403 &&
    typeof code === 'string' &&
    [
      'GA4_SCOPE_MISSING',
      'GA4_PERMISSION_DENIED',
      'GSC_SCOPE_MISSING',
      'GSC_SITE_PERMISSION_DENIED',
      'GSC_SITE_NOT_ACCESSIBLE',
      'GSC_SITE_UNVERIFIED',
    ].includes(code)
  );
}
