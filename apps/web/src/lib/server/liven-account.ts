import 'server-only'
import { z } from 'zod'
import { createAdminClient } from './supabase-admin'
import { encryptSecret, decryptSecret } from './secrets'
import { digest, secret } from './profile-oauth'

export const liven = 'https://livenme.app'
const client = 'heard-agents'
const callback = 'https://heardme.app/settings/integrations/liven/callback'
const resource = liven + '/mcp'
const scope = 'draft:read'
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
  scope: z.literal(scope),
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
export async function start(owner: string) {
  if (await connection(owner))
    throw new ConnectionError(409, 'Disconnect the current Liven account first.')
  const state = secret(),
    verifier = secret()
  await db()
    .from('liven_account_attempts')
    .upsert({
      owner_id: owner,
      state_hash: digest(state),
      verifier: encryptSecret(verifier),
      expires_at: new Date(Date.now() + 600000).toISOString(),
    })
    .throwOnError()
  const params = new URLSearchParams({
    client_id: client,
    scope,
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
  characters: z.array(
    z.object({
      id: z.string().min(1).max(128),
      name: z.string(),
      targets: z.array(z.object({ id: z.string(), link: z.string() })),
    }),
  ),
})
const catalog = async (token: string) =>
  directory.parse(await provider('/agent/heard', { action: 'list' }, token))
export async function agentsFor(owner: string) {
  const eligible = (table: string) =>
    db()
      .from(table)
      .select('target_user_id')
      .eq('owner_user_id', owner)
      .gt('verified_until', now())
      .throwOnError()
  const [direct, social] = await Promise.all([
    eligible('liven_connector_bindings'),
    eligible('liven_social_bindings'),
  ])
  const ids = [
    ...new Set<string>(
      [...(direct.data ?? []), ...(social.data ?? [])].map((row) => row.target_user_id),
    ),
  ].filter((id) => id.startsWith('@ai.'))
  if (!ids.length) return ids
  const { data: managed } = await db()
    .from('agents')
    .select('matrix_user_id,revoked_at,owner_user_id')
    .in('matrix_user_id', ids)
    .throwOnError()
  return ids.filter(
    (id) =>
      !(managed ?? []).some(
        (row) => row.matrix_user_id === id && (row.owner_user_id !== owner || row.revoked_at),
      ),
  )
}
export function matchingAgentPairs(
  characters: z.infer<typeof directory>['characters'],
  verified: { target: string; link: string; agent: string }[],
) {
  const matches = characters.map((c) => ({
    character: c.id,
    agents: verified
      .filter((t) => c.targets.some((v) => v.id === t.target && v.link === t.link))
      .map((t) => t.agent),
  }))
  return matches
    .filter(
      (m) =>
        m.agents.length === 1 &&
        matches.filter((other) => other.agents.includes(m.agents[0])).length === 1,
    )
    .map((m) => ({ character_id: m.character, agent_id: m.agents[0] }))
}
export async function finish(owner: string, state: string, code: string) {
  const { data: a } = await db()
    .from('liven_account_attempts')
    .delete()
    .match({ owner_id: owner, state_hash: digest(state) })
    .gt('expires_at', now())
    .select('verifier')
    .maybeSingle()
    .throwOnError()
  if (!a) throw new ConnectionError(400, 'This connection request expired. Start again.')
  const grant = await exchange({
    grant_type: 'authorization_code',
    code,
    redirect_uri: callback,
    code_verifier: decryptSecret(a.verifier),
  })
  const data = await catalog(grant.access),
    agents = await agentsFor(owner)
  const targets = agents.length
    ? (
        await db()
          .from('liven_profile_targets')
          .select('id,matrix_user_id,active_intent_id')
          .not('active_intent_id', 'is', null)
          .in('matrix_user_id', agents)
          .throwOnError()
      ).data
    : []
  const ids = (targets ?? []).map((t) => t.active_intent_id)
  const intents = ids.length
    ? ((
        await db()
          .from('liven_profile_intents')
          .select('id,target_id,secret_ciphertext')
          .eq('actor_user_id', owner)
          .eq('status', 'candidate')
          .in('id', ids)
          .throwOnError()
      ).data ?? [])
    : []
  const verified = (targets ?? []).flatMap((t) => {
    const intent = intents.find((i) => i.id === t.active_intent_id && i.target_id === t.id)
    if (!intent?.secret_ciphertext) return []
    const saved = JSON.parse(decryptSecret(intent.secret_ciphertext))
    if (saved.targetUserId !== t.matrix_user_id || saved.tokens?.link?.target?.accountId !== t.id)
      return []
    return [{ target: t.id, link: saved.tokens.link.id, agent: t.matrix_user_id }]
  })
  const pairs = matchingAgentPairs(data.characters, verified)
  const { error } = await db().rpc('connect_liven_account', {
    p_owner: owner,
    p_account: data.account,
    p_credentials: grant.credentials,
    p_expires: grant.expires_at,
    p_pairs: pairs,
  })
  if (error) throw new ConnectionError(409, 'Connection changed. Reload integrations.')
  return { ok: true }
}
export async function liveRead(
  c: { id: string; credentials: string; expires_at: string },
  body: Record<string, unknown>,
) {
  let token = tokens.parse(JSON.parse(decryptSecret(c.credentials))).access_token
  if (Date.parse(c.expires_at) < Date.now() + 30000) {
    const lease = new Date(Date.now() + 25000).toISOString()
    const { data: lock } = await db()
      .from('liven_account_connections')
      .update({ refresh_lease: lease })
      .eq('id', c.id)
      .eq('credentials', c.credentials)
      .lt('refresh_lease', now())
      .select('id')
      .maybeSingle()
      .throwOnError()
    if (!lock) throw new ConnectionError(409, 'Liven is refreshing. Try again in a moment.')
    const previous = tokens.parse(JSON.parse(decryptSecret(c.credentials)))
    const next = await exchange({
      grant_type: 'refresh_token',
      refresh_token: previous.refresh_token,
    })
    await db()
      .from('liven_account_connections')
      .update({ credentials: next.credentials, expires_at: next.expires_at, refresh_lease: now() })
      .match({ id: c.id, refresh_lease: lease })
      .select('id')
      .single()
      .throwOnError()
    token = next.access
  }
  return provider('/agent/heard', body, token)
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
    db()
      .from('liven_character_agents')
      .select('character_id,agent_id,mode,sync_profile,last_read')
      .eq('connection_id', c.id)
      .throwOnError(),
  ])
  return {
    connected: true,
    id: c.id,
    expired: !data,
    account: data?.label ?? c.liven_account,
    agents,
    characters: (data?.characters ?? []).map(({ id, name }) => ({ id, name })),
    links: links.data,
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
