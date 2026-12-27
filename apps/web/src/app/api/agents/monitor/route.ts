import { checkAgents } from '@/lib/server/agent-monitor'
import { serverEnv } from '@/lib/server/env'

export const maxDuration = 45
export async function GET(req: Request) {
  const secret = serverEnv().CRON_SECRET
  if (!secret || req.headers.get('authorization') !== 'Bearer ' + secret)
    return Response.json({ error: 'unauthorised' }, { status: 401 })
  try {
    return Response.json(await checkAgents())
  } catch {
    // Never log a Telegram request URL, credentials or device metadata.
    return Response.json({ error: 'monitor_failed' }, { status: 503 })
  }
}
