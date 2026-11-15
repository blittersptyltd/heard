import { expect, it, vi } from 'vitest'
import {
  createLivenAuthorizationProof,
  createLivenProfileClient,
  LivenProfileAccessError,
  validateLivenCallback,
} from './liven-profile-client'
const config = {
  issuer: 'https://liven.test',
  callback: 'https://localhost:3711/api/liven/profile-link/callback',
  clientId: 'heard-test',
  clientSecret: 'test-only',
}
const binding = {
  target: { accountId: 'target', kind: 'human' as const },
  descriptionAudience: 'encrypted_profile' as const,
}
const tokens = {
  access_token: 'access',
  token_type: 'Bearer',
  expires_in: 900,
  refresh_token: 'refresh',
  scope: 'profile:read profile:link',
  link: {
    id: 'link',
    epoch: '4d96da49-4d12-4a72-9eac-417141eb0fe1',
    profileId: 'profile',
    ...binding,
    grantExpiresAt: '2099-01-01T00:00:00Z',
  },
}
const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
it('accepts the ongoing-update grant returned by production Liven and preserves it on refresh', async () => {
  const ongoing = { ...tokens, link: { ...tokens.link, ongoingUpdates: true } }
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json(ongoing))
    .mockResolvedValueOnce(
      json({ ...ongoing, access_token: 'next-access', refresh_token: 'next-refresh' }),
    )
  const client = createLivenProfileClient(config, fetcher)
  const received = await client.exchangeCode(
    'synthetic-code',
    createLivenAuthorizationProof().verifier,
    binding,
  )
  expect(received.link.ongoingUpdates).toBe(true)
  const refreshed = await client.refreshTokens(received)
  expect(refreshed.link.ongoingUpdates).toBe(true)
  expect(refreshed.access_token).toBe('next-access')
})
it('reports access denial without forwarding the provider response', async () => {
  const client = createLivenProfileClient(
    config,
    vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('sensitive upstream detail', { status: 403 })),
  )
  const result = client.exchangeCode('code', createLivenAuthorizationProof().verifier, binding)
  await expect(result).rejects.toBeInstanceOf(LivenProfileAccessError)
  await expect(result).rejects.toThrow('Liven profile access denied')
  await expect(result).rejects.not.toThrow('sensitive upstream detail')
})
it('creates fresh PKCE/state and rejects tampered, duplicate or mixed callback parameters', () => {
  const proof = createLivenAuthorizationProof()
  expect(proof.verifier).toHaveLength(43)
  expect(createLivenAuthorizationProof().state).not.toBe(proof.state)
  const expected = { state: proof.state, issuer: config.issuer }
  const query = new URLSearchParams({ state: proof.state, iss: config.issuer, code: 'code' })
  expect(validateLivenCallback(query, expected)).toEqual({ code: 'code' })
  for (const suffix of ['&state=wrong', '&error=access_denied', '&extra=value'])
    expect(() => validateLivenCallback(new URLSearchParams(query + suffix), expected)).toThrow()
  expect(() =>
    validateLivenCallback(query, { ...expected, issuer: 'https://other.test' }),
  ).toThrow()
  expect(
    validateLivenCallback(
      new URLSearchParams({
        state: proof.state,
        iss: config.issuer,
        error: 'interaction_required',
      }),
      expected,
    ),
  ).toEqual({ error: 'interaction_required' })
})
it('exchanges once with fixed resource/callback and rejects wrong target grants', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json(tokens))
    .mockResolvedValueOnce(
      json({
        ...tokens,
        link: { ...tokens.link, target: { ...binding.target, accountId: 'other' } },
      }),
    )
  const client = createLivenProfileClient(config, fetcher)
  const verifier = createLivenAuthorizationProof().verifier
  await expect(client.exchangeCode('code', verifier, binding)).resolves.toEqual(tokens)
  const [, init] = fetcher.mock.calls[0]!
  expect(init?.redirect).toBe('error')
  expect((init?.body as URLSearchParams).get('resource')).toBe(
    'https://liven.test/api/profile-link/v1',
  )
  await expect(client.exchangeCode('code2', verifier, binding)).rejects.toThrow('does not match')
  expect(fetcher).toHaveBeenCalledTimes(2)
})
it.each([new Response('not json'), new Response('', { status: 503 }), json('a'.repeat(70000))])(
  'fails closed without leaking upstream content or retrying a code',
  async (response) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response)
    await expect(
      createLivenProfileClient(config, fetcher).exchangeCode(
        'secret-code',
        createLivenAuthorizationProof().verifier,
        binding,
      ),
    ).rejects.toThrow('connection failed')
    expect(fetcher).toHaveBeenCalledTimes(1)
  },
)
it('handles an empty unlink response without parsing JSON', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
  await expect(createLivenProfileClient(config, fetcher).unlink('link')).resolves.toBeUndefined()
})
it('validates every authorization URL parameter before sending the user to Liven', async () => {
  const proof = createLivenAuthorizationProof()
  const input = {
    ...binding,
    target: { ...binding.target, label: 'Alex' },
    expectedTargetVersion: '4d96da49-4d12-4a72-9eac-417141eb0fe1',
    mode: 'select' as const,
    state: proof.state,
    challenge: proof.challenge,
    operationId: '4d96da49-4d12-4a72-9eac-417141eb0fe2',
  }
  const parameters = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    resource: config.issuer + '/api/profile-link/v1',
    scope: 'profile:read profile:link',
    redirect_uri: config.callback,
    state: proof.state,
    code_challenge: proof.challenge,
    code_challenge_method: 'S256',
    intent_id: 'intent',
  })
  const valid = {
    intentId: 'intent',
    journeyExpiresAt: '2099-01-01T00:00:00Z',
    authorizationUrl: config.issuer + '/oauth/authorize?' + parameters,
  }
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json(valid))
    .mockResolvedValueOnce(
      json({
        ...valid,
        authorizationUrl: valid.authorizationUrl.replace(
          'https://liven.test/',
          'https://evil.test/',
        ),
      }),
    )
  const client = createLivenProfileClient(config, fetcher)
  await expect(client.beginIntent(input)).resolves.toEqual(valid)
  await expect(client.beginIntent(input)).rejects.toThrow('Invalid Liven authorization response')
})
it('rejects an image transfer redirect locator before fetching source bytes', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
    json({
      transferId: 'transfer',
      downloadPath: 'https://other.test/image',
      expiresAt: '2099-01-01T00:00:00Z',
    }),
  )
  const profile = {
    schemaVersion: 'liven.heard-profile/1',
    profileId: 'profile',
    projectionId: 'approval',
    revision: 1,
    approvedAt: '2026-11-05T00:00:00Z',
    status: 'approved',
    displayName: 'Alex',
    description: '',
    contentHash: 'a'.repeat(64),
    featuredImage: {
      assetId: 'image',
      assetRevision: 'a'.repeat(64),
      sha256: 'a'.repeat(64),
      mimeType: 'image/png',
      byteLength: 100,
      width: 10,
      height: 10,
      orientation: 1,
    },
  }
  const client = createLivenProfileClient(config, fetcher)
  await expect(
    client.readImage(tokens as Parameters<typeof client.readImage>[0], profile),
  ).rejects.toThrow('Invalid image transfer')
  const key = new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('Idempotency-Key')
  expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  await expect(
    client.readImage(tokens as Parameters<typeof client.readImage>[0], profile, key!),
  ).rejects.toThrow('Invalid image transfer')
  expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get('Idempotency-Key')).toBe(key)
  expect(fetcher).toHaveBeenCalledTimes(2)
})
