import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { HttpError } from './security.ts';

const ALLOWED_BASE_VOICES = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'] as const;
type BaseVoiceName = (typeof ALLOWED_BASE_VOICES)[number];

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/webm',
  'audio/flac',
]);

// Stay safely under Vercel's 4.5 MB serverless body ceiling (~4.2 MB raw JSON / ~3 MB binary audio)
export const MAX_AUDIO_BASE64_CHARS = 4_200_000;

const PRIMARY_MULTIMODAL_MODEL = 'gemini-3.5-flash-lite';
const SECONDARY_MULTIMODAL_MODEL = 'gemini-4-hydrogen';

function sanitizeBaseVoice(name?: string): BaseVoiceName {
  if (name && (ALLOWED_BASE_VOICES as readonly string[]).includes(name)) {
    return name as BaseVoiceName;
  }
  return 'Kore';
}

function getApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    console.error(
      '[Sarim Voice Clone][ConfigError]',
      JSON.stringify({ apiKeyConfigured: false, reason: 'GEMINI_API_KEY missing or placeholder' })
    );
    throw new HttpError(
      500,
      'GEMINI_API_KEY is not configured on the server. Add it in Vercel Environment Variables or Settings > Secrets.'
    );
  }
  return key;
}

const globalClients = globalThis as typeof globalThis & {
  __sarimSharedAi?: GoogleGenAI;
  __sarimSharedTtsAi?: GoogleGenAI;
  __sarimApiKeyHash?: string;
};

function ensureClients(): { ai: GoogleGenAI; ttsAi: GoogleGenAI } {
  const apiKey = getApiKey();
  if (!globalClients.__sarimSharedAi || globalClients.__sarimApiKeyHash !== apiKey) {
    globalClients.__sarimSharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    // speechMetadata and speechConfig require v1beta on @google/genai >= 3.0.0
    globalClients.__sarimSharedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    globalClients.__sarimApiKeyHash = apiKey;
  }

  return {
    ai: globalClients.__sarimSharedAi,
    ttsAi: globalClients.__sarimSharedTtsAi!,
  };
}

interface ParsedGeminiFailure {
  httpStatus?: number;
  apiCode?: number | string;
  apiStatus?: string;
  message: string;
}

function scrubSensitiveStrings(input: string): string {
  return input
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED_TOKEN]');
}

function parseGeminiFailure(error: unknown): ParsedGeminiFailure {
  const errObj = error as {
    status?: number;
    code?: number | string;
    message?: string;
  } | null;

  const rawMessage = errObj?.message || (error instanceof Error ? error.message : String(error));
  let httpStatus = typeof errObj?.status === 'number' ? errObj.status : undefined;
  let apiCode: number | string | undefined = errObj?.code;
  let apiStatus: string | undefined;
  let message = rawMessage;

  // @google/genai ApiError often serializes upstream Google API error JSON inside err.message
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: {
          code?: number | string;
          status?: string;
          message?: string;
        };
        code?: number | string;
        status?: string;
        message?: string;
      };
      const inner = parsed.error ?? parsed;
      if (inner.code !== undefined) apiCode = inner.code;
      if (typeof inner.code === 'number' && !httpStatus) httpStatus = inner.code;
      if (typeof inner.status === 'string') apiStatus = inner.status;
      if (typeof inner.message === 'string' && inner.message.trim()) {
        message = inner.message.trim();
      }
    } catch {
      // keep rawMessage if JSON parse fails
    }
  }

  return {
    httpStatus,
    apiCode,
    apiStatus,
    message: scrubSensitiveStrings(message),
  };
}

class UpstreamGeminiError extends Error {
  operation: string;
  modelName: string;
  httpStatus?: number;
  apiCode?: number | string;
  apiStatus?: string;

  constructor(operation: string, modelName: string, parsed: ParsedGeminiFailure) {
    super(parsed.message);
    this.operation = operation;
    this.modelName = modelName;
    this.httpStatus = parsed.httpStatus;
    this.apiCode = parsed.apiCode;
    this.apiStatus = parsed.apiStatus;
  }
}

function isTransientUpstreamFailure(parsed: ParsedGeminiFailure): boolean {
  const status = parsed.httpStatus ?? (typeof parsed.apiCode === 'number' ? parsed.apiCode : undefined);
  const apiStatus = (parsed.apiStatus ?? '').toUpperCase();
  const msg = parsed.message.toLowerCase();

  if (status === 503 || status === 502 || status === 504 || status === 500) {
    return true;
  }
  if (apiStatus === 'UNAVAILABLE' || apiStatus === 'INTERNAL' || apiStatus === 'DEADLINE_EXCEEDED') {
    return true;
  }
  return (
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed') ||
    msg.includes('socket hang up')
  );
}

