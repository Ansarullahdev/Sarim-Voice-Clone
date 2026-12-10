import { jsonResponse } from '../server/vercelHelpers.ts';

export const maxDuration = 10;

export async function GET() {
  return jsonResponse({
    ok: true,
    service: 'Sarim Voice Clone',
    runtime: 'vercel',
    apiKeyConfigured: Boolean(
      process.env.GEMINI_API_KEY?.trim() && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    ),
  });
}
