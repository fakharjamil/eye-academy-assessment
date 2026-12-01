import { loadCase, type CaseFile } from './case'
import { HISTORY_SECTIONS } from './history-sections'

export { HISTORY_SECTIONS }

const LABEL: Record<(typeof HISTORY_SECTIONS)[number], string> = {
  presenting_complaint: 'Presenting complaint',
  past_ocular_history: 'Past ocular history',
  past_medical_history: 'Past medical history',
  medications: 'Medications',
  allergies: 'Allergies',
  family_history: 'Family history',
}

export type HistoryResult = { found: boolean; section: string; spoken: string }

export function getHistory(section: string, caseFile: CaseFile = loadCase()): HistoryResult {
  const known = (HISTORY_SECTIONS as readonly string[]).includes(section)
  const raw = known ? caseFile.patient[section] : undefined
  const text = Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : ''
  if (!known || !text) return { found: false, section, spoken: 'That is not recorded in this case.' }
  const sentence = `${LABEL[section as keyof typeof LABEL]}: ${text.trim()}`
  return { found: true, section, spoken: /[.!?]$/.test(sentence) ? sentence : `${sentence}.` }
}
