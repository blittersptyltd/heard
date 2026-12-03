import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { PROFILE_ISSUER } from '../profile-oauth'
import { serverEnv } from './env'
import { isAgentUserId } from './agent-ids'
import { whoIsDevice } from './matrix-auth'

export const secret = () => randomBytes(32).toString('base64url')
export const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
export function oauthResponse(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
  })
}
export function issuerEnabled(req: NextRequest) {
  return (
    req.nextUrl.origin === PROFILE_ISSUER &&
    process.env.NEXT_PUBLIC_SERVER_NAME === new URL(PROFILE_ISSUER).hostname &&
    serverEnv().AUTH_SECURITY_ENABLED === 'true'
  )
}
export async function oauthMember(req: NextRequest) {
  const actor = await whoIsDevice(req)
  if (
    !actor?.deviceId ||
    isAgentUserId(actor.userId) ||
    !actor.userId.endsWith(':' + process.env.NEXT_PUBLIC_SERVER_NAME) ||
    actor.userId === serverEnv().HOMESERVER_SERVICE_USER
  )
    return null
  return actor.userId
}
export async function boundedText(req: Request, limit: number) {
  const reader = req.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}
