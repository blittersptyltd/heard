import { describe, it, expect } from 'vitest'
import {
  validAuthorization,
  validExchange,
  profileCallback,
  PROFILE_CALLBACK,
  PROFILE_ISSUER,
  PROFILE_RESOURCE,
  PROFILE_SCOPE,
} from './profile-oauth'
const common = { client_id: 'liven', redirect_uri: PROFILE_CALLBACK, resource: PROFILE_RESOURCE }
const auth = {
  ...common,
  state: 'x'.repeat(32),
  response_type: 'code',
  scope: PROFILE_SCOPE,
  code_challenge_method: 'S256',
  code_challenge: 'y'.repeat(43),
}
describe('profile OAuth registration', () => {
  it('requires one registered callback, audience and scope', () => {
    expect(validAuthorization(new URLSearchParams(auth))).toBe(true)
    for (const [key, value] of Object.entries({
      resource: 'https://example.org',
      client_id: 'other',
      redirect_uri: PROFILE_CALLBACK + '/',
      scope: 'extra',
      code_challenge_method: 'plain',
      state: '',
    })) {
      const params = new URLSearchParams(auth)
      params.set(key, value)
      expect(validAuthorization(params)).toBe(false)
    }
    const duplicate = new URLSearchParams(auth)
    duplicate.append('state', auth.state)
    expect(validAuthorization(duplicate)).toBe(false)
  })
  it('binds the exchange to the same registration and PKCE', () => {
    const form = new URLSearchParams({
      ...common,
      code: 'x'.repeat(43),
      code_verifier: 'y'.repeat(43),
      grant_type: 'authorization_code',
    })
    expect(validExchange(form)).toBe(true)
    form.delete('code_verifier')
    expect(validExchange(form)).toBe(false)
  })
  it('returns denial with state and the issuer to Liven', () => {
    const callback = new URL(profileCallback(auth.state, { error: 'access_denied' }))
    expect(callback.origin + callback.pathname).toBe(PROFILE_CALLBACK)
    expect(Object.fromEntries(callback.searchParams)).toEqual({
      state: auth.state,
      iss: PROFILE_ISSUER,
      error: 'access_denied',
    })
  })
})
