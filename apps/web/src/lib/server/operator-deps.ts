import 'server-only'
import { deliveryProviders } from '../delivery-providers'
import { discoverySettings } from './discovery-settings'
import { ownerSite } from './owner-site'
import { operatorInfrastructure } from './operator-infrastructure'
import { runningBuild } from '../build-id'
import { federationEnabled } from './activitypub/store'
import { openIdConfiguration } from './openid-config'
import { serverEnv } from './env'
import { matrixPrivilegedFetch } from './matrix-fetch'
import { z } from 'zod'
import { forgetLiven } from './liven-account'
import { createAdminClient } from './supabase-admin'
import { decryptSecret, encryptSecret } from './secrets'
import { OperatorError, type OperatorDeps, type ProviderConfig } from './operator'

export function operatorDeps(): OperatorDeps {
  const db = createAdminClient()
  return {
    async provider(name) {
      const query = db.from('delivery_providers').select('provider, sender, encrypted_key, enabled')
      const { data, error } = await (
        name === 'email' || name === 'sms'
          ? query.in('provider', deliveryProviders[name]).eq('enabled', true)
          : query.eq('provider', name)
      ).maybeSingle()
      if (error) throw new Error('provider_read_failed')
      return data as ProviderConfig | null
    },
    async mutate(actor, action, data) {
      const { error } = await db.rpc('operator_action', {
        p_actor: actor,
        p_action: action,
        p_data: data,
      })
      if (error?.message === 'rate_limited')
        throw new OperatorError(429, 'Five checks per hour are allowed. Try again later.')
      if (error?.message === 'not_found')
        throw new OperatorError(409, 'This item changed. Refresh and try again.')
      if (error) throw new Error('operator_write_failed')
    },
    async finishDelivery(id, status, result) {
      const { error } = await db.from('delivery_checks').update({ status, result }).eq('id', id)
      if (error) throw new Error('delivery_result_write_failed')
    },
    encrypt: encryptSecret,
    decrypt: decryptSecret,
    fetch,
  }
}

export async function operatorOverview() {
  const db = createAdminClient()
  const results = await Promise.all([
    // Explicit projection: encrypted keys must never be returned to the browser.
    db
      .from('delivery_providers')
      .select('provider, account_label, sender, enabled, updated_at')
      .order('provider'),
    db
      .from('invites')
      .select('code, created_by, uses_left, expires_at, created_at')
      .order('created_at', { ascending: false })
      .limit(100),
    db
      .from('reports')
      .select('id, reporter_user_id, reported_user_id, reason, created_at, resolved_at, resolution')
      .order('created_at', { ascending: false })
      .limit(100),
    db
      .from('admin_audit')
      .select('id, actor, action, target, created_at')
      .order('created_at', { ascending: false })
      .limit(100),
    db
      .from('delivery_checks')
      .select('id, actor, provider, status, result, created_at')
      .order('created_at', { ascending: false })
      .limit(100),
  ])
  if (results.some((r) => r.error)) throw new Error('operator_overview_failed')
  const openId = openIdConfiguration()
  return {
    authentication: {
      status: openId
        ? 'configured'
        : process.env.HEARD_OPENID_PROVIDER
          ? 'incomplete'
          : 'unconfigured',
      clientId: openId?.provider ?? null,
    },
    server: {
      country: (await ownerSite())?.country,
      domain: process.env.NEXT_PUBLIC_SERVER_NAME || null,
      homeserverUrl: process.env.NEXT_PUBLIC_HOMESERVER_URL ?? 'http://localhost:6167',
      publicFederation: federationEnabled(),
      discovery: federationEnabled() ? await discoverySettings().catch(() => undefined) : undefined,
      build: runningBuild() || null,
      infrastructure: operatorInfrastructure(),
    },
    providers: results[0]?.data ?? [],
    invites: results[1]?.data ?? [],
    reports: results[2]?.data ?? [],
    audit: results[3]?.data ?? [],
    deliveries: results[4]?.data ?? [],
  }
}

export async function lookupOperatorAccount(
  userId: string,
  homeserver: string,
  token: string | undefined,
  fetchImpl: typeof fetch = matrixPrivilegedFetch,
) {
  if (!token)
    throw new OperatorError(
      503,
      'Account lookup is not configured. A server admin credential is required.',
    )
  try {
    const response = await fetchImpl(
      `${homeserver}/_synapse/admin/v2/users/${encodeURIComponent(userId)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        cache: 'no-store',
      },
    )
    if (response.status === 404) throw new OperatorError(404, 'Account not found.')
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
      throw new OperatorError(
        502,
        'Account lookup is unavailable. Check the server admin credential.',
      )
    const parsed = z
      .object({
        displayname: z.string().nullable().optional(),
        deactivated: z.boolean(),
        locked: z.boolean().optional(),
        admin: z.boolean(),
      })
      .safeParse(await response.json())
    if (!parsed.success)
      throw new OperatorError(502, 'The account service returned an invalid response.')
    const value = parsed.data
    return {
      userId,
      displayName: typeof value.displayname === 'string' ? value.displayname : null,
      deactivated: value.deactivated === true,
      locked: value.locked === true,
      admin: value.admin === true,
    }
  } catch (error) {
    if (error instanceof OperatorError) throw error
    throw new OperatorError(502, 'Could not reach the account service.')
  }
}

export function accountDeactivationDeps(): import('./operator-account').AccountDeactivationDeps {
  const env = serverEnv()
  const db = createAdminClient()
  return {
    operators: env.OPERATOR_USER_IDS,
    serverName: process.env['NEXT_PUBLIC_SERVER_NAME'] ?? 'localhost',
    lookup: (userId) =>
      lookupOperatorAccount(userId, env.HOMESERVER_URL, env.HOMESERVER_ADMIN_ACCESS_TOKEN),
    async deactivate(userId) {
      if (!env.HOMESERVER_ADMIN_ACCESS_TOKEN)
        throw new OperatorError(503, 'Account administration is not configured.')
      const response = await matrixPrivilegedFetch(
        `${env.HOMESERVER_URL}/_synapse/admin/v1/deactivate/${encodeURIComponent(userId)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.HOMESERVER_ADMIN_ACCESS_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ erase: false }),
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(15_000),
        },
      )
      if (!response.ok) throw new Error('account_deactivation_failed')
      // Providers may return an empty body. Account read-back is the authoritative result.
    },
    disconnectLiven: forgetLiven,
    async unlist(userId) {
      const { error } = await db
        .from('ai_directory')
        .update({ listed: false })
        .eq('user_id', userId)
      if (error) throw new Error('account_unlist_failed')
      const check = await db
        .from('ai_directory')
        .select('listed')
        .eq('user_id', userId)
        .maybeSingle()
      if (check.error || check.data?.listed) throw new Error('account_unlist_unverified')
    },
    async audit(actor, action, target) {
      const { error } = await db.from('admin_audit').insert({ actor, action, target })
      if (error) throw new Error('account_audit_failed')
    },
  }
}
