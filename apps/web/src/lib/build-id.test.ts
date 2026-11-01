import { describe, expect, it } from 'vitest'
import { isStale, runningBuild } from './build-id'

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
})
