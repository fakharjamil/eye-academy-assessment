import { describe, expect, it } from 'vitest'
import { getHistory, HISTORY_SECTIONS } from './history'

describe('getHistory', () => {
  it('reads one history section as a sentence', () => {
    expect(getHistory('allergies')).toEqual({
      found: true,
      section: 'allergies',
      spoken: 'Allergies: Sulfonamide antibiotics (rash).',
    })
  })

  it('joins medications into one sentence', () => {
    expect(getHistory('medications').spoken).toBe(
      'Medications: Amlodipine 5 mg once daily; Chlorphenamine 4 mg (over the counter), started 2 days ago for hay fever.',
    )
  })

  it('covers every section without errors', () => {
    for (const section of HISTORY_SECTIONS) expect(getHistory(section).found).toBe(true)
  })

  it('says when a section is not recorded', () => {
    expect(getHistory('smoking')).toEqual({ found: false, section: 'smoking', spoken: 'That is not recorded in this case.' })
  })
})
