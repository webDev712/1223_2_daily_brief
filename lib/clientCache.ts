type CacheEntry = {
  data: unknown;
  ts: number;
};

const responseCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export interface FetchCachedOptions<T> {
  freshMs?: number;
  ttlMs?: number;
  staleWhileRevalidate?: boolean;
  onUpdate?: (data: T) => void;
  timeoutMs?: number;
}

async function fetchJsonDirect<T>(url: string, timeoutMs = 20000): Promise<T> {
  const existing = inFlightRequests.get(url);
  if (existing) return existing as Promise<T>;

  const promise = (async () => {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), {
        status: res.status,
      });
    }
    responseCache.set(url, { data, ts: Date.now() });
    return data as T;
  })().finally(() => {
    if (inFlightRequests.get(url) === promise) {
      inFlightRequests.delete(url);
    }
  });

  inFlightRequests.set(url, promise);
  return promise;
}

export function getCachedJson<T>(url: string, ttlMs = 300000): T | undefined {
  const entry = responseCache.get(url);
  if (!entry) return undefined;
  if (Date.now() - entry.ts >= ttlMs) return undefined;
  return entry.data as T;
}

export async function fetchCachedJson<T>(
  url: string,
  options: FetchCachedOptions<T> = {}
): Promise<T> {
  const {
    freshMs = 30000,
    ttlMs = 300000,
    staleWhileRevalidate = true,
    onUpdate,
    timeoutMs = 20000,
  } = options;

  const entry = responseCache.get(url);
  if (entry) {
    const age = Date.now() - entry.ts;
    if (age < freshMs) {
      return entry.data as T;
    }
    if (staleWhileRevalidate && age < ttlMs) {
      void fetchJsonDirect<T>(url, timeoutMs)
        .then((fresh) => {
          onUpdate?.(fresh);
        })
        .catch(() => {});
      return entry.data as T;
    }
  }

  return fetchJsonDirect<T>(url, timeoutMs);
}

export function invalidateClientCache(urlPrefix?: string) {
  if (!urlPrefix) {
    responseCache.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.startsWith(urlPrefix)) {
      responseCache.delete(key);
    }
  }
}
