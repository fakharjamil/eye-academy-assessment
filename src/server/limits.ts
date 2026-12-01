import { env } from 'cloudflare:workers'
import { countRequest } from './rate-limit'

/** Per-user hourly limits on the calls that cost money or reveal case content. */
const LIMITS = {
  voice: 10, // Realtime sessions
  followUp: 10,
  revision: 10,
  reveal: 300, // finding and history lookups
} as const

export async function enforceLimit(kind: keyof typeof LIMITS, uid: string) {
  const store = env.RATE_LIMITS
  if (!store) throw new Error('Rate limiting is not configured') // fail closed: never unlimited
  if (!(await countRequest(store, `${kind}:${uid}`, LIMITS[kind], 3600))) {
    console.warn(`rate limit hit: ${kind} ${uid}`)
    throw new Error('Too many requests. Please wait a while and try again.')
  }
}
