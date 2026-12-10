import {
  RATE_LIMITS,
  authorizeAndRateLimit,
  errorJsonResponse,
  jsonResponse,
  parseJsonBody,
} from '../../server/vercelHelpers.ts';
import { GenerateSpeechInput, generateSpeechAudio } from '../../server/voiceService.ts';

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const rateHeaders = authorizeAndRateLimit(request, RATE_LIMITS.tts);
    const body = await parseJsonBody<GenerateSpeechInput>(request, 128 * 1024);
    const result = await generateSpeechAudio(body);
    return jsonResponse(result, 200, rateHeaders);
  } catch (error) {
    return errorJsonResponse(error);
  }
}

export async function GET() {
  return jsonResponse({ error: 'Method not allowed. Use POST /api/tts/generate.' }, 405);
}
