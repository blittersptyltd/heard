import { describe, expect, it } from 'vitest'
import { TOKENS } from '../src/index.js'

describe('tokens', () => {
  it('has a spacing scale', () => {
    expect(TOKENS.space.md).toBe(16)
  })
})
