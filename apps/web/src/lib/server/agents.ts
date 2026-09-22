import 'server-only'
import { randomBytes } from 'node:crypto'
import type { RegisterResult } from './homeserver-admin'
import type { AgentSession } from './homeserver-agent'

export interface AgentRow {
  matrix_user_id: string
  owner_user_id: string
  display_name: string
  runtime_label: string
  password_ciphertext: string
  created_at: string
  revoked_at: string | null
  /** Owner has allowed this agent to publish on the owner's profile as the owner. */
  can_post_as_owner: boolean
  /** Owner Matrix access token, AES-GCM, same shape as password_ciphertext. */
  owner_publish_token_ciphertext: string | null
  owner_publish_device_id: string | null
  /** True when the token is a device minted for publish, not the owner's live session. */
  owner_publish_dedicated: boolean
}

export interface AgentDeps {
  register(username: string, password: string): Promise<RegisterResult>
  login(username: string, password: string): Promise<AgentSession>
  logoutAll(accessToken: string): Promise<void>
  /** Ends only the session for this access token. Must not call /logout/all. */
  logout(accessToken: string): Promise<void>
  /** Homeserver whoami. Null when the token is rejected. */
  whoami(accessToken: string): Promise<string | null>
  setDisplayName(accessToken: string, userId: string, displayName: string): Promise<void>
  encrypt(plain: string): string
  decrypt(stored: string): string
  insert(row: AgentRow): Promise<void>
  get(matrixUserId: string): Promise<AgentRow | null>
  listByOwner(ownerUserId: string): Promise<AgentRow[]>
  update(
    matrixUserId: string,
    patch: Partial<
      Pick<
        AgentRow,
        | 'display_name'
        | 'runtime_label'
        | 'revoked_at'
        | 'password_ciphertext'
        | 'can_post_as_owner'
        | 'owner_publish_token_ciphertext'
        | 'owner_publish_device_id'
        | 'owner_publish_dedicated'
      >
    >,
  ): Promise<void>
  serverName: string
  now(): Date
}

export const AGENT_SLUG = /^[a-z0-9][a-z0-9-]{1,30}$/

export function localpart(userId: string): string {
  return userId.replace(/^@/, '').split(':')[0] ?? ''
}

/** Agent usernames are namespaced under their owner: agent.<owner>.<slug>. */
export function agentUsername(ownerUserId: string, slug: string): string {
  return `agent.${localpart(ownerUserId)}.${slug}`
}

export function agentDisplayName(name: string): string {
  return `${name} (agent)`
}

export type CreateAgentOutcome =
  | { status: 201; agent: PublicAgent; accessToken: string }
  | { status: 400; error: 'invalid_input' }
  | { status: 409; error: 'agent_exists' }
  | { status: 502; error: 'homeserver_error' }

export interface PublicAgent {
  userId: string
  ownerUserId: string
  displayName: string
  runtimeLabel: string
  createdAt: string
  revokedAt: string | null
  canPostAsOwner: boolean
  /** True when the grant is on and the stored token is the owner's current session. */
  postAsOwnerUsesSession: boolean
}

export function toPublic(row: AgentRow): PublicAgent {
  return {
    userId: row.matrix_user_id,
    ownerUserId: row.owner_user_id,
    displayName: row.display_name,
    runtimeLabel: row.runtime_label,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    canPostAsOwner: row.can_post_as_owner,
    postAsOwnerUsesSession: row.can_post_as_owner && !row.owner_publish_dedicated,
  }
}

/** Registers the agent account, stores its encrypted password, logs it in once for the owner. */
export async function createAgent(
  deps: AgentDeps,
  input: { ownerUserId: string; slug: string; displayName: string; runtimeLabel: string },
): Promise<CreateAgentOutcome> {
  if (!AGENT_SLUG.test(input.slug)) return { status: 400, error: 'invalid_input' }
  const username = agentUsername(input.ownerUserId, input.slug)
  const password = randomBytes(32).toString('base64url')
  const registered = await deps.register(username, password)
  if (!registered.ok) {
    if (registered.reason === 'username_taken') return { status: 409, error: 'agent_exists' }
    if (registered.reason === 'invalid_username') return { status: 400, error: 'invalid_input' }
    return { status: 502, error: 'homeserver_error' }
  }
  const row: AgentRow = {
    matrix_user_id: registered.userId,
    owner_user_id: input.ownerUserId,
    display_name: input.displayName,
    runtime_label: input.runtimeLabel,
    password_ciphertext: deps.encrypt(password),
    created_at: deps.now().toISOString(),
    revoked_at: null,
    can_post_as_owner: false,
    owner_publish_token_ciphertext: null,
    owner_publish_device_id: null,
    owner_publish_dedicated: false,
  }
  await deps.insert(row)
  const session = await deps.login(username, password)
  await deps.setDisplayName(
    session.accessToken,
    registered.userId,
    agentDisplayName(input.displayName),
  )
  return { status: 201, agent: toPublic(row), accessToken: session.accessToken }
}

export type OwnerAction = 'rotate' | 'revoke' | 'rename'

export type AgentActionOutcome =
  | { status: 200; agent: PublicAgent; accessToken?: string }
  | { status: 403; error: 'not_owner' }
  | { status: 404; error: 'not_found' }
  | { status: 409; error: 'revoked' }
  | { status: 400; error: 'invalid_input' }

