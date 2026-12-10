import {
  RATE_LIMITS,
  authorizeAndRateLimit,
  errorJsonResponse,
  jsonResponse,
  parseJsonBody,
} from '../../server/vercelHelpers.ts';
import { EnhanceScriptInput, enhanceScriptText } from '../../server/voiceService.ts';

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const rateHeaders = authorizeAndRateLimit(request, RATE_LIMITS.enhance);
    const body = await parseJsonBody<EnhanceScriptInput>(request, 64 * 1024);
    const result = await enhanceScriptText(body);
    return jsonResponse(result, 200, rateHeaders);
  } catch (error) {
    return errorJsonResponse(error);
  }
}

export async function GET() {
  return jsonResponse({ error: 'Method not allowed. Use POST /api/script/enhance.' }, 405);
}
