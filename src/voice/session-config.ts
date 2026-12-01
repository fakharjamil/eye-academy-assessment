import type { CaseFile } from '#/case/case'
import { HISTORY_SECTIONS } from '#/case/history-sections'

export const REALTIME_MODEL = 'gpt-realtime-2.1'
export const MAX_FOLLOW_UPS = 1

const EYE_NAME = { right: 'right eye', left: 'left eye', both: 'both eyes' } as const

/**
 * The examiner's session. It holds NO hidden case content: OpenAI echoes the session config to the
 * browser, so finding values, patient history and examiner notes stay on our server. The model gets
 * each piece through a tool (answered by a server function) only when the trainee asks for it, and
 * the server chooses the follow-up question.
 */
export function buildSessionConfig(caseFile: CaseFile) {
  const findingList = caseFile.findings
    .map((f) => `- ${f.id}: ${f.label}${f.eye ? ` (${EYE_NAME[f.eye]})` : ''}`)
    .join('\n')

  const instructions = `You are a consultant ophthalmologist running a short spoken viva with a trainee. Speak UK English, warmly, calmly and briefly (one or two sentences per turn), like a real examiner in conversation.

CASE: ${caseFile.title}

HOW THE VIVA RUNS
1. Start by reading this opening prompt word for word, then stop and wait: "${caseFile.opening_prompt}"
2. When the trainee asks for any examination finding or test result, ALWAYS call get_finding. When they ask about the history (symptoms, eye or medical history, medicines, allergies, family history), ALWAYS call get_history. You know nothing about the case beyond the opening prompt: never state or guess a detail.
   - If they ask about both eyes, call get_finding for the right eye and for the left eye, then read both results in one reply (right first).
   - If they do not say which eye and the finding exists for each eye, call get_finding once for each eye.
   - If nothing in the list matches, call get_finding with "not_in_case".
3. After get_finding returns, you may start with a short natural lead-in ("Sure.", "Of course."), then say the finding sentence exactly as written: never add, round or rephrase its value, eye or unit. If it is not available, say so with the reason given.
   After get_history returns, answer the history question in your own natural words, using only what the lookup returned. If it is not recorded, say so.
4. Do not teach, hint or confirm whether the trainee is right during the viva.
5. When the trainee has given a diagnosis and management, call ask_follow_up. If the result says allowed is true, lead into it with a brief natural bridge that refers to their plan (for example "Thank you. One more thing about your plan."), then ask the returned question. You may adjust its wording to sound natural, but keep its meaning and do not add hints or answers. Then wait. Ask exactly ${MAX_FOLLOW_UPS} follow-up question in total.
6. After they answer the follow-up, thank them in one sentence and call end_viva. If ask_follow_up says allowed is false, thank them and call end_viva.`

  const tools = [
    {
      type: 'function' as const,
      name: 'get_finding',
      description: `Look up one examination finding or test result for this case. Available ids:\n${findingList}\nUse "not_in_case" for anything not listed.`,
      parameters: {
        type: 'object' as const,
        properties: {
          finding_id: {
            type: 'string' as const,
            enum: [...caseFile.findings.map((f) => f.id), 'not_in_case'],
          },
        },
        required: ['finding_id'],
      },
    },
    {
      type: 'function' as const,
      name: 'get_history',
      description: 'Look up one part of the patient history when the trainee asks about it.',
      parameters: {
        type: 'object' as const,
        properties: { section: { type: 'string' as const, enum: [...HISTORY_SECTIONS] } },
        required: ['section'],
      },
    },
    {
      type: 'function' as const,
      name: 'ask_follow_up',
      description:
        'Call once the trainee has given a diagnosis and management. Returns the one follow-up question to ask, if allowed.',
      parameters: { type: 'object' as const, properties: {}, required: [] as string[] },
    },
    {
      type: 'function' as const,
      name: 'end_viva',
      description: 'End the viva after the single follow-up question has been answered.',
      parameters: { type: 'object' as const, properties: {}, required: [] as string[] },
    },
  ]

  return {
    type: 'realtime' as const,
    model: REALTIME_MODEL,
    instructions,
    output_modalities: ['audio'],
    tools,
    tool_choice: 'auto' as const,
    audio: {
      input: {
        // Semantic VAD judges whether the trainee has finished a thought, so a pause to think
        // does not end their turn. Medium eagerness: waits for a finished thought, but not too long.
        turn_detection: {
          type: 'semantic_vad' as const,
          eagerness: 'medium' as const,
          create_response: true,
          interrupt_response: true,
        },
        transcription: { model: 'gpt-4o-mini-transcribe', language: 'en' },
      },
      output: { voice: 'marin' },
    },
  }
}
