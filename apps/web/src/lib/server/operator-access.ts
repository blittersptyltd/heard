import 'server-only'
import type { NextRequest } from 'next/server'
import { serverEnv } from './env'
import { whoIs } from './matrix-auth'
import { isOperator, OperatorError } from './operator'

/** Check the deployment boundary before resolving a session or opening privileged resources. */
export async function authorizeOperator(req: NextRequest): Promise<string> {
  const env = serverEnv()
  if (env.OPERATOR_ACCESS_MODE === 'server-only')
    throw new OperatorError(404, 'This area is unavailable.')
  const actor = await whoIs(req)
  if (!actor) throw new OperatorError(401, 'Please sign in.')
  if (!isOperator(actor, env.OPERATOR_USER_IDS))
    throw new OperatorError(403, 'This area is for heard operators.')
  return actor
}
