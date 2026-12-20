import { invalidateClientCache } from "./clientCache";

let pendingRequests = 0;
const listeners = new Set<() => void>();

export function subscribeInterfaceRequests(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getPendingInterfaceRequests() {
  return pendingRequests;
}

function notify() {
  for (const listener of listeners) listener();
}

export async function interfaceFetch(input: RequestInfo | URL, init?: RequestInit) {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const url = input instanceof Request ? input.url : String(input);
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(method)
    && (url.startsWith("/api/") || (typeof location !== "undefined" && url.startsWith(`${location.origin}/api/`)));
  if (mutation) {
    pendingRequests++;
    notify();
  }
  try {
    const response = await globalThis.fetch(input, init);
    if (mutation && response.ok) invalidateClientCache();
    return response;
  } finally {
    if (mutation) {
      pendingRequests--;
      notify();
    }
  }
}
