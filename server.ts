import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  HttpError,
  RATE_LIMITS,
  RateLimitConfig,
  checkRateLimit,
  isAccessCodeConfigured,
  issueSessionToken,
  verifyAccessCode,
  verifySameOriginIfBrowser,
  verifySessionToken,
} from './server/security.ts';
import {
  AnalyzeVoiceInput,
  EnhanceScriptInput,
  GenerateSpeechInput,
  analyzeVoiceSample,
  enhanceScriptText,
  generateSpeechAudio,
  normalizeServiceError,
} from './server/voiceService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

function toHeaderReader(req: Request) {
  return {
    get(name: string): string | null {
      const value = req.headers[name.toLowerCase()];
      if (Array.isArray(value)) return value[0] ?? null;
      return typeof value === 'string' ? value : null;
    },
  };
}

function getExpressClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function applyHeaders(res: Response, headers?: Record<string, string>) {
  if (!headers) return;
  for (const [k, v] of Object.entries(headers)) {
    res.setHeader(k, v);
  }
}

function sendError(res: Response, error: unknown) {
  const normalized = normalizeServiceError(error);
  applyHeaders(res, normalized.headers);
  return res.status(normalized.status).json({ error: normalized.message });
}

function authorizeAndLimit(req: Request, res: Response, limitConfig: RateLimitConfig) {
  const headers = toHeaderReader(req);
  verifySameOriginIfBrowser(headers);
  const session = verifySessionToken(headers.get('authorization'));
  const ip = getExpressClientIp(req);
  const identifier = ip !== 'unknown' ? `${ip}:${session.sid}` : session.sid;
  const rateHeaders = checkRateLimit(limitConfig, identifier);
  applyHeaders(res, rateHeaders);
}

const app = express();
app.set('trust proxy', 1);
app.use('/api', express.json({ limit: '4500kb' }));

app.use('/api', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err && typeof err === 'object' && 'type' in err) {
    const typed = err as { type?: string };
    if (typed.type === 'entity.too.large') {
      return res
        .status(413)
        .json({ error: 'Audio or request payload is too large. Keep uploads under 3 MB.' });
    }
    if (typed.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body must be valid JSON.' });
    }
  }
  return next(err);
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'Sarim Voice Clone',
    runtime: 'express',
    apiKeyConfigured: Boolean(
      process.env.GEMINI_API_KEY?.trim() && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    ),
  });
});

app.get('/api/auth/session', (req, res) => {
  try {
    verifySameOriginIfBrowser(toHeaderReader(req));
    return res.json({
      requiresAccessCode: isAccessCodeConfigured(),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

app.post('/api/auth/session', (req, res) => {
  try {
    verifySameOriginIfBrowser(toHeaderReader(req));
    const ip = getExpressClientIp(req);
    const rateHeaders = checkRateLimit(RATE_LIMITS.auth, ip);
    applyHeaders(res, rateHeaders);

    const requiresAccessCode = isAccessCodeConfigured();
    const { accessCode } = (req.body ?? {}) as { accessCode?: string };
    if (requiresAccessCode && !verifyAccessCode(accessCode)) {
      throw new HttpError(401, 'Invalid studio access code.');
    }

    const session = issueSessionToken(3600);
    return res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      requiresAccessCode,
    });
  } catch (error) {
    return sendError(res, error);
  }
});

app.post('/api/voices/analyze', async (req, res) => {
  try {
    authorizeAndLimit(req, res, RATE_LIMITS.analyze);
    const result = await analyzeVoiceSample((req.body ?? {}) as AnalyzeVoiceInput);
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
});

app.post('/api/tts/generate', async (req, res) => {
  try {
    authorizeAndLimit(req, res, RATE_LIMITS.tts);
    const result = await generateSpeechAudio((req.body ?? {}) as GenerateSpeechInput);
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
});

app.post('/api/script/enhance', async (req, res) => {
  try {
    authorizeAndLimit(req, res, RATE_LIMITS.enhance);
    const result = await enhanceScriptText((req.body ?? {}) as EnhanceScriptInput);
    return res.json(result);
  } catch (error) {
    return sendError(res, error);
  }
});

// Ensure unknown /api/* paths always return structured JSON 404, never HTML
app.all('/api/*', (_req, res) => {
  return res.status(404).json({ error: 'API route not found.' });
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
