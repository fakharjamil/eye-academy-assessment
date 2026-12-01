import { describe, expect, it } from 'vitest'
import { loadCase } from '#/case/case'
import { followUpCandidates, questionPrompt } from './follow-up-core'

const notes = loadCase().examiner_notes

describe('follow-up prompts', () => {
  it('offers every key point and follow-up idea as a numbered candidate', () => {
    expect(followUpCandidates(notes)).toEqual([...notes.key_points, ...notes.follow_up_ideas])
  })

  it('writes the question from one candidate only, never from the transcript or other notes', () => {
    const [target, ...others] = followUpCandidates(notes)
    const prompt = questionPrompt(target)
    expect(prompt).toContain(target)
    for (const other of others) expect(prompt).not.toContain(other)
    expect(prompt).not.toContain('<transcript>')
    expect(prompt).not.toContain(notes.diagnosis)
  })
})
