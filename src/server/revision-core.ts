import { loadCase } from '#/case/case'
import { loadNoteIndex } from '#/note/note-index'
import { hybridSearch } from '#/note/search'
import { verifyExcerpt } from '#/note/verify-excerpt'
import { askJson, embed } from './openai'
import { formatTranscript, UNTRUSTED_NOTE, type TranscriptTurn } from './transcript'

export type { TranscriptTurn }

/** What the trainee (and the browser) receives: no examiner notes, no search internals. */
export type RevisionPoint =
  | { supported: true; point: string; page: number; excerpt: string; retrievedPages: number[] }
  | { supported: false; message: string; retrievedPages: number[] }

/** Server-side detail for the citation check script; never returned to the browser. */
export type RevisionDetail = { result: RevisionPoint; gap: string; query: string }

const NO_SUPPORT = 'No support found in the note'

/** The revision point pipeline without the sign-in check, so scripts can run it too. */
export async function buildRevisionPoint(turns: TranscriptTurn[]): Promise<RevisionDetail> {
  const notes = loadCase().examiner_notes
  const transcript = formatTranscript(turns)

  // 1. Find the biggest gap in the trainee's answer and turn it into a search query.
  const gap = await askJson<{ gap: string; query: string }>(
    'You review an ophthalmology viva. Compare what the TRAINEE said with the examiner key points. Use ONLY the key points as the standard; never use outside medical knowledge, and never call something wrong unless it contradicts a key point. Pick the single most important key point the trainee missed or contradicted. Only if they covered every key point, pick the weakest part of their answer to the follow-up question. Write a short search query (keywords, drug and test names) to find it in a revision note. ' + UNTRUSTED_NOTE,
    `Key points:\n${notes.key_points.map((p) => `- ${p}`).join('\n')}\n\n${transcript}`,
    'gap',
    {
      type: 'object',
      additionalProperties: false,
      properties: { gap: { type: 'string' }, query: { type: 'string' } },
      required: ['gap', 'query'],
    },
  )

  // 2. Hybrid search over page-bound chunks; keep the top 4.
  const index = loadNoteIndex()
  const passages = hybridSearch(index, gap.query, await embed(gap.query), 4)
  const retrievedPages = [...new Set(passages.map((p) => p.page))]

  // 3. Write one revision point, quoting one passage word for word.
  const answer = await askJson<{ supported: boolean; point: string; page: number; excerpt: string }>(
    'You write one revision point for a trainee, using ONLY the passages given. Quote 1 or 2 sentences word for word from ONE passage as the excerpt (no changes, no ellipses, under 300 characters) and give that passage\'s page number. If no passage supports a revision point for the gap, set supported to false and leave the other fields empty or 0.',
    `Gap: ${gap.gap}\n\nPassages:\n${passages.map((p) => `[page ${p.page}] ${p.text}`).join('\n\n')}`,
    'revision_point',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        supported: { type: 'boolean' },
        point: { type: 'string' },
        page: { type: 'integer' },
        excerpt: { type: 'string' },
      },
      required: ['supported', 'point', 'page', 'excerpt'],
    },
  )

  // 4. Trust nothing: the excerpt must really be on the cited page, and that page must have been retrieved.
  const pageText = index.pages.find((p) => p.page === answer.page)?.text ?? ''
  const checked =
    answer.supported && retrievedPages.includes(answer.page) && verifyExcerpt(answer.excerpt, pageText)
  const result: RevisionPoint = checked
    ? { supported: true, point: answer.point, page: answer.page, excerpt: answer.excerpt, retrievedPages }
    : { supported: false, message: NO_SUPPORT, retrievedPages }
  return { result, gap: gap.gap, query: gap.query }
}
