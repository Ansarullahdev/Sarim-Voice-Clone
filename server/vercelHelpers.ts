import {
  HttpError,
  RATE_LIMITS,
  RateLimitConfig,
  checkRateLimit,
  extractClientIp,
  verifySameOriginIfBrowser,
  verifySessionToken,
} from './security.ts';
import { normalizeServiceError } from './voiceService.ts';

export async function parseJsonBody<T>(request: Request, maxBytes: number): Promise<T> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > maxBytes) {
      throw new HttpError(
        413,
        `Request payload too large (${Math.round(len / 1024)} KB). Maximum allowed is ${Math.round(maxBytes / 1024)} KB.`
      );
    }
  }

  const rawText = await request.text();
  if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
    throw new HttpError(
      413,
      `Request payload too large. Maximum allowed is ${Math.round(maxBytes / 1024)} KB.`
    );
  }

  if (!rawText.trim()) {
    return {} as T;
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
}

export function authorizeAndRateLimit(
  request: Request,
  limitConfig: RateLimitConfig
): Record<string, string> {
  verifySameOriginIfBrowser(request.headers);
  const session = verifySessionToken(request.headers.get('authorization'));
  const ip = extractClientIp(request.headers);
  const identifier = ip !== 'unknown' ? `${ip}:${session.sid}` : session.sid;
  return checkRateLimit(limitConfig, identifier);
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function errorJsonResponse(error: unknown): Response {
  const normalized = normalizeServiceError(error);
  return Response.json(
    { error: normalized.message },
    {
      status: normalized.status,
      headers: {
        'Cache-Control': 'no-store',
        ...normalized.headers,
      },
    }
  );
}

export { RATE_LIMITS };
