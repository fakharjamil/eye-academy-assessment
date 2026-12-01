/**
 * pnpm check:bundle  (run after `pnpm build`)
 * Fails if any hidden case content reaches the browser build: finding values, unavailable reasons,
 * patient history or examiner notes. Only the case id, title and opening prompt are public.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const CLIENT_DIR = 'dist/client'
const caseFile = JSON.parse(readFileSync('data/case-ea-viva-001.json', 'utf8'))

const secrets: string[] = []
for (const f of caseFile.findings) {
  if (typeof f.value === 'number') secrets.push(`${f.value} ${f.unit ?? ''}`.trim())
  else if (typeof f.value === 'string') secrets.push(f.value)
  if (f.unavailable_reason) secrets.push(f.unavailable_reason)
}
const p = caseFile.patient
secrets.push(p.presenting_complaint, p.past_ocular_history, p.past_medical_history, p.allergies, p.family_history, ...p.medications)
const notes = caseFile.examiner_notes
secrets.push(notes.diagnosis, ...notes.key_points, ...notes.follow_up_ideas)
for (const f of caseFile.findings) if (f.method) secrets.push(f.method)

// Field names that only appear if the case file itself is bundled.
const fileMarkers = ['examiner_notes', 'unavailable_reason', 'follow_up_ideas']

// Very short values like "Clear" or "6/9" are too common to search for reliably; use the first 30
// characters of everything 7+ characters long ("58 mmHg" included).
const needles = [
  ...new Set([...secrets.filter((s) => s && s.length >= 7).map((s) => s.slice(0, 30)), ...fileMarkers]),
]

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

if (!existsSync(CLIENT_DIR)) {
  console.error(`No ${CLIENT_DIR}: run pnpm build first.`)
  process.exit(1)
}
const leaks: string[] = []
for (const file of files(CLIENT_DIR)) {
  const text = readFileSync(file, 'utf8')
  for (const needle of needles) if (text.includes(needle)) leaks.push(`${file}: "${needle}"`)
}

if (leaks.length) {
  console.error(`LEAK: ${leaks.length} hidden case strings found in the browser build:`)
  for (const leak of leaks.slice(0, 20)) console.error(`  ${leak}`)
  process.exit(1)
}
console.log(`OK: none of ${needles.length} hidden case strings appear in ${CLIENT_DIR}.`)
