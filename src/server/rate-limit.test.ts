import { describe, expect, it } from 'vitest'
import { countRequest, isVivaActive, VIVA_WINDOW_MS, type CounterStore } from './rate-limit'

function memoryStore(): CounterStore {
  const data = new Map<string, string>()
  return { get: async (k) => data.get(k) ?? null, put: async (k, v) => void data.set(k, v) }
}

describe('countRequest', () => {
  it('allows requests up to the limit within one window, then refuses', async () => {
    const store = memoryStore()
    const now = 1_000_000
    for (let i = 1; i <= 3; i++) expect(await countRequest(store, 'voice:u1', 3, 3600, now)).toBe(true)
    expect(await countRequest(store, 'voice:u1', 3, 3600, now)).toBe(false)
  })

  it('counts each user separately', async () => {
    const store = memoryStore()
    await countRequest(store, 'voice:u1', 1, 3600, 0)
    expect(await countRequest(store, 'voice:u2', 1, 3600, 0)).toBe(true)
  })

  it('starts again in the next window', async () => {
    const store = memoryStore()
    await countRequest(store, 'voice:u1', 1, 3600, 0)
    expect(await countRequest(store, 'voice:u1', 1, 3600, 3600 * 1000)).toBe(true)
  })
})

describe('isVivaActive', () => {
  it('is active only within the window after a viva started', () => {
    const start = 1_000_000
    expect(isVivaActive(String(start), start + 60_000)).toBe(true)
    expect(isVivaActive(String(start), start + VIVA_WINDOW_MS + 1)).toBe(false)
  })

  it('is not active when no viva was started', () => {
    expect(isVivaActive(null, Date.now())).toBe(false)
    expect(isVivaActive('not-a-number', Date.now())).toBe(false)
  })
})