async function callGeminiWithRetry<T>(
  operation: string,
  modelName: string,
  fn: () => Promise<T>,
  maxAttempts = 3
): Promise<T> {
  let lastParsed: ParsedGeminiFailure | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const parsed = parseGeminiFailure(error);
      lastParsed = parsed;

      const transient = isTransientUpstreamFailure(parsed);
      console.error(
        '[Sarim Voice Clone][GeminiAPIError]',
        JSON.stringify({
          operation,
          model: modelName,
          attempt,
          maxAttempts,
          transient,
          httpStatus: parsed.httpStatus ?? null,
          apiCode: parsed.apiCode ?? null,
          apiStatus: parsed.apiStatus ?? null,
          message: parsed.message,
          apiKeyConfigured: Boolean(
            process.env.GEMINI_API_KEY?.trim() &&
              process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
          ),
        })
      );

      if (!transient || attempt === maxAttempts) {
        throw new UpstreamGeminiError(operation, modelName, parsed);
      }

      const backoffMs = 400 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }

  throw new UpstreamGeminiError(
    operation,
    modelName,
    lastParsed ?? { message: 'Unknown upstream Gemini error.' }
  );
}

export function normalizeServiceError(error: unknown): {
  status: number;
  message: string;
  headers?: Record<string, string>;
} {
  if (error instanceof HttpError) {
    return {
      status: error.status,
      message: error.message,
      headers: error.headers,
    };
  }

  if (error instanceof UpstreamGeminiError) {
    const code =
      error.httpStatus ??
      (typeof error.apiCode === 'number' ? error.apiCode : undefined);
    const apiStatus = (error.apiStatus ?? '').toUpperCase();
    const lower = error.message.toLowerCase();

    // 1. Invalid or unauthenticated API key
    if (
      code === 401 ||
      apiStatus === 'UNAUTHENTICATED' ||
      lower.includes('api_key_invalid') ||
      lower.includes('api key not valid') ||
      lower.includes('api key expired')
    ) {
      return {
        status: 500,
        message:
          'Server GEMINI_API_KEY is invalid or expired. Verify GEMINI_API_KEY in Vercel Environment Variables.',
      };
    }

    // 2. Permission denied / API disabled / billing or access restriction
    if (code === 403 || apiStatus === 'PERMISSION_DENIED') {
      return {
        status: 403,
        message: `Gemini API permission denied for model ${error.modelName}: ${error.message}`,
      };
    }

    // 3. Model unavailable / not found / unsupported for endpoint
    if (code === 404 || apiStatus === 'NOT_FOUND') {
      return {
        status: 502,
        message: `Gemini model "${error.modelName}" is unavailable or unsupported on this API endpoint: ${error.message}`,
      };
    }

    // 4. Quota exhaustion / rate limit
    if (code === 429 || apiStatus === 'RESOURCE_EXHAUSTED') {
      return {
        status: 429,
        message: `Gemini API quota or rate limit exceeded for ${error.modelName}. ${error.message}`,
      };
    }

    // 5. Invalid request / unsupported audio payload / bad arguments
    if (code === 400 || apiStatus === 'INVALID_ARGUMENT') {
      return {
        status: 400,
        message: `Invalid request for ${error.modelName}: ${error.message}`,
      };
    }

    // 6. Genuine upstream overload / temporary unavailability
    if (code === 503 || apiStatus === 'UNAVAILABLE') {
      return {
        status: 503,
        message: `Gemini model "${error.modelName}" is temporarily overloaded (${error.message}). Please try again shortly.`,
      };
    }

    // 7. Other upstream 5xx / timeout
    return {
      status: code && code >= 500 && code < 600 ? code : 502,
      message: `Upstream Gemini error (${error.modelName}): ${error.message}`,
    };
  }

  const fallbackMessage = scrubSensitiveStrings(
    error instanceof Error ? error.message : 'An unexpected server error occurred.'
  );
  console.error('[Sarim Voice Clone][UnhandledServiceError]', fallbackMessage);
  return { status: 500, message: fallbackMessage };
}

export interface AnalyzeVoiceInput {
  audioBase64?: string;
  mimeType?: string;
  voiceName?: string;
  userNotes?: string;
}

