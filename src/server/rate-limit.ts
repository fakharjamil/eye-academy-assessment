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
