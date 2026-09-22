import 'server-only'
import { serverEnv } from './env'
import { createAdminClient } from './supabase-admin'
import { decryptSecret, encryptSecret } from './secrets'
import {
  loginWithPassword,
  logout,
  logoutAll,
  registerMatrixAccount,
  setDisplayName,
  whoami,
} from './homeserver-agent'
import type { AgentDeps, AgentRow } from './agents'

export function realAgentDeps(): AgentDeps {
  const env = serverEnv()
  const db = createAdminClient()
  return {
    register: (username, password) =>
      registerMatrixAccount(env.HOMESERVER_URL, env.HOMESERVER_REGISTRATION_TOKEN, {
        username,
        password,
      }),
    login: (username, password) =>
      loginWithPassword(env.HOMESERVER_URL, username, password, 'heard agent'),
    logoutAll: (token) => logoutAll(env.HOMESERVER_URL, token),
    logout: (token) => logout(env.HOMESERVER_URL, token),
    whoami: (token) => whoami(env.HOMESERVER_URL, token),
    setDisplayName: (token, userId, name) =>
      setDisplayName(env.HOMESERVER_URL, token, userId, name),
    encrypt: encryptSecret,
    decrypt: decryptSecret,
    async insert(row) {
      const { error } = await db.from('agents').insert(row)
      if (error) throw new Error(`agents insert: ${error.message}`)
    },
    async get(id) {
      const { data, error } = await db
        .from('agents')
        .select('*')
        .eq('matrix_user_id', id)
        .maybeSingle<AgentRow>()
      if (error) throw new Error(`agents select: ${error.message}`)
      return data ?? null
    },
    async listByOwner(owner) {
      const { data, error } = await db
        .from('agents')
        .select('*')
        .eq('owner_user_id', owner)
        .order('created_at', { ascending: false })
      if (error) throw new Error(`agents list: ${error.message}`)
      return (data ?? []) as AgentRow[]
    },
    async update(id, patch) {
      const { error } = await db.from('agents').update(patch).eq('matrix_user_id', id)
      if (error) throw new Error(`agents update: ${error.message}`)
    },
    serverName: new URL(env.HOMESERVER_URL).hostname,
    now: () => new Date(),
  }
}
