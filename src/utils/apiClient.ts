// In-memory session token store (never persisted to localStorage or sessionStorage)
let memoryToken: string | null = null;
let memoryExpiresAt = 0;
let sessionPromise: Promise<string> | null = null;
let onAuthRequiredCallback: (() => void) | null = null;

export function registerAuthRequiredHandler(handler: () => void): () => void {
  onAuthRequiredCallback = handler;
  return () => {
    if (onAuthRequiredCallback === handler) {
      onAuthRequiredCallback = null;
    }
  };
}

export function clearInMemorySession(): void {
  memoryToken = null;
  memoryExpiresAt = 0;
}

export function hasActiveInMemorySession(): boolean {
  return Boolean(memoryToken && Date.now() < memoryExpiresAt - 15_000);
}

async function parseSafeJson<T>(response: Response): Promise<T & { error?: string }> {
  const text = await response.text();
  if (!text) {
    return {} as T & { error?: string };
  }
  try {
    return JSON.parse(text) as T & { error?: string };
  } catch {
    return {
      error: `Server returned status ${response.status} (${response.statusText || 'Unexpected response'}).`,
    } as T & { error?: string };
  }
}

export async function fetchSessionRequirements(): Promise<{ requiresAccessCode: boolean }> {
  const response = await fetch('/api/auth/session', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  const data = await parseSafeJson<{ requiresAccessCode?: boolean }>(response);
  if (!response.ok) {
    throw new Error(data.error || 'Unable to verify studio session settings.');
  }
  return { requiresAccessCode: Boolean(data.requiresAccessCode) };
}

export async function createOrRefreshSession(accessCode?: string): Promise<string> {
  if (!accessCode && sessionPromise) {
    return sessionPromise;
  }

  const run = (async () => {
    const response = await fetch('/api/auth/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(accessCode ? { accessCode } : {}),
    });

    const data = await parseSafeJson<{
      token?: string;
      expiresAt?: number;
      requiresAccessCode?: boolean;
    }>(response);

    if (!response.ok || !data.token) {
      if (response.status === 401 && onAuthRequiredCallback) {
        onAuthRequiredCallback();
      }
      throw new Error(data.error || 'Could not establish a studio session.');
    }

    memoryToken = data.token;
    memoryExpiresAt = data.expiresAt ?? Date.now() + 3600 * 1000;
    return data.token;
  })();

  if (!accessCode) {
    sessionPromise = run.finally(() => {
      sessionPromise = null;
    });
    return sessionPromise;
  }

  return run;
}

export async function apiPostJson<T>(url: string, body: unknown): Promise<T> {
  let token = hasActiveInMemorySession() ? memoryToken : null;
  if (!token) {
    token = await createOrRefreshSession();
  }

  const makeRequest = async (bearer: string) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify(body),
    });

  let response = await makeRequest(token);

  // If the token expired mid-session, attempt one transparent refresh
  if (response.status === 401) {
    clearInMemorySession();
    try {
      token = await createOrRefreshSession();
      response = await makeRequest(token);
    } catch (refreshError) {
      if (onAuthRequiredCallback) {
        onAuthRequiredCallback();
      }
      throw refreshError;
    }
  }

  const data = await parseSafeJson<T>(response);
  if (!response.ok) {
    throw new Error(data.error || `Request failed with status ${response.status}.`);
  }

  return data;
}
