import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_BASE_VOICES = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'] as const;
type BaseVoiceName = (typeof ALLOWED_BASE_VOICES)[number];

function sanitizeBaseVoice(name?: string): BaseVoiceName {
  if (name && (ALLOWED_BASE_VOICES as readonly string[]).includes(name)) {
    return name as BaseVoiceName;
  }
  return 'Kore';
}

function getApiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your API key in Settings > Secrets.'
    );
  }
  return key;
}

let sharedAi: GoogleGenAI | null = null;
let sharedTtsAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAi;
}

// speechMetadata and speechConfig require v1beta on @google/genai >= 3.0.0
function getTtsAiClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!sharedTtsAi) {
    sharedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedTtsAi;
}

function formatApiError(error: unknown): { status: number; message: string } {
  const rawMessage =
    error instanceof Error ? error.message : 'An unexpected server error occurred.';
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('not configured')
  ) {
    return {
      status: 400,
      message:
        'Your Gemini API key appears missing or invalid. Please verify it in the Settings > Secrets panel.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429')) {
    return {
      status: 429,
      message:
        'Rate limit or quota reached for voice generation. Please wait a moment and try again.',
    };
  }
  if (lower.includes('invalid_argument') || lower.includes('400')) {
    return {
      status: 400,
      message: `Request could not be processed: ${rawMessage}`,
    };
  }
  return { status: 500, message: rawMessage };
}

