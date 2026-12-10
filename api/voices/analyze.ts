import {
  RATE_LIMITS,
  authorizeAndRateLimit,
  errorJsonResponse,
  jsonResponse,
  parseJsonBody,
} from '../../server/vercelHelpers.ts';
import { AnalyzeVoiceInput, analyzeVoiceSample } from '../../server/voiceService.ts';

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const rateHeaders = authorizeAndRateLimit(request, RATE_LIMITS.analyze);
    // Keep slightly under Vercel's 4.5 MB serverless body limit
    const body = await parseJsonBody<AnalyzeVoiceInput>(request, 4_400_000);
    const result = await analyzeVoiceSample(body);
    return jsonResponse(result, 200, rateHeaders);
  } catch (error) {
    return errorJsonResponse(error);
  }
}

export async function GET() {
  return jsonResponse({ error: 'Method not allowed. Use POST /api/voices/analyze.' }, 405);
}
