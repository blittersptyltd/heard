import 'server-only'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { verifyLivenProfileContent, livenProfileProjectionSchema } from '@heard/core/liven-profile'

const PREFIX = '/api/profile-link/v1'
/** Safe to expose as an access problem, without forwarding provider bodies or credentials. */
export class LivenProfileAccessError extends Error {
  constructor() {
    super('Liven profile access denied')
    this.name = 'LivenProfileAccessError'
  }
}
const id = z.string().min(1).max(512)
const targetSchema = z.strictObject({ accountId: id, kind: z.enum(['human', 'managed_agent']) })
const audienceSchema = z.enum(['encrypted_profile', 'encrypted_and_public'])
export const tokenSchema = z.strictObject({
  access_token: z.string().min(1),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int().positive().max(900),
  refresh_token: z.string().min(1),
  scope: z.string(),
  link: z.strictObject({
    id,
    epoch: z.uuid(),
    profileId: id,
    target: targetSchema,
    descriptionAudience: audienceSchema,
    grantExpiresAt: z.iso.datetime(),
    ongoingUpdates: z.boolean().optional(),
  }),
})
const configSchema = z.strictObject({
  issuer: z.url(),
  callback: z.url(),
  clientId: z.string().trim().min(1),
  clientSecret: z.string().trim().min(1),
})
export type LivenProfileClientConfig = z.infer<typeof configSchema>
export type LivenIdentityTokens = z.infer<typeof tokenSchema>
export type LivenLinkBinding = {
  target: z.infer<typeof targetSchema>
  descriptionAudience: z.infer<typeof audienceSchema>
}

export function createLivenAuthorizationProof() {
  const verifier = randomBytes(32).toString('base64url')
  return {
    state: randomBytes(32).toString('base64url'),
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
  }
}

/** Validate before consuming the durable, single-use transaction. No code exchange on mismatch. */
export function validateLivenCallback(
  parameters: URLSearchParams,
  expected: { state: string; issuer: string },
) {
  for (const key of parameters.keys())
    if (!['code', 'state', 'iss', 'error'].includes(key) || parameters.getAll(key).length !== 1)
      throw new Error('Invalid Liven callback')
  const state = Buffer.from(parameters.get('state') ?? '')
  const stored = Buffer.from(expected.state)
  if (
    !stored.length ||
    state.length !== stored.length ||
    !timingSafeEqual(state, stored) ||
    parameters.get('iss') !== expected.issuer
  )
    throw new Error('Invalid Liven callback')
  const code = parameters.get('code')
  const error = parameters.get('error')
  if (error && !code && ['access_denied', 'interaction_required'].includes(error))
    return { error } as const
  if (!code || error || code.length > 4096) throw new Error('Invalid Liven callback')
  return { code } as const
}

