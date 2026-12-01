import { env } from 'cloudflare:workers'
import { countRequest, isVivaActive, VIVA_WINDOW_MS } from './rate-limit'

/** Per-user hourly limits on the calls that cost money. Case lookups are free, so they are gated, not counted. */
const LIMITS = {
  voice: 10, // Realtime sessions
  followUp: 10,
  revision: 10,
} as const

function store() {
  if (!env.RATE_LIMITS) throw new Error('Rate limiting is not configured') // fail closed: never unlimited
  return env.RATE_LIMITS
}

export async function enforceLimit(kind: keyof typeof LIMITS, uid: string) {
  if (!(await countRequest(store(), `${kind}:${uid}`, LIMITS[kind], 3600))) {
    console.warn(`rate limit hit: ${kind} ${uid}`)
    throw new Error('Too many requests. Please wait a while and try again.')
  }
}

/** Called when a voice session starts: opens the window in which case content can be revealed. */
export async function markVivaStarted(uid: string) {
  await store().put(`viva:${uid}`, String(Date.now()), { expirationTtl: VIVA_WINDOW_MS / 1000 + 60 })
}

/** Case lookups, the follow-up and the revision point only work during a viva the server has seen start. */
export async function requireActiveViva(uid: string) {
  if (!isVivaActive(await store().get(`viva:${uid}`))) {
    throw new Error('Start a viva first.')
  }
}
