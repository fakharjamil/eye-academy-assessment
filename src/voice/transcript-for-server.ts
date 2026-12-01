import { MAX_TRANSCRIPT_CHARS, MAX_TURN_CHARS, MAX_TURNS, type TranscriptTurn } from '#/server/transcript'
import type { Turn } from './use-viva-session'

/**
 * The transcript as the server functions accept it: finished turns only, each and all within the
 * size limits. When it is too long, the oldest turns are dropped (the latest answer matters most).
 */
export function transcriptForServer(turns: Turn[]): TranscriptTurn[] {
  const kept: TranscriptTurn[] = []
  let total = 0
  for (const t of [...turns].reverse()) {
    if (!t.final || !t.text) continue
    const text = t.text.slice(0, MAX_TURN_CHARS)
    if (total + text.length > MAX_TRANSCRIPT_CHARS || kept.length >= MAX_TURNS) break
    kept.unshift({ role: t.role, text })
    total += text.length
  }
  return kept
}
