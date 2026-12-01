import { describe, expect, it } from 'vitest'
import { loadCase } from '#/case/case'
import { buildSessionConfig } from './session-config'

describe('buildSessionConfig', () => {
  const caseFile = loadCase()
  const config = buildSessionConfig(caseFile)

  it('keeps every finding value out of the examiner instructions', () => {
    for (const f of caseFile.findings) {
      if (f.value === null) continue
      expect(config.instructions, f.id).not.toContain(String(f.value))
    }
  })

  it('keeps the patient history and the examiner notes out of the instructions', () => {
    // The session config reaches the browser (OpenAI echoes it), so it may hold no hidden case content.
    const { patient, examiner_notes: notes } = caseFile
    const hidden = [
      patient.presenting_complaint,
      patient.past_ocular_history,
      patient.past_medical_history,
      patient.allergies,
      patient.family_history,
      ...(patient.medications as string[]),
      notes.diagnosis,
      ...notes.key_points,
      ...notes.follow_up_ideas,
    ] as string[]
    const sessionText = JSON.stringify(config)
    for (const text of hidden) expect(sessionText, text).not.toContain(text.slice(0, 30))
  })

  it('offers lookups for findings and history, a server-chosen follow-up, and end_viva', () => {
    const getFinding = config.tools.find((t) => t.name === 'get_finding')!
    expect(getFinding.parameters.properties.finding_id?.enum).toEqual([...caseFile.findings.map((f) => f.id), 'not_in_case'])
    expect(config.tools.map((t) => t.name)).toEqual(['get_finding', 'get_history', 'ask_follow_up', 'end_viva'])
    const askFollowUp = config.tools.find((t) => t.name === 'ask_follow_up')!
    expect(askFollowUp.parameters.required).toEqual([])
  })

  it('waits for the trainee to finish a thought, and transcribes them', () => {
    expect(config.audio.input.turn_detection).toMatchObject({ type: 'semantic_vad', eagerness: 'medium' })
    expect(config.audio.input.transcription.model).toBeTruthy()
  })

  it('tells the examiner to look up each eye when the trainee asks about both', () => {
    expect(config.instructions).toMatch(/both eyes.*call get_finding for the right eye and for the left eye/i)
  })

  it('keeps finding sentences exact but allows a short natural lead-in', () => {
    expect(config.instructions).toMatch(/short natural lead-in/i)
    expect(config.instructions).toMatch(/finding sentence exactly as written/i)
  })

  it('lets the examiner phrase history naturally, complete and without additions', () => {
    expect(config.instructions).toMatch(/history.*in your own natural words.*only what the lookup returned/is)
    expect(config.instructions).toMatch(/include every item and add nothing/i)
  })

  it('bridges neutrally into the follow-up and asks it word for word, with no praise or hints', () => {
    expect(config.instructions).toMatch(/brief neutral bridge/i)
    expect(config.instructions).toMatch(/ask the returned question word for word/i)
    expect(config.instructions).toMatch(/no praise/i)
  })
})
