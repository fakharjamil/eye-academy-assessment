import { EMBEDDING_MODEL, TEXT_MODEL } from '#/note/models'

const TIMEOUT_MS = 15_000

function apiKey() {
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new Error('OPENAI_API_KEY is not set on the server')
  return key
}

/**
 * POST to OpenAI with a timeout. Details of a failure are logged on the server only; the error that
 * can reach the browser says nothing about the request.
 */
export async function openaiPost(path: string, body: unknown): Promise<unknown> {
  const res = await fetch(`https://api.openai.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) {
    console.error(`OpenAI ${path} failed`, res.status, await res.text())
    throw new Error('The AI service is unavailable. Please try again.')
  }
  return res.json()
}

/** One JSON-only chat call at temperature 0, so the same input gives the same result. */
export async function askJson<T>(system: string, user: string, schemaName: string, schema: object): Promise<T> {
  const json = (await openaiPost('chat/completions', {
    model: TEXT_MODEL,
    temperature: 0,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } },
  })) as { choices: { message: { content: string } }[] }
  return JSON.parse(json.choices[0].message.content) as T
}

export async function embed(text: string): Promise<number[]> {
  const json = (await openaiPost('embeddings', { model: EMBEDDING_MODEL, input: text })) as {
    data: { embedding: number[] }[]
  }
  return json.data[0].embedding
}
