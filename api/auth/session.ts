import {
  HttpError,
  RATE_LIMITS,
  checkRateLimit,
  extractClientIp,
  isAccessCodeConfigured,
  issueSessionToken,
  verifyAccessCode,
  verifySameOriginIfBrowser,
} from '../../server/security.ts';
import { errorJsonResponse, jsonResponse, parseJsonBody } from '../../server/vercelHelpers.ts';

export const maxDuration = 10;

export async function GET(request: Request) {
  try {
    verifySameOriginIfBrowser(request.headers);
    return jsonResponse({
      requiresAccessCode: isAccessCodeConfigured(),
    });
  } catch (error) {
    return errorJsonResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    verifySameOriginIfBrowser(request.headers);
    const ip = extractClientIp(request.headers);
    const rateHeaders = checkRateLimit(RATE_LIMITS.auth, ip);

    const body = await parseJsonBody<{ accessCode?: string }>(request, 8 * 1024);
    const requiresAccessCode = isAccessCodeConfigured();

    if (requiresAccessCode && !verifyAccessCode(body.accessCode)) {
      throw new HttpError(401, 'Invalid studio access code.');
    }

    const session = issueSessionToken(3600);
    return jsonResponse(
      {
        token: session.token,
        expiresAt: session.expiresAt,
        requiresAccessCode,
      },
      200,
      rateHeaders
    );
  } catch (error) {
    return errorJsonResponse(error);
  }
}
