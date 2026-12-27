import 'server-only'
import { z } from 'zod'
import { isPrivateConnectorAccount } from '../agent-role'
import { createAdminClient } from './supabase-admin'
import { encryptSecret, decryptSecret } from './secrets'
import { digest, secret } from './profile-oauth'

export const liven = 'https://livenme.app'
const client = 'heard-agents'
const callback = 'https://heardme.app/settings/integrations/liven/callback'
const resource = liven + '/mcp'
const productionScope = 'draft:read draft:write assets:write assets:read'
const fullScope = (value: string) =>
  [...new Set(value.split(' '))].sort().join(' ') === productionScope.split(' ').sort().join(' ')
export function hasProduction(credentials: string) {
  return fullScope(tokens.parse(JSON.parse(decryptSecret(credentials))).scope)
}
const db = () => createAdminClient()
const now = () => new Date().toISOString()
export class ConnectionError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
async function provider(
  path: string,
  body: URLSearchParams | Record<string, unknown>,
  bearer?: string,
) {
  const form = body instanceof URLSearchParams
  const res = await fetch(liven + path, {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    headers: {
      'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
    },
    body: form ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok) {
    const fault = await res.json().catch(() => null)
    if (
      [401, 403, 410].includes(res.status) ||
      fault?.error === 'invalid_grant' ||
      (res.status === 404 && path === '/agent/heard')
    )
      throw new ConnectionError(403, 'Liven access expired or was removed.')
    throw new ConnectionError(
      res.status === 429 ? 429 : 502,
      'Liven could not complete this request. Try again.',
    )
  }
  return res.json()
}
const tokens = z.object({
  access_token: z.string().regex(/^lva_[\w-]{43}$/),
  refresh_token: z.string().regex(/^lvr_[\w-]{43}$/),
  scope: z.string().refine((value) => value === 'draft:read' || fullScope(value)),
  token_type: z.literal('Bearer'),
  expires_in: z.number().positive(),
})
async function exchange(params: Record<string, string>) {
  const grant = tokens.parse(
    await provider('/oauth/token', new URLSearchParams({ client_id: client, resource, ...params })),
  )
  return {
    credentials: encryptSecret(JSON.stringify(grant)),
    expires_at: new Date(Date.now() + grant.expires_in * 1000).toISOString(),
    access: grant.access_token,
  }
}
export function connection(owner: string) {
  return db()
    .from('liven_account_connections')
    .select('*')
    .eq('owner_id', owner)
    .maybeSingle()
    .throwOnError()
    .then((r) => r.data)
}
export async function start(owner: string, upgradeId?: string) {
  const existing = await connection(owner)
  if ((existing?.id ?? null) !== (upgradeId ?? null))
    throw new ConnectionError(409, 'Connection changed. Reload integrations.')
  const state = secret(),
    verifier = secret()
  await db()
    .from('liven_account_attempts')
    .upsert({
      owner_id: owner,
      state_hash: digest(state),
      upgrade_id: upgradeId ?? null,
      verifier: encryptSecret(verifier),
      expires_at: new Date(Date.now() + 600000).toISOString(),
    })
    .throwOnError()
  const params = new URLSearchParams({
    client_id: client,
    scope: productionScope,
    resource,
    redirect_uri: callback,
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: digest(verifier),
    state,
  })
  return { redirect: liven + '/oauth/authorize?' + params, state }
}
const directory = z.object({
  account: z.uuid(),
  label: z.string(),
  access: z.enum(['account', 'characters']).default('characters'),
  characters: z.array(
    z.object({
      id: z.string().min(1).max(128),
      name: z.string(),
    }),
  ),
})
const catalog = async (token: string) =>
  directory.parse(await provider('/agent/heard', { action: 'list' }, token))
type Chat = { agent_id: string; chat: 'original' | 'social' | 'direct' }
export function permittedChat(chats: Chat[], id: string, roles: Map<string, 'direct' | 'social'>) {
  const assigned = chats.find((chat) => chat.agent_id === id)
  const role = roles.get(id)
  if (!assigned || !role) return undefined
  const companion = chats.find((chat) => chat.chat !== 'original')
  if (!companion) return role
  const expected =
    assigned.chat === 'original'
      ? companion.chat === 'social'
        ? 'direct'
        : 'social'
      : assigned.chat
  return expected === role ? role : undefined
}
export async function agentsFor(owner: string, target?: string) {
  const eligible = (table: string) => {
    const query = db()
      .from(table)
      .select('target_user_id')
      .eq('owner_user_id', owner)
      .gt('verified_until', now())
    return (target ? query.eq('target_user_id', target) : query).throwOnError()
  }
  const [direct, social] = await Promise.all([
    eligible('liven_connector_bindings'),
    eligible('liven_social_bindings'),
  ])
  const ids = [
    ...new Set<string>(
      [...(direct.data ?? []), ...(social.data ?? [])].map((row) => row.target_user_id),
    ),
  ].filter((id) => id.startsWith('@ai.'))
  if (!ids.length) return new Map<string, 'direct' | 'social'>()
  const { data: managed } = await db()
    .from('agents')
    .select('matrix_user_id,revoked_at,owner_user_id')
    .in('matrix_user_id', ids)
    .throwOnError()
  const allowed = ids.filter(
    (id) =>
      !(managed ?? []).some(
        (row) => row.matrix_user_id === id && (row.owner_user_id !== owner || row.revoked_at),
      ),
  )
  if (!allowed.length) return new Map<string, 'direct' | 'social'>()
  // A private-room registration takes precedence, including when its heartbeat expires.
  const { data: privateBindings } = await db()
    .from('liven_connector_bindings')
    .select('target_user_id')
    .in('target_user_id', allowed)
    .throwOnError()
  const privateIds = new Set(privateBindings?.map((row) => row.target_user_id))
  const directIds = new Set(direct.data?.map((row) => row.target_user_id))
  const roles = new Map<string, 'direct' | 'social'>()
  for (const id of allowed) {
    if (directIds.has(id)) roles.set(id, 'direct')
    else if (!isPrivateConnectorAccount(id) && !privateIds.has(id)) roles.set(id, 'social')
  }
  return roles
}
export async function finish(owner: string, state: string, code: string) {
  const { data: a } = await db()
    .from('liven_account_attempts')
    .delete()
    .match({ owner_id: owner, state_hash: digest(state) })
    .gt('expires_at', now())
    .select('verifier,upgrade_id')
    .maybeSingle()
    .throwOnError()
  if (!a) throw new ConnectionError(400, 'This connection request expired. Start again.')
  const grant = await exchange({
    grant_type: 'authorization_code',
    code,
    redirect_uri: callback,
    code_verifier: decryptSecret(a.verifier),
  })
  const revoke = (credentials: string) =>
    provider(
      '/oauth/revoke',
      new URLSearchParams({
        client_id: client,
        token: tokens.parse(JSON.parse(decryptSecret(credentials))).refresh_token,
      }),
    )
  try {
    const data = await catalog(grant.access)
    if (a.upgrade_id) {
      const existing = await connection(owner)
      if (!existing || existing.id !== a.upgrade_id || existing.liven_account !== data.account)
        throw new ConnectionError(409, 'Choose the same Liven account to update this connection.')
      const { data: replaced } = await db()
        .from('liven_account_connections')
        .update({
          credentials: grant.credentials,
          expires_at: grant.expires_at,
          refresh_lease: now(),
        })
        .match({ id: existing.id, owner_id: owner, credentials: existing.credentials })
        .select('id')
        .maybeSingle()
        .throwOnError()
      if (!replaced) throw new ConnectionError(409, 'Connection changed. Try again.')
      await revoke(existing.credentials).catch(() => undefined)
      return { ok: true }
    }
    const { error } = await db().rpc('connect_liven_account', {
      p_owner: owner,
      p_account: data.account,
      p_credentials: grant.credentials,
      p_expires: grant.expires_at,
      p_pairs: [],
    })
    if (error) throw new ConnectionError(409, 'Connection changed. Reload integrations.')
    return { ok: true }
  } catch (error) {
    // A lost database response can follow a committed change. Do not revoke a
    // credential that the connection now uses, or whose state we cannot read.
    const saved = await Promise.resolve(connection(owner)).catch(() => undefined)
    if (saved !== undefined && saved?.credentials !== grant.credentials)
      await revoke(grant.credentials).catch(() => undefined)
    throw error
  }
}
type StoredConnection = {
  id: string
  credentials: string
  expires_at: string
  refresh_lease: string
}
const refreshLeaseMs = 25_000

export async function currentGrant(initial: StoredConnection) {
  let current = initial
  const deadline = Date.now() + refreshLeaseMs + 2000
  let delayMs = 120
  while (true) {
    const grant = tokens.parse(JSON.parse(decryptSecret(current.credentials)))
    // A completed rotation may have only seconds left on the overall authorization.
    // Let all its waiters use that access token until it expires.
    const margin = current.credentials === initial.credentials ? 30_000 : 0
    if (Date.parse(current.expires_at) > Date.now() + margin) return grant.access_token
    const rows = db().from('liven_account_connections')
    if (!(Date.parse(current.refresh_lease) > Date.now())) {
      const lease = new Date(Date.now() + refreshLeaseMs).toISOString()
      const { data: lock } = await rows
        .update({ refresh_lease: lease })
        .eq('id', current.id)
        .eq('credentials', current.credentials)
        .lte('refresh_lease', now())
        .select('id')
        .maybeSingle()
        .throwOnError()
      if (lock) {
        const next = await exchange({
          grant_type: 'refresh_token',
          refresh_token: grant.refresh_token,
        })
        await rows
          .update({
            credentials: next.credentials,
            expires_at: next.expires_at,
            refresh_lease: now(),
          })
          .match({ id: current.id, refresh_lease: lease })
          .select('id')
          .single()
          .throwOnError()
        return next.access
      }
    }
    // Another server may own the rotation. Read its committed grant by connection ID,
    // so a concurrent disconnect/reconnect can never substitute a different account.
    if (Date.now() >= deadline)
      throw new ConnectionError(503, 'Liven took too long to respond. Try again.')
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    delayMs = Math.min(delayMs * 2, 1000)
    const { data } = await rows
      .select('id,credentials,expires_at,refresh_lease')
      .eq('id', initial.id)
      .maybeSingle()
      .throwOnError()
    if (!data) throw new ConnectionError(409, 'This connection changed. Reload integrations.')
    current = data
  }
}

export async function liveRead(c: StoredConnection, body: Record<string, unknown>) {
  return provider('/agent/heard', body, await currentGrant(c))
}
export async function characterLinks(id: string) {
  const { data } = await db()
    .from('liven_character_agents')
    .select(
      'character_id,agent_id,mode,sync_profile,last_read,chats:liven_character_chats(agent_id,chat)',
    )
    .eq('connection_id', id)
    .throwOnError()
  return data ?? []
}

export async function summary(owner: string) {
  const c = await connection(owner)
  if (!c) return { connected: false }
  const [data, agents, links] = await Promise.all([
    liveRead(c, { action: 'list' })
      .then((v) => directory.parse(v))
      .catch((e) => {
        if (e instanceof ConnectionError && e.status === 403) return null
        throw e
      }),
    agentsFor(owner),
    characterLinks(c.id),
  ])
  return {
    connected: true,
    id: c.id,
    expired: !data,
    production: hasProduction(c.credentials),
    access: data?.access,
    account: data?.label ?? c.liven_account,
    agents: [...agents.keys()],
    characters: (data?.characters ?? []).map(({ id, name }) => ({ id, name })),
    links,
  }
}
export async function disconnect(owner: string, id: string) {
  const c = await connection(owner)
  if (c && c.id !== id)
    throw new ConnectionError(409, 'This connection changed. Reload integrations.')
  if (c) {
    const grant = tokens.parse(JSON.parse(decryptSecret(c.credentials)))
    await provider(
      '/oauth/revoke',
      new URLSearchParams({ client_id: client, token: grant.refresh_token }),
    )
    await db().from('liven_account_connections').delete().eq('id', c.id).throwOnError()
  }
  return { ok: true }
}

/** For a closed account. Heard forgets its Liven access even when Liven cannot be reached. */
export async function forgetLiven(owner: string) {
  await db().from('liven_account_attempts').delete().eq('owner_id', owner).throwOnError()
  // Character links go with the connection, so the owner's agents lose access here.
  const { data: removed } = await db()
    .from('liven_account_connections')
    .delete()
    .eq('owner_id', owner)
    .select('credentials')
    .maybeSingle()
    .throwOnError()
  if (!removed) return
  try {
    const { refresh_token } = tokens.parse(JSON.parse(decryptSecret(removed.credentials)))
    await provider(
      '/oauth/revoke',
      new URLSearchParams({ client_id: client, token: refresh_token }),
    )
  } catch {
    // No copy of the token is left, so the unused grant can only expire on Liven.
    console.warn('Could not tell Liven that a closed account was disconnected.')
  }
}
