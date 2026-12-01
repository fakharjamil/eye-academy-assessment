import type { CaseFile } from '#/case/case'
import { askJson } from './openai'
import { formatTranscript, UNTRUSTED_NOTE, type TranscriptTurn } from './transcript'

type Notes = CaseFile['examiner_notes']

/** What a follow-up may target: a key point the trainee missed, or one of the examiner's ideas. */
export function followUpCandidates(notes: Notes): string[] {
  return [...notes.key_points, ...notes.follow_up_ideas]
}

/** The question is written from ONE candidate, with no transcript, so trainee text can't steer it. */
export function questionPrompt(candidate: string): string {
  return `Write one spoken viva follow-up question, under 30 words, that tests this point without stating the answer or saying whether the trainee was right:\n${candidate}`
}

/**
 * Two steps, so the examiner notes can't leak through a trick in the transcript:
 * 1. with the notes and the (untrusted) transcript, the model may only return a number;
 * 2. the question is written from that one candidate alone.
 */
export async function chooseFollowUpQuestion(notes: Notes, turns: TranscriptTurn[]): Promise<string> {
  const candidates = followUpCandidates(notes)
  const { index } = await askJson<{ index: number }>(
    `You examine a trainee in an ophthalmology viva. Choose the ONE candidate that best targets the most important gap or weak point in what the trainee said. Return only its number. ${UNTRUSTED_NOTE}`,
    `Candidates:\n${candidates.map((c, i) => `${i}. ${c}`).join('\n')}\n\n${formatTranscript(turns)}`,
    'follow_up_target',
    {
      type: 'object',
      additionalProperties: false,
      properties: { index: { type: 'integer' } },
      required: ['index'],
    },
  )
  const target = candidates[Number.isInteger(index) && index >= 0 && index < candidates.length ? index : candidates.length - 1]
  const { question } = await askJson<{ question: string }>(
    'You are a consultant ophthalmologist. Reply with the question only.',
    questionPrompt(target),
    'follow_up_question',
    { type: 'object', additionalProperties: false, properties: { question: { type: 'string' } }, required: ['question'] },
  )
  return question.trim()
}
