import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetOwnProfile, loadOwnProfile, rememberOwnProfile } from '@/lib/client/profile'

const USER = '@brad:heard.example'

beforeEach(() => {
  forgetOwnProfile()
})

describe('loadOwnProfile', () => {
  it('keeps the remembered avatar when a refresh fails', async () => {
    rememberOwnProfile({
      userId: USER,
      displayName: 'Brad Down',
      avatarUrl: 'mxc://heard.example/a',
    })
    const getProfileInfo = vi.fn(async () => {
      throw new Error('offline')
    })
    const loaded = await loadOwnProfile({ userId: USER, matrix: { getProfileInfo } } as never, {
      fresh: true,
    })
    expect(loaded.avatarUrl).toBe('mxc://heard.example/a')
    expect(getProfileInfo).toHaveBeenCalledOnce()
  })

  it('does not reuse another person when the refresh fails', async () => {
    rememberOwnProfile({
      userId: '@someone:heard.example',
      displayName: 'Someone',
      avatarUrl: 'mxc://heard.example/other',
    })
    const getProfileInfo = vi.fn(async () => {
      throw new Error('offline')
    })
    const loaded = await loadOwnProfile({ userId: USER, matrix: { getProfileInfo } } as never, {
      fresh: true,
    })
    expect(loaded).toEqual({ userId: USER, displayName: null, avatarUrl: null })
  })

  it('stores the server avatar on a successful refresh', async () => {
    const getProfileInfo = vi.fn(async () => ({
      displayname: 'Brad Down',
      avatar_url: 'mxc://heard.example/server',
    }))
    const loaded = await loadOwnProfile({ userId: USER, matrix: { getProfileInfo } } as never, {
      fresh: true,
    })
    expect(loaded).toEqual({
      userId: USER,
      displayName: 'Brad Down',
      avatarUrl: 'mxc://heard.example/server',
    })
  })
})