const app = express();
app.use(express.json({ limit: '30mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'Sarim Voice Clone' });
});

// Analyze a voice sample (uploaded file or microphone recording) to build a cloned voice profile
app.post('/api/voices/analyze', async (req, res) => {
  try {
    const { audioBase64, mimeType, voiceName, userNotes } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      voiceName?: string;
      userNotes?: string;
    };

    if (!audioBase64 || !mimeType) {
      return res.status(400).json({ error: 'Audio data and MIME type are required.' });
    }

    const ai = getAiClient();

    // Normalize common browser audio MIME types
    const normalizedMime = mimeType.split(';')[0].trim() || 'audio/webm';

    const analysisPrompt = `Listen closely to this reference voice sample${voiceName ? ` for a voice named "${voiceName}"` : ''}.
${userNotes ? `The creator also described this voice as: "${userNotes}".` : ''}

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

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: normalizedMime,
              data: audioBase64,
            },
          },
          { text: analysisPrompt },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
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
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      baseVoice?: string;
      stylePrompt?: string;
      pitch?: string;
      pace?: string;
      timbre?: string;
      accent?: string;
      transcript?: string;
    };

    return res.json({
      baseVoice: sanitizeBaseVoice(parsed.baseVoice),
      stylePrompt:
        parsed.stylePrompt ||
        'Natural, clear, expressive speaker with balanced pacing and warm vocal presence.',
      pitch: parsed.pitch || 'Medium',
      pace: parsed.pace || 'Natural',
      timbre: parsed.timbre || 'Balanced Studio',
      accent: parsed.accent || 'Natural English',
      transcript: parsed.transcript || '',
    });
  } catch (error) {
    const formatted = formatApiError(error);
    return res.status(formatted.status).json({ error: formatted.message });
  }
});

// Generate speech from script using a cloned voice or studio voice
app.post('/api/tts/generate', async (req, res) => {
  try {
    const {
      script,
      mode = 'single',
      voice,
      secondaryVoice,
      emotion = 'Natural',
      pace = 'Natural',
      clarity = 'Studio Crisp',
    } = req.body as {
      script?: string;
      mode?: 'single' | 'dialogue';
      voice?: {
        name: string;
        baseVoice: string;
        stylePrompt: string;
        isCloned?: boolean;
      };
      secondaryVoice?: {
        name: string;
        baseVoice: string;
        stylePrompt: string;
      };
      emotion?: string;
      pace?: string;
      clarity?: string;
    };

    const trimmedScript = (script ?? '').trim();
    if (!trimmedScript) {
      return res.status(400).json({ error: 'Please enter a script before generating speech.' });
    }
    if (trimmedScript.length > 5000) {
      return res
        .status(400)
        .json({ error: 'Script exceeds the 5,000-character limit per generation.' });
    }
    if (!voice) {
      return res.status(400).json({ error: 'Please select a voice first.' });
    }

    const ttsAi = getTtsAiClient();
    const primaryBaseVoice = sanitizeBaseVoice(voice.baseVoice);

    const hasExpressiveTags = /<(breath|laugh|gasp)>|\|(yeah|mhm)\|/i.test(trimmedScript);

    if (mode === 'dialogue' && secondaryVoice) {
      const secondaryBaseVoice = sanitizeBaseVoice(secondaryVoice.baseVoice);
      const speakerAName = voice.name.replace(/[^a-zA-Z0-9 ]/g, '').trim() || 'Speaker A';
      const speakerBName =
        secondaryVoice.name.replace(/[^a-zA-Z0-9 ]/g, '').trim() || 'Speaker B';

      // Ensure unique speaker identifiers for multiSpeakerVoiceConfig (must be exactly 2)
      const labelA = speakerAName;
      const labelB = speakerBName === speakerAName ? `${speakerBName} 2` : speakerBName;

      // Split script into alternating or labeled parts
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
          ? `${secondaryVoice.stylePrompt}. Emotion: ${emotion}. Pace: ${pace}.`
          : `${voice.stylePrompt}. Emotion: ${emotion}. Pace: ${pace}.`;

        parts.push({
          text: `${activeLabel}: ${cleanLine}`,
          speechMetadata: {
            speaker: activeLabel,
            style: activeStyle,
          },
        });
      });

      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-tts',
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
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        return res.status(502).json({ error: 'No audio was returned by the speech synthesizer.' });
      }

      return res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
        modelUsed: 'gemini-3.8-flash-tts',
      });
    }

    // Single speaker generation
    // Use gemini-3.8-flash-tts for cloned voices (Voice Design) or expressive tags;
    // gemini-3.8-flash-lite-tts for fast standard preset voice synthesis.
    const modelName =
      voice.isCloned || hasExpressiveTags ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';

    const styleModifiers: string[] = [voice.stylePrompt];
    if (emotion && emotion !== 'Natural') {
      styleModifiers.push(`Delivery mood: ${emotion}`);
    }
    if (pace && pace !== 'Natural') {
      styleModifiers.push(`Speaking pace: ${pace}`);
    }
    if (clarity) {
      styleModifiers.push(`Recording texture: ${clarity}`);
    }

    const response = await ttsAi.models.generateContent({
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
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      return res.status(502).json({ error: 'No audio was returned by the speech synthesizer.' });
    }

    return res.json({
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
      modelUsed: modelName,
    });
  } catch (error) {
    const formatted = formatApiError(error);
    return res.status(formatted.status).json({ error: formatted.message });
  }
});

// Polish or format a script for natural spoken delivery
app.post('/api/script/enhance', async (req, res) => {
  try {
    const { script, mode = 'single', tone = 'Natural', addBreaths = true } = req.body as {
      script?: string;
      mode?: 'single' | 'dialogue';
      tone?: string;
      addBreaths?: boolean;
    };

    const trimmed = (script ?? '').trim();
    if (!trimmed) {
      return res.status(400).json({ error: 'Enter some draft text first to polish.' });
    }

    const ai = getAiClient();
    const prompt =
      mode === 'dialogue'
        ? `Rewrite and polish this text into a crisp, natural two-speaker spoken dialogue script formatted with "Speaker 1:" and "Speaker 2:" prefixes on each line. Tone: ${tone}. ${
            addBreaths
              ? 'You may sparingly insert natural cues like <breath> or |yeah| where realistic.'
              : 'Do not add special tags.'
          } Return ONLY the script text with no commentary.\n\nDraft:\n${trimmed}`
        : `Polish this text so it sounds natural, fluid, and expressive when read aloud by a voice actor. Improve punctuation and sentence rhythm for speech. Tone: ${tone}. ${
            addBreaths
              ? 'You may include up to 1 or 2 subtle <breath> cues at natural pauses.'
              : 'Do not add special tags.'
          } Preserve the original meaning and keep roughly the same length. Return ONLY the polished script with no commentary.\n\nDraft:\n${trimmed}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    return res.json({
      enhancedScript: (response.text ?? trimmed).trim(),
    });
  } catch (error) {
    const formatted = formatApiError(error);
    return res.status(formatted.status).json({ error: formatted.message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sarim Voice Clone server listening on http://localhost:${PORT}`);
  });
}

startServer();
