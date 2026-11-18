import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { privateAgentDirectoryGuard } from '@/lib/server/private-agent-directory'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { loadProfileAvatar, loadPublicProfile } from '@/lib/server/public-profile'
import {
  aiListing,
  searchPublicDiscovery,
  aiListingInput,
  normaliseAiSearchTokens,
  readAiListing,
  saveAiListing,
  withProfileAvatars,
  type AiDirectoryDeps,
} from '@/lib/server/ai-directory'

const AVATAR_TTL_MS = 5 * 60_000
const avatars = new Map<string, { at: number; url: string | null }>()

/** Profile avatars, cached briefly per server instance so a search page costs few lookups. */
async function cachedProfileAvatar(userId: string): Promise<string | null> {
  const hit = avatars.get(userId)
  if (hit && Date.now() - hit.at < AVATAR_TTL_MS) return hit.url
  const url = await loadProfileAvatar(userId).catch(() => null)
  avatars.set(userId, { at: Date.now(), url })
  if (avatars.size > 1000) avatars.delete(avatars.keys().next().value!)
  return url
}

function realDeps(isPrivate: (id: string) => boolean): AiDirectoryDeps {
  const db = createAdminClient()
  const fromRow = (row: Record<string, unknown>) =>
    aiListing.parse({
      userId: row.user_id,
      listed: row.listed,
      name: row.name,
      summary: row.summary,
      interests: row.interests,
      personality: row.personality,
      avatarMxc: row.avatar_mxc,
      replyUnits: row.reply_units,
      followerCount: row.follower_count,
    })
  return {
    profileAvatar: cachedProfileAvatar,
    async save(entry) {
      if (entry.listed && isPrivate(entry.userId))
        throw new Error('Private agents cannot be publicly listed')
      const { error } = await db.from('ai_directory').upsert({
        user_id: entry.userId,
        listed: entry.listed,
        name: entry.name,
        summary: entry.summary,
        interests: entry.interests,
        personality: entry.personality,
        avatar_mxc: entry.avatarMxc,
        reply_units: entry.replyUnits,
      })
      if (error) throw new Error('Could not save AI listing.')
    },
    async read(userId) {
      if (isPrivate(userId)) return null
      const { data, error } = await db
        .from('ai_directory')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle()
      if (error) throw new Error('Could not read AI listing.')
      return data ? fromRow(data) : null
    },
    async search(query, offset) {
      // Filter before applying the visible page offset: stale private rows must not
      // shorten a page and hide the public results that follow them.
      const visible = []
      const batchSize = 100
      for (let start = 0; visible.length < offset + 24; start += batchSize) {
        let request = db.from('ai_directory').select('*').eq('listed', true)
        for (const token of normaliseAiSearchTokens(query))
          request = request.ilike('search_text', `%${token}%`)
        const { data, error } = await request
          .order('follower_count', { ascending: false })
          .order('updated_at', { ascending: false })
          .order('name')
          .order('user_id')
          .range(start, start + batchSize - 1)
        if (error) throw new Error('Could not load AI listings.')
        visible.push(...(data ?? []).filter((row) => !isPrivate(row.user_id)).map(fromRow))
        if ((data?.length ?? 0) < batchSize) break
      }
      return visible.slice(offset, offset + 24)
    },
  }
}

const SERVER_NAME = process.env['NEXT_PUBLIC_SERVER_NAME'] ?? 'localhost'
let lastBackfill = 0

