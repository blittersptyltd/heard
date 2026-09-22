import { describe, expect, it } from 'vitest'
import { hasLocalCrossSigningKeys } from '../src/recovery.js'

const keys = (masterKey: boolean, selfSigningKey: boolean, userSigningKey: boolean) => ({
  privateKeysCachedLocally: { masterKey, selfSigningKey, userSigningKey },
})

describe('hasLocalCrossSigningKeys', () => {
  it('is true only when this device holds every cross-signing private key', () => {
    expect(hasLocalCrossSigningKeys(keys(true, true, true))).toBe(true)
    expect(hasLocalCrossSigningKeys(keys(true, true, false))).toBe(false)
    expect(hasLocalCrossSigningKeys(keys(false, false, false))).toBe(false)
  })
})
