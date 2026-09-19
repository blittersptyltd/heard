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
}

export interface AgentDeps {
  register(username: string, password: string): Promise<RegisterResult>
  login(username: string, password: string): Promise<AgentSession>
  logoutAll(accessToken: string): Promise<void>
  setDisplayName(accessToken: string, userId: string, displayName: string): Promise<void>
  encrypt(plain: string): string
  decrypt(stored: string): string
  insert(row: AgentRow): Promise<void>
  get(matrixUserId: string): Promise<AgentRow | null>
  listByOwner(ownerUserId: string): Promise<AgentRow[]>
  update(
    matrixUserId: string,
    patch: Partial<
      Pick<AgentRow, 'display_name' | 'runtime_label' | 'revoked_at' | 'password_ciphertext'>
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
}

export function toPublic(row: AgentRow): PublicAgent {
  return {
    userId: row.matrix_user_id,
    ownerUserId: row.owner_user_id,
    displayName: row.display_name,
    runtimeLabel: row.runtime_label,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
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
    const revokedAt = deps.now().toISOString()
    await deps.update(row.matrix_user_id, { revoked_at: revokedAt })
    return { status: 200, agent: toPublic({ ...row, revoked_at: revokedAt }) }
  }

  // rotate: end every session, hand back one fresh token.
  if (row.revoked_at) return { status: 409, error: 'revoked' }
  const first = await deps.login(username, password)
  await deps.logoutAll(first.accessToken)
  const fresh = await deps.login(username, password)
  return { status: 200, agent: toPublic(row), accessToken: fresh.accessToken }
}