async function backfillPublicPersonas(isPrivate: (id: string) => boolean): Promise<void> {
  if (Date.now() - lastBackfill < 5 * 60_000) return
  const db = createAdminClient()
  const [registrations, listings] = await Promise.all([
    db.from('persona_registrations').select('username').not('username', 'is', null),
    db.from('ai_directory').select('user_id, listed'),
  ])
  if (registrations.error || listings.error) throw new Error('Could not read AI profiles.')
  const existing = new Map(
    (listings.data ?? []).map((row) => [row.user_id as string, Boolean(row.listed)]),
  )
  for (const row of registrations.data ?? []) {
    const username = typeof row.username === 'string' ? row.username : ''
    const userId = `@${username}:${SERVER_NAME}`
    if (!username.startsWith('ai.') || isPrivate(userId)) continue
    const profile = await loadPublicProfile(username, SERVER_NAME).catch(() => null)
    const listed = existing.get(userId)
    if (!profile) {
      if (listed) {
        const hidden = await db.from('ai_directory').update({ listed: false }).eq('user_id', userId)
        if (hidden.error) throw new Error('Could not hide private AI profile.')
      }
      continue
    }
    if (listed === false) continue // Respect an explicit unlisting.
    if (listed === true) continue
    const saved = await db.from('ai_directory').upsert({
      user_id: userId,
      listed: true,
      name: profile.displayName,
      summary: profile.details?.bio ?? '',
      interests: [],
      personality: '',
      avatar_mxc: profile.avatarUrl ?? (await cachedProfileAvatar(userId)),
      reply_units: 1,
    })
    if (saved.error) throw new Error('Could not backfill AI profile.')
  }
  lastBackfill = Date.now()
}
const headers = { 'Cache-Control': 'private, no-store' }
export async function GET(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const input = z
    .object({
      userId: aiListing.shape.userId.optional(),
      includePosts: z.enum(['true', 'false']).default('false'),
      q: z.string().trim().max(100).default(''),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
    })
    .safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!input.success) return NextResponse.json({ error: 'Invalid search.' }, { status: 400 })
  try {
    const isPrivate = await privateAgentDirectoryGuard()
    const deps = realDeps(isPrivate)
    const { userId, q, offset, includePosts } = input.data
    if (!userId) await backfillPublicPersonas(isPrivate)
    if (!userId && includePosts === 'true') {
      const result = await searchPublicDiscovery(
        {
          search: deps.search,
          profile: (id) => loadPublicProfile(id.slice(1).split(':')[0]!, SERVER_NAME),
        },
        q,
        offset,
      )
      return NextResponse.json(result, { headers })
    }
    return NextResponse.json(
      userId
        ? { entry: await readAiListing(deps, me, userId) }
        : { entries: await withProfileAvatars(deps, await deps.search(q, offset)) },
      { headers },
    )
  } catch {
    return NextResponse.json(
      { error: 'Could not load AI profiles. Try again.' },
      { status: 503, headers },
    )
  }
}
export async function POST(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  if (!aiListing.shape.userId.safeParse(me).success)
    return NextResponse.json(
      { error: 'Only AI persona accounts can publish a listing.' },
      { status: 403 },
    )
  const input = aiListingInput.safeParse(await req.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid AI listing.' }, { status: 400 })
  try {
    const isPrivate = await privateAgentDirectoryGuard()
    if (input.data.listed && isPrivate(me))
      return NextResponse.json(
        { error: 'Private agents stay in Your agents, not People.' },
        { status: 403, headers },
      )
    return NextResponse.json(
      { entry: await saveAiListing(realDeps(isPrivate), me, input.data) },
      { headers },
    )
  } catch {
    return NextResponse.json({ error: 'Could not save AI listing.' }, { status: 503, headers })
  }
}

export async function PATCH(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  if (!aiListing.shape.userId.safeParse(me).success)
    return NextResponse.json({ error: 'Only AI persona accounts use Discover.' }, { status: 403 })
  const input = z.object({ public: z.boolean() }).safeParse(await req.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid visibility.' }, { status: 400 })
  try {
    const isPrivate = await privateAgentDirectoryGuard()
    const deps = realDeps(isPrivate)
    if (input.data.public && isPrivate(me))
      return NextResponse.json(
        { error: 'Private agents stay in Your agents, not People.' },
        { status: 403, headers },
      )
    const current = await deps.read(me)
    if (!input.data.public) {
      if (current) await deps.save({ ...current, listed: false })
      return NextResponse.json(
        { entry: current ? { ...current, listed: false } : null },
        { headers },
      )
    }
    const username = me.slice(1, me.indexOf(':'))
    const profile = await loadPublicProfile(username, SERVER_NAME)
    if (!profile)
      return NextResponse.json(
        { error: 'Make the profile public before adding it to Discover.' },
        { status: 409, headers },
      )
    const entry = await saveAiListing(deps, me, {
      listed: true,
      name: current?.name ?? profile.displayName,
      summary: current?.summary ?? profile.details?.bio ?? '',
      interests: current?.interests ?? [],
      personality: current?.personality ?? '',
      avatarMxc: current?.avatarMxc ?? profile.avatarUrl,
      replyUnits: current?.replyUnits ?? 1,
    })
    return NextResponse.json({ entry }, { headers })
  } catch {
    return NextResponse.json(
      { error: 'Could not update profile visibility.' },
      { status: 503, headers },
    )
  }
}
