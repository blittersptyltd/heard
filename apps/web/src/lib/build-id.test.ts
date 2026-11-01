import { describe, expect, it } from 'vitest'
import { isStale, reloadAllowed, runningBuild } from './build-id'

describe('build id', () => {
  it('prefers the deployment id, then the commit', () => {
    expect(runningBuild({ VERCEL_DEPLOYMENT_ID: 'dpl_1', VERCEL_GIT_COMMIT_SHA: 'abc' })).toBe(
      'dpl_1',
    )
    expect(runningBuild({ VERCEL_GIT_COMMIT_SHA: 'abc' })).toBe('abc')
    expect(runningBuild({})).toBe('')
  })
  it('is stale only when both builds are known and differ', () => {
    expect(isStale('dpl_1', 'dpl_2')).toBe(true)
    expect(isStale('dpl_1', 'dpl_1')).toBe(false)
    expect(isStale('', 'dpl_2')).toBe(false)
    expect(isStale('dpl_1', '')).toBe(false)
    expect(isStale('dpl_1', undefined)).toBe(false)
  })
  it('reloads at most once a minute', () => {
    expect(reloadAllowed(0, 1_000_000)).toBe(true)
    expect(reloadAllowed(1_000_000, 1_030_000)).toBe(false)
    expect(reloadAllowed(1_000_000, 1_060_000)).toBe(true)
    // A clock that went backwards never blocks forever.
    expect(reloadAllowed(2_000_000, 1_000_000)).toBe(true)
  })
})
