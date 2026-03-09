import { CheckResult } from './types';

export async function httpCheck(
  url: string,
  expectedStatusCodes: number[],
  timeoutSeconds: number,
  keyword: string | null,
): Promise<CheckResult> {
  const checkedAt = new Date().toISOString();
  const start = Date.now();

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

    let response: Response;
    try {
      response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    } finally {
      clearTimeout(timer);
    }

    const responseTimeMs = Date.now() - start;
    const statusCode = response.status;

    if (!expectedStatusCodes.includes(statusCode)) {
      return {
        checked_at: checkedAt,
        status: 'down',
        response_time_ms: responseTimeMs,
        status_code: statusCode,
        error_message: `Unexpected status code: ${statusCode} (expected: ${expectedStatusCodes.join(', ')})`,
      };
    }

    if (keyword) {
      const body = await response.text();
      if (!body.includes(keyword)) {
        return {
          checked_at: checkedAt,
          status: 'down',
          response_time_ms: responseTimeMs,
          status_code: statusCode,
          error_message: `Keyword not found: "${keyword}"`,
        };
      }
    }

    return {
      checked_at: checkedAt,
      status: 'up',
      response_time_ms: responseTimeMs,
      status_code: statusCode,
      error_message: null,
    };
  } catch (err) {
    const responseTimeMs = Date.now() - start;
    const error = err as Error;
    const isTimeout = error.name === 'AbortError';
    return {
      checked_at: checkedAt,
      status: 'down',
      response_time_ms: isTimeout ? null : responseTimeMs,
      status_code: null,
      error_message: isTimeout ? 'Connection timeout' : error.message,
    };
  }
}
