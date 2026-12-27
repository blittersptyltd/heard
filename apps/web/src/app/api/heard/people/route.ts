import { createHash } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { personName } from '@/lib/fediverse-handle'
import { domain } from '@/lib/server/activitypub/protocol'
import { federationEnabled } from '@/lib/server/activitypub/store'
import { discoverySettings } from '@/lib/server/discovery-settings'
import { peerPeople, publicPeople } from '@/lib/server/heard-discovery'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}
async function allowed(bucket: string, limit: number) {
  const { data, error } = await createAdminClient().rpc('security_rate_limit', {
    p_bucket: createHash('sha256')
      .update('heard-directory:' + bucket)
      .digest('hex'),
    p_limit: limit,
    p_seconds: 60,
  })
  if (error) throw Error('Directory unavailable')
  return data === true
}

async function member(req: NextRequest) {
  const id = await whoIs(req)
  const suffix = ':' + domain
  return id?.startsWith('@') && id.endsWith(suffix) ? id.slice(1, -suffix.length) : null
}

// GET is strictly local, even if the caller is another Heard server.
export async function GET(req: NextRequest) {
  const settings = federationEnabled() ? await discoverySettings().catch(() => null) : null
  if (req.nextUrl.searchParams.has('servers')) {
    if (!(await member(req))) return json({}, 401)
    return json({ peers: settings?.peers ?? [] })
  }
  if (!settings?.discoverable) return json({}, 404)
  const term = personName(req.nextUrl.searchParams.get('q') ?? '')
  if (!term) return json({}, 400)
  try {
    if (!(await allowed('public', 120))) return json({}, 429)
    return json(await publicPeople(term))
  } catch {
    return json({}, 503)
  }
}

// Only signed-in local members can ask this server to contact its peers.
export async function POST(req: NextRequest) {
  if (!federationEnabled()) return json({}, 404)
  const reader = await member(req)
  if (!reader) return json({}, 401)
  const body = await req.json().catch(() => null)
  const term = typeof body?.q === 'string' ? personName(body.q) : ''
  if (!term) return json({}, 400)
  const peers = (await discoverySettings().catch(() => null))?.peers ?? []
  if (!peers.length || JSON.stringify(body.servers) !== JSON.stringify(peers)) return json({}, 409)
  try {
    if (!(await allowed('member:' + reader, 30))) return json({}, 429)
    return json(await peerPeople(reader, term, peers))
  } catch {
    return json({}, 503)
  }
}
