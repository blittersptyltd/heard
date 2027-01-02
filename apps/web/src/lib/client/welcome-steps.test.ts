import { describe, it, expect, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import { launchProgress, rememberStep, resumeStep, welcomeProgress } from './welcome-steps'

describe('welcome progress', () => {
  it('moves installed apps to notifications and keeps browser instructions available', () => {
    expect(resumeStep('install', true)).toBe('notifications')
    expect(resumeStep('install', false)).toBe('install')
    expect(resumeStep('invite', true)).toBe('invite')
    for (const value of ['done', undefined, 'invalid'])
      expect(resumeStep(value, false)).toBe('profile')
  })
  it('uses the saved step during cold launch and stays local once synced', async () => {
    const authedRequest = vi.fn(async () => ({ step: 'install' }))
    const getSyncState = vi.fn(() => 'PREPARED')
    const heard = {
      userId: '@test:local',
      matrix: {
        http: { authedRequest },
        getSyncState,
        getAccountData: () => ({ getContent: () => ({ step: 'done' }) }),
      },
    } as unknown as HeardClient
    expect(await launchProgress(heard)).toBe('install')
    getSyncState.mockReturnValue('SYNCING')
    expect(await launchProgress(heard)).toBe('done')
    expect(authedRequest).toHaveBeenCalledTimes(1)
  })
  it('saves just the step and never shares local progress across accounts', async () => {
    const setAccountData = vi.fn(async () => {
      throw new Error('offline')
    })
    const client = () =>
      ({ matrix: { setAccountData, getAccountData: () => undefined } }) as unknown as HeardClient
    const heard = client()
    const first = rememberStep(heard, 'install')
    const last = rememberStep(heard, 'done')
    await Promise.all([first, last])
    expect(setAccountData.mock.calls).toEqual([
      ['au.heard.welcome.v1', { step: 'install' }],
      ['au.heard.welcome.v1', { step: 'done' }],
    ])
    expect(welcomeProgress(heard)).toBe('done')
    expect(welcomeProgress(client())).toBeUndefined()
  })
})
