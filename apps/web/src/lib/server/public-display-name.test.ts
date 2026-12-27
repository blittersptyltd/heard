import { expect, it, vi } from 'vitest'
import { publicDisplayName } from './public-profile'
it('resolves legacy room titles and never exposes a Matrix ID as the name', async () => {
  const id = '@brad:heard.test'
  const lookup = vi.fn(async () => ({ displayName: 'Brad Down', avatarUrl: null }))
  expect(await publicDisplayName(id, 'Custom Name', lookup)).toBe('Custom Name')
  expect(lookup).not.toHaveBeenCalled()
  for (const title of [id, 'brad', undefined])
    expect(await publicDisplayName(id, title, lookup)).toBe('Brad Down')
  lookup.mockResolvedValue({ displayName: id, avatarUrl: null })
  expect(await publicDisplayName(id, id, lookup)).toBe('brad')
})
