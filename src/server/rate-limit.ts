/** The part of a key-value store the limiter needs (Cloudflare KV in production). */
export type CounterStore = {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
}

/**
 * Fixed-window counter: returns true and counts the request if `key` is under `limit` in the
 * current window, otherwise false. KV is eventually consistent, so the limit is approximate,
 * which is enough to stop a script from burning the OpenAI budget.
 */
export async function countRequest(
  store: CounterStore,
  key: string,
  limit: number,
  windowSeconds: number,
  now = Date.now(),
): Promise<boolean> {
  const window = Math.floor(now / 1000 / windowSeconds)
  const bucket = `${key}:${window}`
  const used = Number((await store.get(bucket)) ?? 0)
  if (used >= limit) return false
  await store.put(bucket, String(used + 1), { expirationTtl: windowSeconds * 2 })
  return true
}

/** How long after starting a voice session the case lookups, follow-up and revision point stay open. */
export const VIVA_WINDOW_MS = 45 * 60 * 1000

/** `startedAt` is the stored start time (ms) of the user's latest viva, or null if none. */
export function isVivaActive(startedAt: string | null, now = Date.now()): boolean {
  const start = Number(startedAt)
  return startedAt !== null && Number.isFinite(start) && now - start >= 0 && now - start <= VIVA_WINDOW_MS
}
