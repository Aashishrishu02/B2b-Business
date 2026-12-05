const SENSITIVE_QUERY_PARAM_PATTERN =
  /^(token|password|secret|key|code|refreshToken|accessToken)$/i;

export function sanitizeUrlForLog(rawUrl: string): string {
  const queryIndex = rawUrl.indexOf('?');
  if (queryIndex === -1) {
    return rawUrl;
  }

  const pathname = rawUrl.slice(0, queryIndex);
  const query = rawUrl.slice(queryIndex + 1);
  const params = new URLSearchParams(query);

  for (const paramKey of params.keys()) {
    if (SENSITIVE_QUERY_PARAM_PATTERN.test(paramKey)) {
      params.set(paramKey, '[REDACTED]');
    }
  }

  const sanitizedQuery = params.toString();
  return sanitizedQuery ? `${pathname}?${sanitizedQuery}` : pathname;
}
