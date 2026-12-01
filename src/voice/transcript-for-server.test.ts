import { describe, expect, it } from 'vitest'
import { MAX_TRANSCRIPT_CHARS, MAX_TURN_CHARS, transcriptSchema } from '#/server/transcript'
import { transcriptForServer } from './transcript-for-server'

const turn = (text: string, final = true) => ({ id: text.slice(0, 8), role: 'trainee' as const, text, final, at: 0 })

describe('transcriptForServer', () => {
  it('keeps only finished, non-empty turns as role and text', () => {
    expect(transcriptForServer([turn('hello'), turn('', true), turn('typing…', false)])).toEqual([{ role: 'trainee', text: 'hello' }])
  })

  it('always fits the server limits, keeping the latest turns', () => {
    const long = Array.from({ length: 30 }, (_, i) => turn(`${i}`.padEnd(MAX_TURN_CHARS + 500, 'x')))
    const result = transcriptForServer(long)
    expect(transcriptSchema.safeParse(result).success).toBe(true)
    expect(result.reduce((n, t) => n + t.text.length, 0)).toBeLessThanOrEqual(MAX_TRANSCRIPT_CHARS)
    expect(result.at(-1)?.text.startsWith('29')).toBe(true)
  })
})
