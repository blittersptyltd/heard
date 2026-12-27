import { saveDiscoverySettings } from '@/lib/server/discovery-settings'
import { federationEnabled } from '@/lib/server/activitypub/store'
import { z } from 'zod'
import { deactivateOperatorAccount } from '@/lib/server/operator-account'
import { accountDeactivationDeps } from '@/lib/server/operator-deps'
import { KudosityError, kudositySenders } from '@/lib/server/kudosity'
import { NextResponse, type NextRequest } from 'next/server'
import { authorizeOperator } from '@/lib/server/operator-access'
import { serverEnv } from '@/lib/server/env'
import { operatorAction, OperatorError } from '@/lib/server/operator'
import { operatorDeps, operatorOverview, lookupOperatorAccount } from '@/lib/server/operator-deps'

const HEADERS = { 'Cache-Control': 'no-store' }
function reply(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: HEADERS })
}
function failure(error: unknown): NextResponse {
  if (error instanceof OperatorError) return reply({ error: error.message }, error.status)
  console.error('operator request failed', { kind: 'service_error' })
  return reply(
    { error: 'Could not complete the request. Refresh to check its status before retrying.' },
    500,
  )
}
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const me = await authorizeOperator(req)
    if (req.nextUrl.searchParams.get('access') === '1') return reply({ operator: true })
    if (req.nextUrl.searchParams.get('smsSenders') === '1') {
      const deps = operatorDeps()
      const config = await deps.provider('kudosity')
      if (!config) throw new OperatorError(400, 'Connect Kudosity first.')
      try {
        return reply({
          senders: await kudositySenders(
            JSON.parse(deps.decrypt(config.encrypted_key)),
            deps.fetch,
          ),
        })
      } catch (error) {
        throw new OperatorError(
          502,
          error instanceof KudosityError
            ? error.message
            : 'Could not load senders. Try again shortly.',
        )
      }
    }
    const userId = req.nextUrl.searchParams.get('userId')
    if (userId !== null) {
      const parsed = z
        .string()
        .trim()
        .max(255)
        .regex(/^[a-z0-9._=-]+$/i)
        .safeParse(userId)
      if (!parsed.success) return reply({ error: 'Enter a heard username.' }, 400)
      const env = serverEnv()
      if (!env.HOMESERVER_ADMIN_ACCESS_TOKEN)
        throw new OperatorError(
          503,
          'Account lookup is not configured. A server admin credential is required.',
        )
      const matrixUserId = `@${parsed.data.toLowerCase()}:${process.env['NEXT_PUBLIC_SERVER_NAME'] ?? 'localhost'}`
      await operatorDeps().mutate(me, 'account.lookup', { userId: matrixUserId })
      return reply(
        await lookupOperatorAccount(
          matrixUserId,
          env.HOMESERVER_URL,
          env.HOMESERVER_ADMIN_ACCESS_TOKEN,
        ),
      )
    }
    return reply({ me, ...(await operatorOverview()) })
  } catch (error) {
    return failure(error)
  }
}
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const me = await authorizeOperator(req)
    if (!req.headers.get('content-type')?.includes('application/json'))
      return reply({ error: 'JSON is required.' }, 415)
    const raw = await req.text()
    if (raw.length > 8192) return reply({ error: 'Request is too large.' }, 413)
    let input: unknown
    try {
      input = JSON.parse(raw)
    } catch {
      return reply({ error: 'Invalid request.' }, 400)
    }
    if (
      input &&
      typeof input === 'object' &&
      'action' in input &&
      input.action === 'account.deactivate'
    ) {
      const deps = accountDeactivationDeps()
      // Cloudflare staff accounts have already passed the signed session and directory checks.
      if (me.startsWith('owner:') || me.startsWith('administrator:'))
        deps.operators = [deps.operators, me].join(',')
      return reply(await deactivateOperatorAccount(deps, me, input))
    }
    if (
      input &&
      typeof input === 'object' &&
      'action' in input &&
      input.action === 'discovery.save'
    ) {
      if (!federationEnabled())
        return reply({ error: 'Discovery is disabled on this server.' }, 403)
      if (!('settings' in input) || !(await saveDiscoverySettings(me, input.settings)))
        return reply(
          { error: 'Use up to four other server domains without paths or https://.' },
          400,
        )
      return reply({ message: 'Discovery settings saved.' })
    }
    return reply(await operatorAction(operatorDeps(), me, input))
  } catch (error) {
    return failure(error)
  }
}