/** Only the owner may act on an agent. */
export async function agentAction(
  deps: AgentDeps,
  input: {
    actorUserId: string
    agentUserId: string
    action: OwnerAction
    displayName?: string
    runtimeLabel?: string
  },
): Promise<AgentActionOutcome> {
  const row = await deps.get(input.agentUserId)
  if (!row) return { status: 404, error: 'not_found' }
  if (row.owner_user_id !== input.actorUserId) return { status: 403, error: 'not_owner' }
  const password = deps.decrypt(row.password_ciphertext)
  const username = localpart(row.matrix_user_id)

  if (input.action === 'rename') {
    const displayName = input.displayName?.trim()
    const runtimeLabel = input.runtimeLabel?.trim() ?? row.runtime_label
    if (!displayName || displayName.length > 64 || runtimeLabel.length > 64)
      return { status: 400, error: 'invalid_input' }
    await deps.update(row.matrix_user_id, {
      display_name: displayName,
      runtime_label: runtimeLabel,
    })
    if (!row.revoked_at) {
      const session = await deps.login(username, password)
      await deps.setDisplayName(
        session.accessToken,
        row.matrix_user_id,
        agentDisplayName(displayName),
      )
      await deps.logoutAll(session.accessToken).catch(() => undefined)
    }
    return {
      status: 200,
      agent: toPublic({ ...row, display_name: displayName, runtime_label: runtimeLabel }),
    }
  }

  if (input.action === 'revoke') {
    // Log the agent in to end every session, including the one the owner holds.
    const session = await deps.login(username, password)
    await deps.logoutAll(session.accessToken)
    await logoutPublishToken(deps, row)
    const revokedAt = deps.now().toISOString()
    const cleared = clearedPublish()
    await deps.update(row.matrix_user_id, { revoked_at: revokedAt, ...cleared })
    return { status: 200, agent: toPublic({ ...row, revoked_at: revokedAt, ...cleared }) }
  }

  // rotate: end every session, hand back one fresh token.
  if (row.revoked_at) return { status: 409, error: 'revoked' }
  const first = await deps.login(username, password)
  await deps.logoutAll(first.accessToken)
  const fresh = await deps.login(username, password)
  return { status: 200, agent: toPublic(row), accessToken: fresh.accessToken }
}

function clearedPublish(): Pick<
  AgentRow,
  | 'can_post_as_owner'
  | 'owner_publish_token_ciphertext'
  | 'owner_publish_device_id'
  | 'owner_publish_dedicated'
> {
  return {
    can_post_as_owner: false,
    owner_publish_token_ciphertext: null,
    owner_publish_device_id: null,
    owner_publish_dedicated: false,
  }
}

/** Logs out a dedicated publish device. A session-token fallback is left alone. */
async function logoutPublishToken(deps: AgentDeps, row: AgentRow): Promise<void> {
  if (!row.owner_publish_dedicated || !row.owner_publish_token_ciphertext) return
  try {
    await deps.logout(deps.decrypt(row.owner_publish_token_ciphertext))
  } catch {
    // The token may already be dead. Clearing the row is what matters.
  }
}

export type PostAsOwnerGrantOutcome =
  | { status: 200; agent: PublicAgent }
  | { status: 400; error: 'invalid_input' | 'invalid_token' }
  | { status: 403; error: 'not_owner' }
  | { status: 404; error: 'not_found' }
  | { status: 409; error: 'revoked' }

/**
 * Owner turns "post on my profile as me" on or off.
 * The access token must already belong to the owner (checked with whoami).
 */
export async function setPostAsOwner(
  deps: AgentDeps,
  input: {
    actorUserId: string
    agentUserId: string
    enabled: boolean
    accessToken?: string
    deviceId?: string | null
    dedicated?: boolean
  },
): Promise<PostAsOwnerGrantOutcome> {
  const row = await deps.get(input.agentUserId)
  if (!row) return { status: 404, error: 'not_found' }
  if (row.owner_user_id !== input.actorUserId) return { status: 403, error: 'not_owner' }
  if (row.revoked_at) return { status: 409, error: 'revoked' }

  if (!input.enabled) {
    await logoutPublishToken(deps, row)
    const cleared = clearedPublish()
    await deps.update(row.matrix_user_id, cleared)
    return { status: 200, agent: toPublic({ ...row, ...cleared }) }
  }

  const accessToken = input.accessToken?.trim() ?? ''
  if (!accessToken || accessToken.length > 4096) return { status: 400, error: 'invalid_input' }
  const deviceId = input.deviceId?.trim() || null
  if (deviceId && deviceId.length > 256) return { status: 400, error: 'invalid_input' }
  const who = await deps.whoami(accessToken)
  if (who !== input.actorUserId) return { status: 400, error: 'invalid_token' }

  const previous = row.owner_publish_token_ciphertext
    ? safeDecrypt(deps, row.owner_publish_token_ciphertext)
    : null
  if (row.owner_publish_dedicated && previous && previous !== accessToken) {
    await deps.logout(previous).catch(() => undefined)
  }

  const patch = {
    can_post_as_owner: true,
    owner_publish_token_ciphertext: deps.encrypt(accessToken),
    owner_publish_device_id: deviceId,
    owner_publish_dedicated: input.dedicated === true,
  }
  await deps.update(row.matrix_user_id, patch)
  return { status: 200, agent: toPublic({ ...row, ...patch }) }
}

function safeDecrypt(deps: AgentDeps, stored: string): string | null {
  try {
    return deps.decrypt(stored)
  } catch {
    return null
  }
}