export async function analyzeVoiceSample(input: AnalyzeVoiceInput) {
  const { audioBase64, mimeType, voiceName, userNotes } = input;

  if (!audioBase64 || typeof audioBase64 !== 'string' || !mimeType || typeof mimeType !== 'string') {
    throw new HttpError(400, 'Audio data and MIME type are required.');
  }

  if (audioBase64.length > MAX_AUDIO_BASE64_CHARS) {
    throw new HttpError(
      413,
      'Audio sample is too large for processing. Please upload or record a clip under 3 MB (5–45 seconds).'
    );
  }

  const normalizedMime = mimeType.split(';')[0].trim().toLowerCase() || 'audio/webm';
  if (!ALLOWED_AUDIO_MIMES.has(normalizedMime)) {
    throw new HttpError(
      400,
      `Unsupported audio format (${normalizedMime}). Use WAV, MP3, M4A, OGG, or WebM.`
    );
  }

  const cleanName = typeof voiceName === 'string' ? voiceName.trim().slice(0, 60) : '';
  const cleanNotes = typeof userNotes === 'string' ? userNotes.trim().slice(0, 120) : '';

  const { ai } = ensureClients();

  const analysisPrompt = `Listen closely to this reference voice sample${cleanName ? ` for a voice named "${cleanName}"` : ''}.
${cleanNotes ? `The creator also described this voice as: "${cleanNotes}".` : ''}

Your job is to extract an accurate vocal profile so our speech synthesizer can clone this speaker's delivery, pitch, cadence, warmth, and accent as closely as possible.

Choose the single closest prebuilt base voice from these 5 exact options:
- "Charon": Deep, warm, grounded baritone/bass voice
- "Fenrir": Textured, resonant, strong low-to-mid masculine voice
- "Puck": Bright, energetic, youthful, expressive mid-high voice
- "Kore": Clear, articulate, balanced, warm alto/mezzo voice
- "Zephyr": Soft, smooth, airy, gentle calm voice

Return JSON with:
1. baseVoice: One of "Puck", "Charon", "Kore", "Fenrir", or "Zephyr".
2. stylePrompt: A vivid 2-3 sentence voice-direction prompt describing exact vocal timbre, pitch register, resonance, speaking tempo, articulation, breathiness, accent/cadence, and emotional warmth.
3. pitch: One of "Deep", "Medium-Low", "Medium", "Medium-High", "Bright".
4. pace: One of "Slow", "Measured", "Natural", "Brisk".
5. timbre: A concise 2-3 word label (e.g., "Warm Baritone", "Crisp Alto", "Velvet Tenor").
6. accent: Concise accent/dialect label detected (e.g., "Neutral North American", "South Asian English", "British RP", "Global English").
7. transcript: Accurate brief transcript of the spoken sample (or description if non-verbal).`;

  const contents = {
    parts: [
      {
        inlineData: {
          mimeType: normalizedMime,
          data: audioBase64,
        },
      },
      { text: analysisPrompt },
    ],
  };

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      baseVoice: { type: Type.STRING },
      stylePrompt: { type: Type.STRING },
      pitch: { type: Type.STRING },
      pace: { type: Type.STRING },
      timbre: { type: Type.STRING },
      accent: { type: Type.STRING },
      transcript: { type: Type.STRING },
    },
    required: ['baseVoice', 'stylePrompt', 'pitch', 'pace', 'timbre', 'accent', 'transcript'],
  };

  let response;
  try {
    response = await callGeminiWithRetry('analyzeVoiceSample', PRIMARY_MULTIMODAL_MODEL, () =>
      ai.models.generateContent({
        model: PRIMARY_MULTIMODAL_MODEL,
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema,
        },
      })
    );
  } catch (primaryErr) {
    // Only fall back on genuine temporary availability/overload errors, never on 400/401/403/429
    if (
      primaryErr instanceof UpstreamGeminiError &&
      (primaryErr.httpStatus === 503 || primaryErr.apiStatus === 'UNAVAILABLE')
    ) {
      response = await callGeminiWithRetry(
        'analyzeVoiceSample:fallback',
        SECONDARY_MULTIMODAL_MODEL,
        () =>
          ai.models.generateContent({
            model: SECONDARY_MULTIMODAL_MODEL,
            contents,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema,
            },
          }),
        2
      );
    } else {
      throw primaryErr;
    }
  }

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    baseVoice?: string;
    stylePrompt?: string;
    pitch?: string;
    pace?: string;
    timbre?: string;
    accent?: string;
    transcript?: string;
  };

  return {
    baseVoice: sanitizeBaseVoice(parsed.baseVoice),
    stylePrompt:
      parsed.stylePrompt ||
      'Natural, clear, expressive speaker with balanced pacing and warm vocal presence.',
    pitch: parsed.pitch || 'Medium',
    pace: parsed.pace || 'Natural',
    timbre: parsed.timbre || 'Balanced Studio',
    accent: parsed.accent || 'Natural English',
    transcript: parsed.transcript || '',
  };
}

