import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { loadCase } from '#/case/case'
import { buildSessionConfig } from '#/voice/session-config'
import { verifyIdToken } from './firebase-token'
import { enforceLimit, markVivaStarted } from './limits'
import { openaiPost } from './openai'

/** The browser must open its connection within this time; the session itself can run longer. */
const KEY_TTL_SECONDS = 60

/**
 * Returns a short-lived OpenAI key for one voice session. The real API key never leaves the server,
 * only signed-in users get a key, and each user can start a limited number of sessions per hour.
 */
export const mintVoiceToken = createServerFn({ method: 'POST' })
  .validator(z.object({ idToken: z.string().min(1) }))
  .handler(async ({ data }) => {
    const user = await verifyIdToken(data.idToken)
    await enforceLimit('voice', user.uid)
    await markVivaStarted(user.uid)
    const session = buildSessionConfig(loadCase())
    const body = (await openaiPost('realtime/client_secrets', {
      expires_after: { anchor: 'created_at', seconds: KEY_TTL_SECONDS },
      session,
    })) as { value: string; expires_at: number }
    return { key: body.value, expiresAt: body.expires_at, model: session.model }
  })
