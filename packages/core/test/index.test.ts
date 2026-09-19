import { describe, expect, it } from 'vitest'
import { HEARD_GROUP_KINDS, HEARD_GROUP_EVENT_TYPE } from '../src/index.js'

describe('core constants', () => {
  it('defines the three group kinds', () => {
    expect(HEARD_GROUP_KINDS).toEqual(['profile', 'shared', 'dm'])
  })
  it('namespaces custom events under au.heard', () => {
    expect(HEARD_GROUP_EVENT_TYPE.startsWith('au.heard.')).toBe(true)
  })
})
