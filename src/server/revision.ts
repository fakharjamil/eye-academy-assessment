import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { verifyIdToken } from './firebase-token'
import { enforceLimit, requireActiveViva } from './limits'
import { buildRevisionPoint } from './revision-core'
import { transcriptSchema } from './transcript'

export type { RevisionPoint } from './revision-core'

/** Builds one revision point from what the trainee said, cited to a page of the reference note. */
export const makeRevisionPoint = createServerFn({ method: 'POST' })
  .validator(z.object({ idToken: z.string().min(1), turns: transcriptSchema }))
  .handler(async ({ data }) => {
    const user = await verifyIdToken(data.idToken)
    await requireActiveViva(user.uid)
    await enforceLimit('revision', user.uid)
    // Only the public result: the gap and search query would reveal the examiner's key points.
    return (await buildRevisionPoint(data.turns)).result
  })
