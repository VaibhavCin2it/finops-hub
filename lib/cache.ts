import "server-only";

type Entry = { at: number; value: Promise<unknown>; ok: boolean };
const store = new Map<string, Entry>();

/**
 * Memoise an async call for `ttlMs`. Concurrent callers share one in-flight promise.
 * Failures are kept for 60 seconds only, so a fixed setting is picked up quickly.
 */
export function memo<T>(key: string, ttlMs: number, fn: () => Promise<T>, force = false): Promise<T> {
  const hit = store.get(key);
  const now = Date.now();
  if (!force && hit && now - hit.at < (hit.ok ? ttlMs : 60_000)) return hit.value as Promise<T>;
  const entry: Entry = { at: now, ok: true, value: Promise.resolve() };
  entry.value = fn().catch((e) => {
    entry.ok = false;
    throw e;
  });
  store.set(key, entry);
  if (store.size > 500) {
    for (const [k, v] of store) if (now - v.at > ttlMs) store.delete(k);
  }
  return entry.value as Promise<T>;
}

export function clearCache() {
  store.clear();
}

export function clearKey(key: string) {
  store.delete(key);
}
