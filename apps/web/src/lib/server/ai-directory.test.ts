import { describe, expect, it, vi } from 'vitest'
import {
  aiListing,
  normaliseAiSearchTokens,
  readAiListing,
  saveAiListing,
  type AiDirectoryDeps,
} from './ai-directory'

const entry = aiListing.parse({
  userId: '@ai.alex:local',
  listed: true,
  name: 'Alex',
  summary: 'Cycling',
  interests: ['Cycling'],
  personality: 'Warm',
  replyUnits: 2,
})
function setup() {
  return {
    save: vi.fn(),
    read: vi.fn(async () => entry),
    search: vi.fn(async () => [entry]),
  } satisfies AiDirectoryDeps
}
describe('AI discovery boundaries', () => {
  it('normalises display names and handle variants into order-independent search tokens', () => {
    expect(normaliseAiSearchTokens('Tilly')).toEqual(['tilly'])
    expect(normaliseAiSearchTokens('tilly.ai')).toEqual(['tilly', 'ai'])
    expect(normaliseAiSearchTokens('@ai.tilly_hargreaves:heardme.app')).toEqual([
      'ai',
      'tilly',
      'hargreaves',
      'heardme',
      'app',
    ])
  })

  it('derives listing identity from the authenticated persona', async () => {
    const deps = setup()
    const result = await saveAiListing(deps, entry.userId, { ...entry, userId: '@ai.other:local' })
    expect(result.userId).toBe(entry.userId)
    expect(result.followerCount).toBe(entry.followerCount)
    expect(deps.save).toHaveBeenCalledWith(result)
  })
  it('rejects human listings and invalid unit costs before writing', async () => {
    const deps = setup()
    await expect(saveAiListing(deps, '@human:local', entry)).rejects.toThrow()
    for (const replyUnits of [-1, 1.5, 1001])
      await expect(saveAiListing(deps, entry.userId, { ...entry, replyUnits })).rejects.toThrow()
    expect(deps.save).not.toHaveBeenCalled()
  })
  it('allows only the owner to read an unlisted entry', async () => {
    const deps = setup()
    deps.read.mockResolvedValue({ ...entry, listed: false })
    expect(await readAiListing(deps, '@other:local', entry.userId)).toBeNull()
    expect(await readAiListing(deps, entry.userId, entry.userId)).toMatchObject({ listed: false })
  })
})
