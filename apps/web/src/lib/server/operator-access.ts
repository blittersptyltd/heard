import 'server-only'
import type { NextRequest } from 'next/server'
import { serverEnv } from './env'
import { ownerSettings, SESSION, readOwnerSession } from './operator-sso'
import { whoIs } from './matrix-auth'
import { isOperator, OperatorError } from './operator'

/** Check the deployment boundary before resolving a session or opening privileged resources. */
export async function authorizeOperator(
  req: NextRequest,
  permission: 'admin' | 'moderate' | 'staff' = 'admin',
): Promise<string> {
  const env = serverEnv()
  if (env.OPERATOR_ACCESS_MODE === 'server-only')
    throw new OperatorError(404, 'This area is unavailable.')
  const session = req.cookies.get(SESSION)?.value
  if (session && !req.headers.has('authorization')) {
    const settings = ownerSettings()
    if (
      !settings ||
      (env.OPERATOR_ACCESS_MODE === 'local-owner'
        ? req.headers.get('host') !== new URL(settings.origin).host
        : req.nextUrl.origin !== settings.origin) ||
      (req.method !== 'GET' && req.headers.get('origin') !== settings.origin)
    )
      throw new OperatorError(403, 'Owner sign-in required.')
    const owner = await readOwnerSession(settings, session).catch(() => {
      throw new OperatorError(503, 'Could not verify admin access. Try again shortly.')
    })
    if (!owner?.active) throw new OperatorError(403, 'Sign in to Heard Admin again.')
    if (
      (permission === 'staff' && owner.role !== 'owner') ||
      (permission === 'admin' && owner.role === 'moderator')
    )
      throw new OperatorError(403, 'Your staff role does not allow this action.')
    return owner.role + ':' + owner.owner_id
  }
  if (env.OPERATOR_ACCESS_MODE === 'local-owner')
    throw new OperatorError(403, 'Owner sign-in required.')
  if (permission === 'staff') throw new OperatorError(403, 'The primary owner manages staff.')
  const actor = await whoIs(req)
  if (!actor) throw new OperatorError(401, 'Please sign in.')
  if (!isOperator(actor, env.OPERATOR_USER_IDS))
    throw new OperatorError(403, 'This area is for heard operators.')
  return actor
}