/** Server-only transport. The coordinator owns authority checks, encrypted persistence and CAS. */
export function createLivenProfileClient(
  configuration: LivenProfileClientConfig,
  fetcher: typeof fetch = fetch,
) {
  const config = configSchema.parse(configuration)
  const issuer = new URL(config.issuer)
  const callback = new URL(config.callback)
  if (
    issuer.protocol !== 'https:' ||
    issuer.origin !== config.issuer ||
    issuer.username ||
    issuer.password ||
    callback.protocol !== 'https:' ||
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash
  )
    throw new Error('Invalid Liven profile connection configuration')
  const basic = `Basic ${Buffer.from(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`).toString('base64')}`
  const resource = config.issuer + PREFIX

  async function request(path: string, init: RequestInit, empty = false): Promise<unknown> {
    try {
      const response = await fetcher(config.issuer + path, {
        ...init,
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      })
      if (response.status === 403) throw new LivenProfileAccessError()
      if (!response.ok) throw new Error(`Liven returned HTTP ${response.status}`)
      if (empty && response.status === 204) return undefined
      if (
        response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !==
        'application/json'
      )
        throw new Error('Invalid response type')
      // Read incrementally so a missing Content-Length cannot bypass the response bound.
      const reader = response.body?.getReader()
      if (!reader) throw new Error('Empty response')
      const chunks: Uint8Array[] = []
      let length = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          length += value.byteLength
          if (length > 65_536) {
            await reader.cancel()
            throw new Error('Response too large')
          }
          chunks.push(value)
        }
      } finally {
        reader.releaseLock()
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    } catch (error) {
      if (error instanceof LivenProfileAccessError) throw error
      // Do not attach errors containing tokens, response bodies or authorization URLs.
      throw new Error('Liven profile connection failed')
    }
  }
  return {
    async beginIntent(input: {
      target: LivenLinkBinding['target'] & { label: string }
      expectedTargetVersion: string
      mode: 'select' | 'create'
      agentSetup?: boolean
      sourceProfileId?: string
      descriptionAudience: LivenLinkBinding['descriptionAudience']
      state: string
      challenge: string
      operationId: string
    }) {
      const intent = z
        .strictObject({
          target: targetSchema.extend({ label: z.string().trim().min(1).max(240) }),
          expectedTargetVersion: z.uuid(),
          mode: z.enum(['select', 'create']),
          agentSetup: z.boolean().optional(),
          sourceProfileId: z.uuid().optional(),
          descriptionAudience: audienceSchema,
          state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
          challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
          operationId: z.uuid(),
        })
        .parse(input)
      const result = z
        .strictObject({
          intentId: id,
          journeyExpiresAt: z.iso.datetime(),
          authorizationUrl: z.url(),
          setupResource: z.url().optional(),
        })
        .parse(
          await request(`${PREFIX}/intents`, {
            method: 'POST',
            headers: {
              Authorization: basic,
              'Content-Type': 'application/json',
              'Idempotency-Key': intent.operationId,
            },
            body: JSON.stringify({
              target: intent.target,
              expectedTargetVersion: intent.expectedTargetVersion,
              mode: intent.mode,
              ...(intent.agentSetup ? { agentSetup: true } : {}),
              ...(intent.sourceProfileId ? { sourceProfileId: intent.sourceProfileId } : {}),
              descriptionAudience: intent.descriptionAudience,
              redirectUri: config.callback,
              state: intent.state,
              codeChallenge: intent.challenge,
              codeChallengeMethod: 'S256',
            }),
          }),
        )
      const url = new URL(result.authorizationUrl)
      const expected = {
        client_id: config.clientId,
        response_type: 'code',
        resource,
        scope: 'profile:read profile:link',
        redirect_uri: config.callback,
        state: intent.state,
        code_challenge: intent.challenge,
        code_challenge_method: 'S256',
        intent_id: result.intentId,
      }
      if (
        url.origin !== config.issuer ||
        url.pathname !== '/oauth/authorize' ||
        url.username ||
        url.password ||
        url.hash ||
        Date.parse(result.journeyExpiresAt) <= Date.now()
      )
        throw new Error('Invalid Liven authorization response')
      for (const [key, value] of Object.entries(expected))
        if (url.searchParams.getAll(key).length !== 1 || url.searchParams.get(key) !== value)
          throw new Error('Invalid Liven authorization response')
      for (const key of url.searchParams.keys())
        if (!(key in expected)) throw new Error('Invalid Liven authorization response')
      if (
        result.setupResource &&
        result.setupResource !== `${config.issuer}/mcp/setup/${result.intentId}`
      )
        throw new Error('Invalid setup resource')
      return result
    },
    async finishAgentSetup(intentId: string) {
      const result = await request(
        `${PREFIX}/intents/${encodeURIComponent(z.uuid().parse(intentId))}/finish-agent-setup`,
        { method: 'POST', headers: { Authorization: basic } },
      )
      return z
        .discriminatedUnion('status', [
          z.strictObject({ status: z.literal('pending') }),
          z.strictObject({
            status: z.literal('ready'),
            code: z.string(),
            state: z.string(),
            iss: z.literal(config.issuer),
          }),
        ])
        .parse(result)
    },
    async exchangeCode(
      code: string,
      verifier: string,
      binding: LivenLinkBinding,
    ): Promise<LivenIdentityTokens> {
      const target = targetSchema.parse(binding.target)
      const audience = audienceSchema.parse(binding.descriptionAudience)
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: z.string().min(1).max(4096).parse(code),
        redirect_uri: config.callback,
        code_verifier: z
          .string()
          .regex(/^[A-Za-z0-9_-]{43,128}$/)
          .parse(verifier),
        resource,
      })
      const tokens = tokenSchema.parse(
        await request('/oauth/token', {
          method: 'POST',
          headers: { Authorization: basic, 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
        }),
      )
      const scopes = new Set(tokens.scope.split(' '))
      if (
        scopes.size !== 2 ||
        !scopes.has('profile:read') ||
        !scopes.has('profile:link') ||
        tokens.link.target.accountId !== target.accountId ||
        tokens.link.target.kind !== target.kind ||
        tokens.link.descriptionAudience !== audience ||
        Date.parse(tokens.link.grantExpiresAt) <= Date.now()
      )
        throw new Error('Liven grant does not match the requested profile link')
      return tokens
    },
    async refreshTokens(tokens: LivenIdentityTokens) {
      const old = tokenSchema.parse(tokens)
      const next = tokenSchema.parse(
        await request('/oauth/token', {
          method: 'POST',
          headers: { Authorization: basic, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: old.refresh_token,
            resource,
          }),
        }),
      )
      if (JSON.stringify(next.link) !== JSON.stringify(old.link) || next.scope !== old.scope)
        throw new Error('Refreshed grant changed')
      return next
    },
    async readProjection(tokens: LivenIdentityTokens) {
      const grant = tokenSchema.parse(tokens)
      const value = await request(
        `${PREFIX}/profiles/${encodeURIComponent(grant.link.profileId)}/projections/latest`,
        { headers: { Authorization: `Bearer ${grant.access_token}` } },
      )
      const projection = await verifyLivenProfileContent(value)
      if (projection.profileId !== grant.link.profileId)
        throw new Error('Liven returned a different profile')
      return projection
    },
    async readImage(
      tokens: LivenIdentityTokens,
      input: unknown,
      operationId: string = randomUUID(),
    ) {
      const transferOperationId = z.uuid().parse(operationId)
      const grant = tokenSchema.parse(tokens)
      const projection = livenProfileProjectionSchema.parse(input)
      const image = projection.featuredImage
      if (!image || projection.profileId !== grant.link.profileId)
        throw new Error('Invalid profile image')
      const transfer = z
        .strictObject({ transferId: id, downloadPath: z.string(), expiresAt: z.iso.datetime() })
        .parse(
          await request(`${PREFIX}/links/${encodeURIComponent(grant.link.id)}/image-transfers`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${grant.access_token}`,
              'Idempotency-Key': transferOperationId,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              projectionId: projection.projectionId,
              assetId: image.assetId,
              assetRevision: image.assetRevision,
            }),
          }),
        )
      const path = `${PREFIX}/image-transfers/${encodeURIComponent(transfer.transferId)}/content`
      if (transfer.downloadPath !== path || Date.parse(transfer.expiresAt) <= Date.now())
        throw new Error('Invalid image transfer')
      try {
        const response = await fetcher(config.issuer + path, {
          headers: { Authorization: `Bearer ${grant.access_token}` },
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        })
        if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== image.mimeType)
          throw new Error('Invalid image response')
        const reader = response.body?.getReader()
        if (!reader) throw new Error('Missing image')
        const chunks: Uint8Array[] = []
        let length = 0
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            length += value.byteLength
            if (length > image.byteLength) {
              await reader.cancel()
              throw new Error('Image too large')
            }
            chunks.push(value)
          }
        } finally {
          reader.releaseLock()
        }
        const bytes = Buffer.concat(chunks)
        if (
          length !== image.byteLength ||
          createHash('sha256').update(bytes).digest('hex') !== image.sha256
        )
          throw new Error('Image integrity mismatch')
        return bytes
      } catch {
        throw new Error('Could not load the approved profile image')
      }
    },
    async authorizeApply(
      tokens: LivenIdentityTokens,
      input: {
        operationId: string
        projectionId: string
        revision: number
        contentHash: string
        expectedTargetVersion: string
      },
    ) {
      const grant = tokenSchema.parse(tokens)
      const body = z
        .strictObject({
          operationId: z.uuid(),
          projectionId: id,
          revision: z.number().int().positive(),
          contentHash: z.string().regex(/^[a-f0-9]{64}$/),
          expectedTargetVersion: z.uuid(),
        })
        .parse(input)
      const reservation = z
        .strictObject({
          authorizationId: id,
          operationId: z.uuid(),
          linkId: id,
          linkEpoch: z.uuid(),
          target: targetSchema,
          profileId: id,
          projectionId: id,
          revision: z.number().int().positive(),
          contentHash: z.string(),
          expectedTargetVersion: z.uuid(),
          descriptionAudience: audienceSchema,
          issuedAt: z.iso.datetime(),
          expiresAt: z.iso.datetime(),
        })
        .parse(
          await request(
            `${PREFIX}/links/${encodeURIComponent(grant.link.id)}/apply-authorizations`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${grant.access_token}`,
                'Content-Type': 'application/json',
                'Idempotency-Key': body.operationId,
              },
              body: JSON.stringify({
                ...body,
                linkEpoch: grant.link.epoch,
                descriptionAudience: grant.link.descriptionAudience,
              }),
            },
          ),
        )
      for (const key of [
        'operationId',
        'projectionId',
        'revision',
        'contentHash',
        'expectedTargetVersion',
      ] as const)
        if (reservation[key] !== body[key]) throw new Error('Apply authorization mismatch')
      if (
        reservation.linkId !== grant.link.id ||
        reservation.linkEpoch !== grant.link.epoch ||
        reservation.profileId !== grant.link.profileId ||
        reservation.target.accountId !== grant.link.target.accountId ||
        reservation.target.kind !== grant.link.target.kind ||
        reservation.descriptionAudience !== grant.link.descriptionAudience
      )
        throw new Error('Apply authorization mismatch')
      const receipt = z
        .strictObject({
          authorizationId: id,
          operationId: z.uuid(),
          authorizedAt: z.iso.datetime(),
          expiresAt: z.iso.datetime(),
        })
        .parse(
          await request(
            `${PREFIX}/links/${encodeURIComponent(grant.link.id)}/apply-authorizations/${encodeURIComponent(reservation.authorizationId)}/consume`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${grant.access_token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ operationId: body.operationId }),
            },
          ),
        )
      if (
        receipt.authorizationId !== reservation.authorizationId ||
        receipt.operationId !== body.operationId ||
        Date.parse(receipt.expiresAt) <= Date.now() ||
        Date.parse(receipt.expiresAt) > Date.now() + 60000
      )
        throw new Error('Expired apply authorization')
      return receipt
    },
    async unlink(linkId: string) {
      await request(
        `${PREFIX}/links/${encodeURIComponent(id.parse(linkId))}`,
        { method: 'DELETE', headers: { Authorization: basic } },
        true,
      )
    },
  }
}
