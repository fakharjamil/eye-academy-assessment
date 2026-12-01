import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { loadCase } from '#/case/case'
import { getFinding } from '#/case/findings'
import { getHistory } from '#/case/history'
import { verifyIdToken } from './firebase-token'
import { askJson } from './revision-core'

// The case file never reaches the browser. These functions hand out one piece at a time, to a
// signed-in trainee, only when the examiner looks it up. `pnpm check:bundle` enforces this.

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
    await verifyIdToken(data.idToken)
    return getFinding(data.findingId)
  })

export const revealHistory = createServerFn({ method: 'POST' })
  .validator(signedIn.extend({ section: z.string().max(64) }))
  .handler(async ({ data }) => {
    await verifyIdToken(data.idToken)
    return getHistory(data.section)
  })

const turnSchema = z.object({ role: z.enum(['examiner', 'trainee']), text: z.string() })

/**
 * The examiner's notes stay here: the server picks the one follow-up question from what the
 * trainee said, and only that question goes back to the browser.
 */
export const chooseFollowUp = createServerFn({ method: 'POST' })
  .validator(signedIn.extend({ turns: z.array(turnSchema).max(200) }))
  .handler(async ({ data }): Promise<{ question: string }> => {
    await verifyIdToken(data.idToken)
    const { examiner_notes: notes, patient } = loadCase()
    const transcript = data.turns.map((t) => `${t.role === 'trainee' ? 'Trainee' : 'Examiner'}: ${t.text}`).join('\n')
    try {
      return await askJson<{ question: string }>(
        'You are a consultant ophthalmologist examining a trainee. Using the key points as the standard, choose ONE follow-up question aimed at the most important gap or weak point in what the trainee just said. The ideas are hints only. Ask it as one spoken sentence under 30 words. Do not reveal the answer or say whether they were right.',
        `Key points:\n${notes.key_points.map((p) => `- ${p}`).join('\n')}\nFollow-up ideas: ${notes.follow_up_ideas.join(' | ')}\nPatient: ${JSON.stringify(patient)}\n\nTranscript:\n${transcript}`,
        'follow_up',
        { type: 'object', additionalProperties: false, properties: { question: { type: 'string' } }, required: ['question'] },
      )
    } catch (err) {
      console.error('chooseFollowUp failed, using the first idea', err)
      return { question: notes.follow_up_ideas[0] }
    }
  })
