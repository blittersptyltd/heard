import 'server-only'
import { hkdfSync } from 'node:crypto'
import { EncryptJWT, jwtDecrypt } from 'jose'
import * as oidc from 'openid-client'
import { z } from 'zod'
import { createAdminClient } from './supabase-admin'
import { serverEnv } from './env'

export const SESSION = '__Host-heard-owner'
export const FLOW = '__Host-heard-owner-login'
export const cookieOptions = { secure: true, httpOnly: true, sameSite: 'lax', path: '/' } as const
export const identitySchema = z.object({
  sub: z.string().min(1).max(512),
  email: z.string().email(),
  exp: z.number().int(),
})

export function operatorSso() {
  const env = serverEnv()
  const {
    OPERATOR_CF_TEAM: team,
    OPERATOR_CF_CLIENT_ID: id,
    OPERATOR_CF_CLIENT_SECRET: secret,
  } = env
  if (
    !team ||
    !id ||
    !secret ||
    !env.ACCOUNT_SECURITY_APP_URL ||
    env.OPERATOR_ACCESS_MODE === 'server-only' ||
    env.OPERATOR_ACCESS_MODE === 'local-owner'
  )
    return null
  const origin = new URL(env.ACCOUNT_SECURITY_APP_URL).origin
  if (!origin.startsWith('https://')) return null
  const issuer = 'https://' + team + '.cloudflareaccess.com/cdn-cgi/access/sso/oidc/' + id
  const config = new oidc.Configuration(
    {
      issuer,
      authorization_endpoint: issuer + '/authorization',
      token_endpoint: issuer + '/token',
      jwks_uri: issuer + '/jwks',
    },
    id,
    { client_secret: secret, id_token_signed_response_alg: 'RS256' },
  )
  oidc.enableNonRepudiationChecks(config)
  const key = new Uint8Array(
    hkdfSync(
      'sha256',
      Buffer.from(env.APP_ENCRYPTION_KEY, 'hex'),
      issuer,
      'heard-operator-cookie-v1',
      32,
    ),
  )
  return { origin, issuer, config, key, callback: origin + '/api/operator/sso/callback' }
}
type Settings = Pick<NonNullable<ReturnType<typeof operatorSso>>, 'origin' | 'issuer' | 'key'>

export function localOwnerSettings(): Settings | null {
  const env = serverEnv()
  if (env.OPERATOR_ACCESS_MODE !== 'local-owner' || !env.ACCOUNT_SECURITY_APP_URL) return null
  const origin = new URL(env.ACCOUNT_SECURITY_APP_URL).origin
  if (!origin.startsWith('https://') && origin !== 'http://localhost:3000') return null
  const issuer = origin + '/server-admin'
  const key = new Uint8Array(
    hkdfSync(
      'sha256',
      Buffer.from(env.APP_ENCRYPTION_KEY, 'hex'),
      issuer,
      'heard-local-owner-v1',
      32,
    ),
  )
  return { origin, issuer, key }
}

export function ownerSettings() {
  return localOwnerSettings() ?? operatorSso()
}

export function seal(
  settings: Settings,
  purpose: string,
  data: Record<string, unknown>,
  exp: number,
) {
  return new EncryptJWT(data)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setAudience(purpose)
    .setIssuer(settings.issuer)
    .setIssuedAt()
    .setExpirationTime(exp)
    .encrypt(settings.key)
}
export async function unseal(settings: Settings, purpose: string, value: string) {
  const { payload } = await jwtDecrypt(value, settings.key, {
    issuer: settings.issuer,
    audience: purpose,
    keyManagementAlgorithms: ['dir'],
    contentEncryptionAlgorithms: ['A256GCM'],
    requiredClaims: ['iat', 'exp'],
  })
  return payload
}
export async function lookupOwner(
  settings: Settings,
  identity: { email: string; sub: string },
  enroll = false,
) {
  const { data, error } = await createAdminClient()
    .rpc('resolve_instance_owner', {
      p_email: identity.email,
      p_issuer: settings.issuer,
      p_subject: identity.sub,
    })
    .maybeSingle()
  if (error) throw new Error('Owner directory unavailable')
  const shape = z.object({
    owner_id: z.string().uuid(),
    display_name: z.string(),
    active: z.boolean(),
  })
  if (data) return { ...shape.parse(data), role: 'owner' as const }
  if (serverEnv().OPERATOR_ACCESS_MODE === 'local-owner') return null
  const staff = await createAdminClient()
    .rpc('resolve_admin_staff', {
      p_email: identity.email,
      p_issuer: settings.issuer,
      p_subject: identity.sub,
      p_enroll: enroll,
    })
    .maybeSingle()
  if (staff.error) throw new Error('Staff directory unavailable')
  return staff.data
    ? shape.extend({ role: z.enum(['administrator', 'moderator']) }).parse(staff.data)
    : null
}
export async function readOwnerSession(settings: Settings, value: string) {
  // Only a verified session reaches the directory. Let lookup failures
  // propagate so a brief outage does not force a fresh sign-in.
  const claims = await unseal(settings, SESSION, value).catch(() => null)
  if (!claims) return null
  const parsed = identitySchema.safeParse(claims)
  if (!parsed.success) return null
  const identity = parsed.data
  const owner = await lookupOwner(settings, identity)
  if (!owner) return null
  return {
    ...owner,
    active:
      owner.active &&
      claims['enrolled'] === true &&
      (owner.role === 'owner' || claims['staff_id'] === owner.owner_id),
    subject: identity.sub,
  }
}
