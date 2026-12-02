import 'server-only'
import { serverEnv } from './env'

export function openIdConfiguration() {
  if (!process.env.HEARD_OPENID_PROVIDER) return null
  const env = serverEnv()
  const matrix = process.env.NEXT_PUBLIC_HOMESERVER_URL
  if (
    !env.HEARD_OPENID_PROVIDER ||
    !env.AUTH_GATEWAY_KEY ||
    !env.CRON_SECRET ||
    env.AUTH_SECURITY_ENABLED !== 'true' ||
    !env.ACCOUNT_SECURITY_APP_URL ||
    !matrix
  )
    return null
  const app = new URL(env.ACCOUNT_SECURITY_APP_URL),
    homeserver = new URL(matrix)
  if (app.protocol !== 'https:' || homeserver.protocol !== 'https:') return null
  return { origin: app.origin, matrix: homeserver.origin, provider: env.HEARD_OPENID_PROVIDER }
}