export interface GenerateSpeechInput {
  script?: string;
  mode?: 'single' | 'dialogue';
  voice?: {
    name?: string;
    baseVoice?: string;
    stylePrompt?: string;
    isCloned?: boolean;
  };
  secondaryVoice?: {
    name?: string;
    baseVoice?: string;
    stylePrompt?: string;
  };
  emotion?: string;
  pace?: string;
  clarity?: string;
}

export async function generateSpeechAudio(input: GenerateSpeechInput) {
  const {
    script,
    mode = 'single',
    voice,
    secondaryVoice,
    emotion = 'Natural',
    pace = 'Natural',
    clarity = 'Studio Crisp',
  } = input;

  if (typeof script !== 'string' || !script.trim()) {
    throw new HttpError(400, 'Please enter a script before generating speech.');
  }

  const trimmedScript = script.trim();
  if (trimmedScript.length > 5000) {
    throw new HttpError(400, 'Script exceeds the 5,000-character limit per generation.');
  }
  if (!voice || typeof voice !== 'object') {
    throw new HttpError(400, 'Please select a voice first.');
  }

  const { ttsAi } = ensureClients();
  const primaryBaseVoice = sanitizeBaseVoice(voice.baseVoice);
  const primaryStyle =
    (typeof voice.stylePrompt === 'string' && voice.stylePrompt.trim().slice(0, 600)) ||
    'Natural, clear, expressive studio speaker.';
  const cleanEmotion = typeof emotion === 'string' ? emotion.trim().slice(0, 40) : 'Natural';
  const cleanPace = typeof pace === 'string' ? pace.trim().slice(0, 40) : 'Natural';
  const cleanClarity = typeof clarity === 'string' ? clarity.trim().slice(0, 60) : 'Studio Crisp';

  const hasExpressiveTags = /<(breath|laugh|gasp)>|\|(yeah|mhm)\|/i.test(trimmedScript);

  if (mode === 'dialogue' && secondaryVoice && typeof secondaryVoice === 'object') {
    const secondaryBaseVoice = sanitizeBaseVoice(secondaryVoice.baseVoice);
    const secondaryStyle =
      (typeof secondaryVoice.stylePrompt === 'string' &&
        secondaryVoice.stylePrompt.trim().slice(0, 600)) ||
      'Natural, clear conversational speaker.';

    const speakerAName =
      (typeof voice.name === 'string' ? voice.name.replace(/[^a-zA-Z0-9 ]/g, '').trim() : '') ||
      'Speaker A';
    const speakerBName =
      (typeof secondaryVoice.name === 'string'
        ? secondaryVoice.name.replace(/[^a-zA-Z0-9 ]/g, '').trim()
        : '') || 'Speaker B';

    const labelA = speakerAName;
    const labelB = speakerBName === speakerAName ? `${speakerBName} 2` : speakerBName;

    const lines = trimmedScript
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);

    const parts: Array<{
      text: string;
      speechMetadata: { speaker: string; style: string };
    }> = [];

    lines.forEach((line, idx) => {
      const prefixA = new RegExp(`^(${labelA}|Speaker\\s*1|A)\\s*:\\s*`, 'i');
      const prefixB = new RegExp(`^(${labelB}|Speaker\\s*2|B)\\s*:\\s*`, 'i');

      let useSpeakerB = idx % 2 === 1;
      let cleanLine = line;

      if (prefixA.test(line)) {
        useSpeakerB = false;
        cleanLine = line.replace(prefixA, '');
      } else if (prefixB.test(line)) {
        useSpeakerB = true;
        cleanLine = line.replace(prefixB, '');
      }

      const activeLabel = useSpeakerB ? labelB : labelA;
      const activeStyle = useSpeakerB
        ? `${secondaryStyle}. Emotion: ${cleanEmotion}. Pace: ${cleanPace}.`
        : `${primaryStyle}. Emotion: ${cleanEmotion}. Pace: ${cleanPace}.`;

      parts.push({
        text: `${activeLabel}: ${cleanLine}`,
        speechMetadata: {
          speaker: activeLabel,
          style: activeStyle,
        },
      });
    });

    const dialogueModel = 'gemini-3.8-flash-tts';
    const response = await callGeminiWithRetry('generateSpeechAudio:dialogue', dialogueModel, () =>
      ttsAi.models.generateContent({
        model: dialogueModel,
        contents: [
          {
            role: 'user',
            parts,
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            multiSpeakerVoiceConfig: {
              speakerVoiceConfigs: [
                {
                  speaker: labelA,
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: primaryBaseVoice },
                  },
                },
                {
                  speaker: labelB,
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: secondaryBaseVoice },
                  },
                },
              ],
            },
          },
        },
      })
    );

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      throw new HttpError(502, 'No audio was returned by the speech synthesizer.');
    }

    return {
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
      modelUsed: dialogueModel,
    };
  }

  const modelName =
    voice.isCloned || hasExpressiveTags ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';

  const styleModifiers: string[] = [primaryStyle];
  if (cleanEmotion && cleanEmotion !== 'Natural') {
    styleModifiers.push(`Delivery mood: ${cleanEmotion}`);
  }
  if (cleanPace && cleanPace !== 'Natural') {
    styleModifiers.push(`Speaking pace: ${cleanPace}`);
  }
  if (cleanClarity) {
    styleModifiers.push(`Recording texture: ${cleanClarity}`);
  }

  const response = await callGeminiWithRetry('generateSpeechAudio:single', modelName, () =>
    ttsAi.models.generateContent({
      model: modelName,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: trimmedScript,
              speechMetadata: {
                style: styleModifiers.join('. '),
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: primaryBaseVoice },
          },
        },
      },
    })
  );

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new HttpError(502, 'No audio was returned by the speech synthesizer.');
  }

  return {
    audioBase64: base64Audio,
    mimeType: 'audio/wav',
    modelUsed: modelName,
  };
}

