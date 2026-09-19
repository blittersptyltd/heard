import { describe, expect, it } from 'vitest'
import { wellKnownClient, wellKnownServer } from './well-known'

describe('matrix well-known', () => {
  it('points clients at the homeserver without a trailing slash', () => {
    expect(wellKnownClient('https://matrix.example.org/')).toEqual({
      'm.homeserver': { base_url: 'https://matrix.example.org' },
    })
  })

  it('gives federation a host and an explicit port', () => {
    expect(wellKnownServer('https://matrix.example.org')).toEqual({
      'm.server': 'matrix.example.org:443',
    })
    expect(wellKnownServer('http://localhost:6167')).toEqual({ 'm.server': 'localhost:6167' })
  })
})
