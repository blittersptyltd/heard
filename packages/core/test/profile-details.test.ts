import { describe, expect, it } from 'vitest'
import { EMPTY_PROFILE_DETAILS, profileDetailsSchema } from '../src/profile-details.js'

describe('profileDetailsSchema', () => {
  it('has no animated avatar field', () => {
    expect(EMPTY_PROFILE_DETAILS).toEqual({ version: 1, bio: '', intro: null })
  })

  it('still reads older details that carried an animation, dropping it', () => {
    const older = {
      version: 1,
      bio: 'Hello',
      intro: null,
      animation: { url: 'mxc://example/old', info: { duration: 4000, mimetype: 'video/mp4' } },
    }
    expect(profileDetailsSchema.parse(older)).toEqual({ version: 1, bio: 'Hello', intro: null })
  })
})