export interface EnhanceScriptInput {
  script?: string;
  mode?: 'single' | 'dialogue';
  tone?: string;
  addBreaths?: boolean;
}

export async function enhanceScriptText(input: EnhanceScriptInput) {
  const { script, mode = 'single', tone = 'Natural', addBreaths = true } = input;

  if (typeof script !== 'string' || !script.trim()) {
    throw new HttpError(400, 'Enter some draft text first to polish.');
  }

  const trimmed = script.trim();
  if (trimmed.length > 5000) {
    throw new HttpError(400, 'Draft text exceeds the 5,000-character limit.');
  }

  const cleanTone = typeof tone === 'string' ? tone.trim().slice(0, 40) : 'Natural';
  const { ai } = ensureClients();

  const prompt =
    mode === 'dialogue'
      ? `Rewrite and polish this text into a crisp, natural two-speaker spoken dialogue script formatted with "Speaker 1:" and "Speaker 2:" prefixes on each line. Tone: ${cleanTone}. ${
          addBreaths
            ? 'You may sparingly insert natural cues like <breath> or |yeah| where realistic.'
            : 'Do not add special tags.'
        } Return ONLY the script text with no commentary.\n\nDraft:\n${trimmed}`
      : `Polish this text so it sounds natural, fluid, and expressive when read aloud by a voice actor. Improve punctuation and sentence rhythm for speech. Tone: ${cleanTone}. ${
          addBreaths
            ? 'You may include up to 1 or 2 subtle <breath> cues at natural pauses.'
            : 'Do not add special tags.'
        } Preserve the original meaning and keep roughly the same length. Return ONLY the polished script with no commentary.\n\nDraft:\n${trimmed}`;

  let response;
  try {
    response = await callGeminiWithRetry('enhanceScriptText', PRIMARY_MULTIMODAL_MODEL, () =>
      ai.models.generateContent({
        model: PRIMARY_MULTIMODAL_MODEL,
        contents: prompt,
      })
    );
  } catch (primaryErr) {
    if (
      primaryErr instanceof UpstreamGeminiError &&
      (primaryErr.httpStatus === 503 || primaryErr.apiStatus === 'UNAVAILABLE')
    ) {
      response = await callGeminiWithRetry(
        'enhanceScriptText:fallback',
        SECONDARY_MULTIMODAL_MODEL,
        () =>
          ai.models.generateContent({
            model: SECONDARY_MULTIMODAL_MODEL,
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
        2
      );
    } else {
      throw primaryErr;
    }
  }

  return {
    enhancedScript: (response.text ?? trimmed).trim(),
  };
}
