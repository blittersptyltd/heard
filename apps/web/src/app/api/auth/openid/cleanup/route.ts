import { serverEnv } from '@/lib/server/env'
import { equalSecret } from '@/lib/server/security-crypto'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { decryptSecret } from '@/lib/server/secrets'
import { matrixServerFetch } from '@/lib/server/matrix-fetch'

export async function GET(req: Request) {
  const key = serverEnv().CRON_SECRET
  if (!key || !equalSecret(req.headers.get('authorization') ?? '', 'Bearer ' + key))
    return Response.json({ error: 'unauthorised' }, { status: 401 })
  try {
    const db = createAdminClient()
    const expired = await db
      .from('security_challenges')
      .delete()
      .eq('purpose', 'openid_login')
      .lt('expires_at', new Date().toISOString())
    if (expired.error) throw expired.error
    const queued = await db.from('openid_device_revocations').select('id,payload').limit(50)
    if (queued.error) throw queued.error
    let failed = 0
    for (const row of queued.data) {
      try {
        const { access_token } = JSON.parse(decryptSecret(row.payload))
        const res = await matrixServerFetch('/_matrix/client/v3/logout', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + access_token },
        })
        if (!res.ok && !(res.status === 401 && (await res.json()).errcode === 'M_UNKNOWN_TOKEN')) {
          failed++
          continue
        }
        const cleared = await db.from('openid_device_revocations').delete().eq('id', row.id)
        if (cleared.error) failed++
      } catch {
        failed++
      }
    }
    return Response.json(
      { revoked: queued.data.length - failed, failed },
      { status: failed ? 503 : 200 },
    )
  } catch {
    return Response.json({ error: 'cleanup_unavailable' }, { status: 503 })
  }
}
