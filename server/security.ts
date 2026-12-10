import crypto from 'crypto';

export class HttpError extends Error {
  status: number;
  headers?: Record<string, string>;

  constructor(status: number, message: string, headers?: Record<string, string>) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

export interface SessionPayload {
  sid: string;
  iat: number;
  exp: number;
}

export interface RateLimitConfig {
  name: string;
  windowMs: number;
  maxRequests: number;
  hourlyMaxRequests: number;
}

export const RATE_LIMITS: Record<'tts' | 'analyze' | 'enhance' | 'auth', RateLimitConfig> = {
  tts: {
    name: 'tts',
    windowMs: 60_000,
    maxRequests: 12,
    hourlyMaxRequests: 60,
  },
  analyze: {
    name: 'analyze',
    windowMs: 60_000,
    maxRequests: 6,
    hourlyMaxRequests: 25,
  },
  enhance: {
    name: 'enhance',
    windowMs: 60_000,
    maxRequests: 15,
    hourlyMaxRequests: 80,
  },
  auth: {
    name: 'auth',
    windowMs: 60_000,
    maxRequests: 20,
    hourlyMaxRequests: 100,
  },
};

const globalStore = globalThis as typeof globalThis & {
  __sarimFallbackSecret?: Buffer;
  __sarimRateLimitBuckets?: Map<string, number[]>;
};

function getSigningSecret(): Buffer {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }

  // Derive a consistent signing key across serverless invocations when GEMINI_API_KEY is present
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey && geminiKey !== 'MY_GEMINI_API_KEY') {
    return crypto
      .createHmac('sha256', 'sarim-voice-clone-session-signing-v1')
      .update(geminiKey)
      .digest();
  }

  if (!globalStore.__sarimFallbackSecret) {
    globalStore.__sarimFallbackSecret = crypto.randomBytes(32);
  }
  return globalStore.__sarimFallbackSecret;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function fromBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

export function isAccessCodeConfigured(): boolean {
  return Boolean(process.env.STUDIO_ACCESS_CODE?.trim());
}

export function verifyAccessCode(candidate?: string): boolean {
  const configured = process.env.STUDIO_ACCESS_CODE?.trim();
  if (!configured) return true;
  if (!candidate || typeof candidate !== 'string') return false;

  const expectedHash = crypto.createHash('sha256').update(configured).digest();
  const actualHash = crypto.createHash('sha256').update(candidate.trim()).digest();
  return crypto.timingSafeEqual(expectedHash, actualHash);
}

export function issueSessionToken(ttlSeconds = 3600): {
  token: string;
  expiresAt: number;
  sid: string;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const sid = crypto.randomUUID();
  const payload: SessionPayload = {
    sid,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest();
  const token = `${encodedPayload}.${toBase64Url(signature)}`;
  return {
    token,
    expiresAt: payload.exp * 1000,
    sid,
  };
}

export function verifySessionToken(authHeader?: string | null): SessionPayload {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new HttpError(401, 'Authentication required. Please refresh your studio session.');
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new HttpError(401, 'Invalid session token.');
  }

  const [encodedPayload, encodedSignature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = fromBase64Url(encodedSignature);
  } catch {
    throw new HttpError(401, 'Invalid session signature.');
  }

  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    throw new HttpError(401, 'Session signature verification failed.');
  }

  let payload: SessionPayload;
  try {
    payload = JSON.parse(fromBase64Url(encodedPayload).toString('utf8')) as SessionPayload;
  } catch {
    throw new HttpError(401, 'Malformed session payload.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.sid || typeof payload.exp !== 'number' || payload.exp < nowSec) {
    throw new HttpError(401, 'Session expired. Renewing session...');
  }

  return payload;
}

export function extractClientIp(headers: {
  get(name: string): string | null;
}): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'unknown';
}

export function verifySameOriginIfBrowser(headers: {
  get(name: string): string | null;
}): void {
  const origin = headers.get('origin');
  if (!origin) return;

  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    throw new HttpError(403, 'Invalid request origin.');
  }

  const forwardedHost = headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
  const host = headers.get('host')?.trim().toLowerCase();
  const vercelUrl = process.env.VERCEL_URL?.trim().toLowerCase();
  const appUrl = process.env.APP_URL?.trim();

  const allowedHosts = new Set<string>();
  if (forwardedHost) allowedHosts.add(forwardedHost);
  if (host) allowedHosts.add(host);
  if (vercelUrl) allowedHosts.add(vercelUrl);
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      allowedHosts.add(new URL(appUrl).host.toLowerCase());
    } catch {
      // ignore invalid APP_URL placeholder
    }
  }

  if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
    throw new HttpError(403, 'Cross-origin API requests are not permitted.');
  }
}

export function checkRateLimit(
  config: RateLimitConfig,
  identifier: string
): Record<string, string> {
  if (!globalStore.__sarimRateLimitBuckets) {
    globalStore.__sarimRateLimitBuckets = new Map();
  }
  const buckets = globalStore.__sarimRateLimitBuckets;
  const now = Date.now();
  const hourMs = 3_600_000;
  const key = `${config.name}:${identifier}`;

  // Periodic cleanup if map grows
  if (buckets.size > 2000) {
    for (const [k, stamps] of buckets.entries()) {
      const recent = stamps.filter((t) => now - t < hourMs);
      if (recent.length === 0) {
        buckets.delete(k);
      } else {
        buckets.set(k, recent);
      }
    }
  }

  const existing = (buckets.get(key) ?? []).filter((t) => now - t < hourMs);
  const withinWindow = existing.filter((t) => now - t < config.windowMs);

  if (withinWindow.length >= config.maxRequests) {
    const oldestInWindow = withinWindow[0];
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldestInWindow + config.windowMs - now) / 1000)
    );
    throw new HttpError(
      429,
      `Rate limit reached (${config.maxRequests} requests per minute). Please wait ${retryAfterSec}s before trying again.`,
      {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(config.maxRequests),
        'X-RateLimit-Remaining': '0',
      }
    );
  }

  if (existing.length >= config.hourlyMaxRequests) {
    const oldestInHour = existing[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldestInHour + hourMs - now) / 1000));
    throw new HttpError(
      429,
      `Hourly usage limit reached (${config.hourlyMaxRequests} requests/hour). Please try again later.`,
      {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(config.hourlyMaxRequests),
        'X-RateLimit-Remaining': '0',
      }
    );
  }

  existing.push(now);
  buckets.set(key, existing);

  const remaining = Math.max(0, config.maxRequests - withinWindow.length - 1);
  return {
    'X-RateLimit-Limit': String(config.maxRequests),
    'X-RateLimit-Remaining': String(remaining),
    'X-RateLimit-Reset': String(Math.ceil((now + config.windowMs) / 1000)),
  };
}
