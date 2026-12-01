import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { loadCase } from '#/case/case'
import { getFinding } from '#/case/findings'
import { getHistory } from '#/case/history'
import { verifyIdToken } from './firebase-token'
import { chooseFollowUpQuestion } from './follow-up-core'
import { enforceLimit, requireActiveViva } from './limits'
import { transcriptSchema } from './transcript'

// The case file never reaches the browser. These functions hand out one piece at a time, to a
// signed-in trainee during a viva the server has seen start, only when the examiner looks it up.
// `pnpm check:bundle` enforces that none of it is in the browser build.
// Each reveal is logged (Worker logs) as an audit trail.

const signedIn = z.object({ idToken: z.string().min(1) })

/** Public part of the case: what the trainee sees before the viva starts. */
export const getCaseIntro = createServerFn({ method: 'POST' })
  .validator(signedIn)
  .handler(async ({ data }) => {
    await verifyIdToken(data.idToken)
    const c = loadCase()
    return { caseId: c.case_id, title: c.title }
  })

export const revealFinding = createServerFn({ method: 'POST' })
  .validator(signedIn.extend({ findingId: z.string().max(64) }))
  .handler(async ({ data }) => {
    const user = await verifyIdToken(data.idToken)
    await requireActiveViva(user.uid)
    console.log(`reveal finding ${data.findingId} uid=${user.uid}`)
    return getFinding(data.findingId)
  })

export const revealHistory = createServerFn({ method: 'POST' })
  .validator(signedIn.extend({ section: z.string().max(64) }))
  .handler(async ({ data }) => {
    const user = await verifyIdToken(data.idToken)
    await requireActiveViva(user.uid)
    console.log(`reveal history ${data.section} uid=${user.uid}`)
    return getHistory(data.section)
  })

/**
 * The examiner's notes stay here: the server picks the one follow-up question from what the trainee
 * said (in two steps, see follow-up-core), and only that question goes back to the browser.
 */
export const chooseFollowUp = createServerFn({ method: 'POST' })
  .validator(signedIn.extend({ turns: transcriptSchema }))
  .handler(async ({ data }): Promise<{ question: string }> => {
    const user = await verifyIdToken(data.idToken)
    await requireActiveViva(user.uid)
    await enforceLimit('followUp', user.uid)
    const notes = loadCase().examiner_notes
    try {
      return { question: await chooseFollowUpQuestion(notes, data.turns) }
    } catch (err) {
      console.error('chooseFollowUp failed, using the first idea', err)
      return { question: notes.follow_up_ideas[0] }
    }
  })
