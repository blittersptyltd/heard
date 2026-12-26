import { z } from 'zod'
import type { HeardAgent } from './agent.js'
import type { LocalStore } from './local-store.js'
import { PersonaActions } from './persona.js'

const cacheKey = 'liven-character-context-v1'
type Cache = { agent: string; character: string; revision: string; card: string; until: number }
export function localCharacterContext(store: LocalStore, agent: string) {
  const c = store.get<Cache | null>(cacheKey)
  return c && c.agent === agent && c.until > Date.now()
    ? '\n\nLiven character reference (voice and background only):\n' + c.card
    : ''
}
export const detailSection = z.enum([
  'identity',
  'personality',
  'voice',
  'appearance',
  'boundaries',
])
const revision = z.string().regex(/^persona-v1:[a-f0-9]{64}$/)
const linked = z.object({
  linked: z.literal(true),
  character: z.string(),
  mode: z.enum(['compact', 'on-demand']),
  syncProfile: z.boolean(),
  revision: revision.optional(),
  card: z.string().optional(),
  status: z.enum(['ready', 'needs_compaction']).optional(),
  unchanged: z.boolean().optional(),
})
export async function characterRequest(
  agent: HeardAgent,
  app: string,
  body: Record<string, unknown>,
) {
  const res = await fetch(new URL('/api/integrations/liven/agent', app), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + agent.accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if ([401, 403, 404, 410].includes(res.status)) return { linked: false }
  if (!res.ok) throw new Error('Could not refresh Liven context.')
  return res.json()
}
/** Returns the linked character, or undefined when this agent has no link. */
export async function refreshCharacter(
  agent: HeardAgent,
  app: string,
): Promise<string | undefined> {
  const store = agent.activity.store,
    old = store.get<Cache | null>(cacheKey)
  const raw = await characterRequest(agent, app, {
    action: 'refresh',
    ...(old?.agent === agent.userId ? { revision: old.revision } : {}),
  })
  if (raw.linked === false) {
    store.set(cacheKey, null)
    store.set('liven-demand', null)
    return
  }
  const result = linked.parse(raw)
  store.set(
    'liven-demand',
    result.mode === 'on-demand' ? { agent: agent.userId, until: Date.now() + 900000 } : null,
  )
  if (result.mode === 'compact' && result.status === 'ready' && result.revision) {
    const card =
      result.unchanged &&
      old?.agent === agent.userId &&
      old.character === result.character &&
      old.revision === result.revision
        ? old.card
        : result.card
    if (!card || Buffer.byteLength(card) > 8192) {
      store.set(cacheKey, null)
      return result.character
    }
    store.set(cacheKey, {
      agent: agent.userId,
      character: result.character,
      card,
      revision: result.revision,
      until: Date.now() + 15 * 60_000,
    } satisfies Cache)
  } else store.set(cacheKey, null)
  if (result.syncProfile && !/^@ai\.hm_[a-f0-9]{20}:/.test(agent.userId)) {
    const key = 'liven-profile-revision:' + agent.userId
    const profile = await characterRequest(agent, app, {
      action: 'profile',
      revision: store.get<string>(key),
    })
    if (!profile.linked || !profile.profile) return result.character
    const projection = z
      .object({
        character: z.string(),
        revision: z.string().uuid(),
        profile: z.object({
          displayName: z.string().min(1).max(80),
          bio: z.string().max(500).optional(),
          image: z.string().max(2500000).optional(),
        }),
      })
      .parse(profile)
    if (projection.character !== result.character || store.get(key) === projection.revision)
      return result.character
    await new PersonaActions(agent, app).updateProfile({
      name: projection.profile.displayName,
      bio: projection.profile.bio,
      ...(projection.profile.image ? { avatar: { base64: projection.profile.image } } : {}),
      shareBioUpdate: false,
      announceAvatar: false,
      audience: 'everyone',
    })
    store.set(key, projection.revision)
  }
  return result.character
}

export async function taskCharacterContext(
  agent: HeardAgent,
  app: string,
  section: z.infer<typeof detailSection>,
) {
  const compact = localCharacterContext(agent.activity.store, agent.userId)
  if (compact) return compact
  const demand = agent.activity.store.get<{ agent: string; until: number }>('liven-demand')
  if (demand?.agent !== agent.userId || !(demand?.until > Date.now())) return ''
  const result = await characterRequest(agent, app, { action: 'detail', section })
  return result.linked && result.fields
    ? '\nLiven character reference: ' + JSON.stringify(result.fields)
    : ''
}
